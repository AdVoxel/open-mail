// Mail waiting for your reply, by a simple rule (no AI): a conversation in an
// inbox whose last message is from someone else, sent to you (in To, not only
// Cc), with no later reply from you in Sent, for at least a few days. "Ignore"
// silences a conversation until someone writes in it again.
import { existsSync, readFileSync } from "node:fs";
import { writeJsonAtomic } from "./config.js";
import type { MailService } from "./mail.js";
import type { FollowUp, FollowUpsResult, MessageHeader } from "./types.js";

const DAY = 24 * 60 * 60_000;
/** Older mail isn't brought up (it would flood the first check). */
const MAX_AGE = 30 * DAY;
/** Messages looked at in the inboxes and in Sent, newest first. */
const WINDOW = 200;
/** A check is kept this long (each one reads every inbox and Sent folder). */
const CACHE_MS = 5 * 60_000;
/** Senders that never wait for an answer. */
const AUTOMATED = /(^|[._+-])(no-?reply|do-?not-?reply|notifications?|notify|newsletters?|mailer-daemon|postmaster|bounces?|alerts?|marketing|updates|digest)([._+-]|@)/i;

interface FollowUpFile {
  /** Conversation → the date of its last message when it was ignored. */
  ignored: Record<string, string>;
}

/** A conversation's key: its thread id (Message-ID based ones are the same in every account). */
function conversationOf(m: MessageHeader): string {
  if (!m.threadId) return `m:${m.accountId}:${m.folder}:${m.uid}`;
  return m.threadId.startsWith("<") ? `t:${m.threadId}` : `t:${m.accountId}:${m.threadId}`;
}

export class FollowUpService {
  private data: FollowUpFile;
  private cache?: { at: number; afterDays: number; result: FollowUpsResult };

  constructor(
    private path: string,
    private mail: MailService,
  ) {
    let data: FollowUpFile = { ignored: {} };
    try {
      if (existsSync(path)) data = JSON.parse(readFileSync(path, "utf8")) as FollowUpFile;
    } catch (err) {
      console.warn(`[follow-ups] couldn't read ${path}, starting fresh: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.data = { ignored: data.ignored ?? {} };
  }

  /** Conversations whose last message has waited at least `afterDays` for your reply. */
  async list(afterDays = 3, fresh = false): Promise<FollowUpsResult> {
    if (!fresh && this.cache && this.cache.afterDays === afterDays && Date.now() - this.cache.at < CACHE_MS) return this.cache.result;

    const own = new Set(this.mail.listAccounts().flatMap((a) => [a.address, a.login]).map((x) => x.trim().toLowerCase()));
    const isOwn = (address: string) => own.has(address.trim().toLowerCase());
    const [inbox, sent] = await Promise.all([this.mail.listAll("inbox", WINDOW), this.mail.listAll("sent", WINDOW)]);

    // Your last reply in each conversation.
    const lastReply = new Map<string, number>();
    for (const s of sent.messages) {
      const key = conversationOf(s);
      lastReply.set(key, Math.max(lastReply.get(key) ?? 0, Date.parse(s.date)));
    }

    // The last message of each conversation in the inboxes.
    const latest = new Map<string, MessageHeader>();
    for (const m of inbox.messages) {
      const key = conversationOf(m);
      const current = latest.get(key);
      if (!current || Date.parse(m.date) > Date.parse(current.date)) latest.set(key, m);
    }

    const now = Date.now();
    const items: FollowUp[] = [];
    for (const [conversation, m] of latest) {
      const at = Date.parse(m.date);
      const age = now - at;
      if (age < afterDays * DAY || age > MAX_AGE) continue;
      if (isOwn(m.from.address) || AUTOMATED.test(m.from.address)) continue; // the last word is yours, or a robot's
      if (!m.to.some((a) => isOwn(a.address))) continue; // only in Cc (or Bcc, or a list): not for you to answer
      if (m.answered || (lastReply.get(conversation) ?? 0) > at) continue; // you replied
      const ignored = this.data.ignored[conversation];
      if (ignored && at <= Date.parse(ignored)) continue; // ignored, and nobody wrote since
      items.push({ accountId: m.accountId, folder: m.folder, uid: m.uid, subject: m.subject, from: m.from, date: m.date, conversation });
    }
    items.sort((a, b) => Date.parse(a.date) - Date.parse(b.date)); // longest waiting first

    const result: FollowUpsResult = { items, checkedAt: new Date().toISOString() };
    this.cache = { at: Date.now(), afterDays, result };
    return result;
  }

  /** Stops flagging a conversation until a message newer than `date` arrives in it. */
  ignore(conversation: string, date: string): void {
    this.data.ignored[conversation] = date;
    // Forget ignores older than the window: those conversations can't come back anyway.
    for (const [key, at] of Object.entries(this.data.ignored)) if (Date.now() - Date.parse(at) > 2 * MAX_AGE) delete this.data.ignored[key];
    writeJsonAtomic(this.path, this.data);
    if (this.cache) this.cache.result = { ...this.cache.result, items: this.cache.result.items.filter((f) => f.conversation !== conversation) };
  }
}
