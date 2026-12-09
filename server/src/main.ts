// The mail server: holds the accounts, talks IMAP/SMTP to Gmail, iCloud and
// Zoho, sends scheduled mail, and serves the API the apps use. Meant to run
// on an always-on machine (e.g. a Raspberry Pi); for now, on this computer.
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  aesCipher,
  BlockList,
  CalendarService,
  checkGoogleClient,
  AiService,
  FollowUpService,
  ContactBioService,
  ContactService,
  EventReminders,
  ConfigStore,
  LabelStore,
  LockService,
  MailError,
  MailService,
  NewMailWatcher,
  Scheduler,
  TrackingStore,
} from "@mail-app/core";
import { startServer } from "./server.js";

// Every key comes from the process environment (see ENVIRONMENT.md); nothing is read from or written to key files.
function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`${name} is not set. Export it before starting the server (see ENVIRONMENT.md).`);
    process.exit(1);
  }
  return value;
}

const token = required("MAIL_APP_TOKEN");
const key = Buffer.from(required("MAIL_APP_SECRET_KEY"), "base64");
if (key.length !== 32) {
  console.error("MAIL_APP_SECRET_KEY must be 32 bytes, base64-encoded (see ENVIRONMENT.md).");
  process.exit(1);
}

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const dataDir = resolve(process.env.MAIL_APP_DATA_DIR || join(repoRoot, "server/data"));

const store = new ConfigStore(join(dataDir, "accounts.json"), aesCipher(key));
const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = process.env;
// The Google OAuth client: from the environment if set, else the one saved from the apps' Settings.
const envGoogle = clientId && clientSecret ? { clientId, clientSecret } : undefined;
const google = () => envGoogle ?? store.googleClient();
const mail = new MailService({ store, google });
const calendars = new CalendarService(mail, store, google);
const contacts = new ContactService(join(dataDir, "contacts.json"), mail, store, google);
const bio = new ContactBioService(join(dataDir, "bio.json"));
const ai = new AiService(store);
const followUps = new FollowUpService(join(dataDir, "followups.json"), mail);
const reminders = new EventReminders(calendars);
const scheduler = new Scheduler(join(dataDir, "scheduled.json"), mail);
const watcher = new NewMailWatcher(mail);
const blocklist = new BlockList(join(dataDir, "blocklist.json"));
// New mail from a blocked sender goes to the account's spam folder, without a notification.
watcher.screen = async ({ message }) => {
  const rule = blocklist.match(message.from);
  if (!rule) return false;
  await mail.moveToSpam(message.accountId, message.folder, message.uid);
  blocklist.hit(rule.id);
  console.log(`[blocklist] moved mail from ${message.from.address} to spam (rule ${rule.value})`);
  return true;
};

const server = startServer({
  port: Number(process.env.MAIL_APP_PORT) || 8787,
  host: process.env.MAIL_APP_HOST || "0.0.0.0",
  token,
  mail,
  scheduler,
  labels: new LabelStore(join(dataDir, "labels.json")),
  blocklist,
  watcher,
  reminders,
  calendars,
  contacts,
  bio,
  ai,
  followUps,
  tracking: new TrackingStore(join(dataDir, "tracking.json")),
  publicUrl: process.env.MAIL_APP_PUBLIC_URL || undefined,
  // The web app's address(es), comma-separated: its own image loads aren't counted as opens.
  appOrigins: (process.env.MAIL_APP_WEB_ORIGINS ?? "https://mail.advoxel.com").split(",").map((s) => s.trim()).filter(Boolean),
  googleClient: {
    status: () => ({
      configured: Boolean(google()),
      source: envGoogle ? "environment" : store.googleClient() ? "app" : null,
      clientId: google()?.clientId ?? null,
    }),
    save: async (client) => {
      if (envGoogle) throw new MailError(409, "The OAuth client is set in the server's environment; change it there");
      try {
        await checkGoogleClient(client);
      } catch (err) {
        throw new MailError(400, (err as Error).message);
      }
      store.setGoogleClient(client);
    },
    remove: () => {
      if (envGoogle) throw new MailError(409, "The OAuth client is set in the server's environment; remove it there");
      store.setGoogleClient(null);
    },
  },
  lock: new LockService(join(dataDir, "lock.json"), mail),
  version: process.env.npm_package_version,
});
scheduler.start();
watcher.start();
reminders.start();
contacts.start();
console.log(`Data: ${dataDir}`);

async function shutdown() {
  scheduler.stop();
  watcher.stop();
  reminders.stop();
  contacts.stop();
  server.close();
  await mail.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
