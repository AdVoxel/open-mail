import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Linking, Platform, ScrollView, TextInput, View } from "react-native";
import { router } from "expo-router";
import { ArrowLeft, Check, ChevronDown, ChevronUp, Trash2 } from "lucide-react-native";
import {
  ACCOUNT_COLORS,
  MAIL_PRESETS,
  type AccountInfo,
  type AccountInput,
  type HostConfig,
  type MailLabel,
  type BlockKind,
  type BlockRule,
  type AiProvider,
} from "@mail-app/api-client";
import { Button, ButtonText } from "@/components/ui/button";
import { Pressable } from "@/components/ui/pressable";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { ServerForm } from "@/src/components/ConnectScreen";
import { SignaturePreview } from "@/src/components/SignaturePreview";
import { AccountCalendarSettings } from "@/src/components/CalendarSetup";
import {
  Card,
  Header,
  IconButton,
  Initials,
  LabelChip,
  LabeledInput,
  SectionTitle,
  Segmented,
  ToggleRow,
  useConfirm,
  useNotify,
} from "@/src/components/kit";
import { useAi } from "@/src/lib/ai";
import { FOLLOW_UP_DAYS, useFollowUps } from "@/src/lib/followUps";
import { useAccountMarker, type AccountMarker } from "@/src/lib/accountMarker";
import { useApi, useConnection } from "@/src/lib/connection";
import { useIsWide } from "@/src/lib/format";
import { CHECK_INTERVALS, useMail, type CheckInterval } from "@/src/lib/mail";
import { AUTO_LOCK_OPTIONS, useLock, type AutoLock } from "@/src/lib/lock";
import { useNotifications } from "@/src/lib/notifications";
import { SEND_DELAYS, useSendDelay, type SendDelay } from "@/src/lib/sendDelay";
import { useAutoDrafts, useFixBeforeSend, useTrackOpens } from "@/src/lib/composePrefs";
import { ACCENTS, SURFACE_PRESETS, useColors, useThemeMode, type SurfaceArea } from "@/src/lib/theme";

const inputClass = "h-10 rounded-lg border border-border bg-background px-3 text-sm text-foreground font-sans web:outline-none";

function ColorPicker({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  return (
    <View className="gap-1.5">
      <Text size="sm" className="font-medium">
        Color
      </Text>
      <View className="flex-row flex-wrap gap-2">
        {ACCOUNT_COLORS.map((color) => (
          <Pressable
            key={color}
            onPress={() => onChange(color)}
            accessibilityLabel={`Color ${color}`}
            style={{ backgroundColor: color }}
            className={`h-8 w-8 items-center justify-center rounded-full ${value === color ? "border-2 border-foreground" : ""}`}
          >
            {value === color ? <Check size={16} color="#ffffff" strokeWidth={3} /> : null}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function SignatureEditor({ value, onChange }: { value: string; onChange: (html: string) => void }) {
  const colors = useColors();
  return (
    <View className="gap-1.5">
      <Text size="sm" className="font-medium">
        Signature (HTML)
      </Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        multiline
        placeholder={'<p><b>Your name</b><br>Your title · <a href="https://example.com">example.com</a></p>'}
        placeholderTextColor={colors.muted}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        textAlignVertical="top"
        className="min-h-[110px] rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs text-foreground web:outline-none"
      />
      {value.trim() ? (
        <View className="gap-1">
          <Text size="xs" className="text-muted-foreground">
            Preview
          </Text>
          <SignaturePreview html={value} />
        </View>
      ) : (
        <Text size="xs" className="text-muted-foreground">
          Added below what you write, above quoted replies. You can turn it off for a single message when composing.
        </Text>
      )}
    </View>
  );
}

function providerName(account: AccountInfo): string {
  return MAIL_PRESETS.find((p) => p.imap.host === account.imapHost)?.label ?? account.imapHost;
}

// ------------------------------------------------------------- accounts

function AccountRow({ account, last }: { account: AccountInfo; last: boolean }) {
  const api = useApi();
  const notify = useNotify();
  const confirm = useConfirm();
  const { reloadAccounts } = useMail();
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState(account.label);
  const [color, setColor] = useState(account.color);
  const [signature, setSignature] = useState(account.signature);
  const [name, setName] = useState(account.name);
  const [saveSentCopy, setSaveSentCopy] = useState(account.saveSentCopy);
  const [importContacts, setImportContacts] = useState(account.importContacts ?? true);
  const [busy, setBusy] = useState(false);
  const editable = account.source === "app";

  async function save() {
    setBusy(true);
    try {
      await api.updateAccount(account.id, { label: label.trim() || account.address, color, signature: signature.trim(), name: name.trim(), saveSentCopy, importContacts });
      await reloadAccounts();
      notify("Account updated");
      setOpen(false);
    } catch (e) {
      notify("Couldn't update the account", (e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const ok = await confirm({
      title: `Remove ${account.label}?`,
      message: "The server forgets this account and its password. Your mail stays with the provider.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.removeAccount(account.id);
      await reloadAccounts();
      notify("Account removed");
    } catch (e) {
      notify("Couldn't remove the account", (e as Error).message, "error");
    }
  }

  return (
    <View className={last ? "" : "border-b border-border/70"}>
      <Pressable onPress={() => editable && setOpen((o) => !o)} className="flex-row items-center gap-3 px-4 py-3 data-[hover=true]:bg-accent/50">
        <Initials name={account.label} size={36} color={account.color} />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="font-medium">
            {account.label}
          </Text>
          <Text size="sm" numberOfLines={1} className="text-muted-foreground">
            {account.address} · {providerName(account)}
            {account.source === "env" ? " · from environment" : ""}
          </Text>
        </View>
        {editable ? <IconButton icon={open ? ChevronUp : ChevronDown} label="Edit" onPress={() => setOpen((o) => !o)} /> : null}
        {editable ? <IconButton icon={Trash2} label="Remove" onPress={() => void remove()} /> : null}
      </Pressable>
      {open ? (
        <View className="gap-3 px-4 pb-4">
          <View className="flex-row flex-wrap gap-3">
            <LabeledInput label="Label" value={label} onChange={setLabel} className="min-w-[200px] flex-1" />
            <LabeledInput label="Sender name" value={name} onChange={setName} placeholder="Shown in the From field" className="min-w-[200px] flex-1" />
          </View>
          <ColorPicker value={color} onChange={setColor} />
          <SignatureEditor value={signature} onChange={setSignature} />
          <AccountCalendarSettings account={account} />
          <ToggleRow
            label="Save a copy in Sent"
            hint="Turn on if sent mail doesn't appear in this account's Sent folder (needed for iCloud)."
            value={saveSentCopy}
            onChange={setSaveSentCopy}
          />
          {account.calendar.provider ? (
            <ToggleRow
              label="Import contacts automatically"
              hint={contactsHint(account.calendar.provider, account.calendar.connected)}
              value={importContacts}
              onChange={setImportContacts}
            />
          ) : null}
          <View className="flex-row gap-2">
            <Button size="sm" className="rounded-lg" disabled={busy} onPress={() => void save()}>
              <ButtonText>Save</ButtonText>
            </Button>
            <Button size="sm" variant="ghost" className="rounded-lg" onPress={() => setOpen(false)}>
              <ButtonText>Cancel</ButtonText>
            </Button>
          </View>
        </View>
      ) : null}
    </View>
  );
}

function HostFields({ title, value, onChange }: { title: string; value: HostConfig; onChange: (v: HostConfig) => void }) {
  return (
    <View className="gap-2">
      <Text size="sm" className="font-semibold">
        {title}
      </Text>
      <View className="flex-row flex-wrap items-end gap-3">
        <LabeledInput label="Host" value={value.host} onChange={(host) => onChange({ ...value, host })} className="min-w-[180px] flex-1" />
        <LabeledInput
          label="Port"
          value={String(value.port || "")}
          onChange={(port) => onChange({ ...value, port: Number(port.replace(/\D/g, "")) || 0 })}
          keyboardType="number-pad"
          className="w-24"
        />
        <View className="h-10 flex-row items-center gap-2">
          <Text size="sm" className="text-muted-foreground">
            SSL/TLS
          </Text>
          <Switch size="sm" value={value.secure} onValueChange={(secure) => onChange({ ...value, secure })} />
        </View>
      </View>
    </View>
  );
}

const CUSTOM = "custom";

/** What "Import contacts automatically" needs for this kind of account. */
function contactsHint(provider: "icloud" | "google", connected: boolean): string {
  if (provider === "icloud") return "Your iCloud contacts, with the same app password. Refreshed every hour.";
  return connected
    ? "Your Google contacts and the people Gmail remembers. Refreshed every hour."
    : "Gmail: also click \"Connect Google\" in this account's Calendar settings, signing in with the login address (not an alias), so the server can read your contacts.";
}

function AddAccount() {
  const api = useApi();
  const notify = useNotify();
  const { capabilities } = useConnection();
  const { accounts, reloadAccounts } = useMail();
  const [presetId, setPresetId] = useState(MAIL_PRESETS[0]!.id);
  const [address, setAddress] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [user, setUser] = useState("");
  const [advanced, setAdvanced] = useState(false);
  const [imap, setImap] = useState<HostConfig>({ host: "", port: 993, secure: true });
  const [smtp, setSmtp] = useState<HostConfig>({ host: "", port: 465, secure: true });
  const [busy, setBusy] = useState<"test" | "add" | "google" | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [importContacts, setImportContacts] = useState(true);

  const preset = MAIL_PRESETS.find((p) => p.id === presetId);
  const input = (): AccountInput => ({
    address: address.trim(),
    password,
    name: name.trim() || undefined,
    user: user.trim() || undefined,
    imap: preset ? preset.imap : imap,
    smtp: preset ? preset.smtp : smtp,
    // "Gmail", "iCloud"... unless that label is taken; then the server uses the address.
    label: preset && !accounts.some((a) => a.label === preset.label) ? preset.label : undefined,
    importContacts: preset?.calendar ? importContacts : undefined,
  });
  const ready = address.includes("@") && password.length > 0 && (preset || (imap.host && smtp.host && imap.port && smtp.port));

  async function run(kind: "test" | "add") {
    setBusy(kind);
    setResult(null);
    try {
      if (kind === "test") {
        await api.testAccount(input());
        setResult({ ok: true, text: "Connection works" });
      } else {
        const account = await api.addAccount(input());
        await reloadAccounts();
        notify("Account added", account.address);
        setAddress("");
        setPassword("");
        setName("");
        setUser("");
      }
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function google() {
    setBusy("google");
    setResult(null);
    try {
      const { sessionId, url } = await api.startGoogleSignIn();
      await Linking.openURL(url);
      const deadline = Date.now() + 5 * 60_000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2000));
        const status = await api.googleSignInStatus(sessionId);
        if (status.status === "done") {
          await reloadAccounts();
          notify("Account added", status.account?.address);
          return;
        }
        if (status.status === "error") throw new Error(status.error ?? "Google sign-in failed");
      }
      throw new Error("Google sign-in timed out");
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="gap-4 p-4">
      <Segmented
        value={presetId}
        onChange={(id) => {
          setPresetId(id);
          setResult(null);
        }}
        options={[...MAIL_PRESETS.map((p) => ({ value: p.id, label: p.label })), { value: CUSTOM, label: "Other" }]}
      />
      {preset ? (
        <Text size="sm" className="text-muted-foreground">
          {preset.help}
        </Text>
      ) : (
        <Text size="sm" className="text-muted-foreground">
          Any provider with IMAP and SMTP. Port 993 + SSL for IMAP; 465 + SSL or 587 without SSL (STARTTLS) for SMTP.
        </Text>
      )}
      <View className="flex-row flex-wrap gap-3">
        <LabeledInput label="Email address" value={address} onChange={setAddress} placeholder="you@example.com" keyboardType="email-address" className="min-w-[220px] flex-1" />
        <LabeledInput label="App password" value={password} onChange={setPassword} secure className="min-w-[220px] flex-1" />
      </View>
      <LabeledInput label="Sender name (optional)" value={name} onChange={setName} placeholder="Shown to recipients" />
      {!preset ? (
        <>
          <HostFields title="Incoming (IMAP)" value={imap} onChange={setImap} />
          <HostFields title="Outgoing (SMTP)" value={smtp} onChange={setSmtp} />
        </>
      ) : null}
      <Pressable onPress={() => setAdvanced((a) => !a)} className="self-start">
        <Text size="sm" className="text-muted-foreground underline">
          {advanced ? "Hide advanced" : "Advanced"}
        </Text>
      </Pressable>
      {advanced ? (
        <LabeledInput label="Login username (if not the email address)" value={user} onChange={setUser} placeholder={address || "username"} />
      ) : null}
      {preset?.calendar ? (
        <ToggleRow
          label="Import contacts automatically"
          hint={contactsHint(preset.calendar, false)}
          value={importContacts}
          onChange={setImportContacts}
        />
      ) : null}
      <View className="flex-row flex-wrap items-center gap-2">
        <Button className="rounded-lg" disabled={!ready || busy !== null} onPress={() => void run("add")}>
          <ButtonText>{busy === "add" ? "Adding…" : "Add account"}</ButtonText>
        </Button>
        <Button variant="outline" className="rounded-lg" disabled={!ready || busy !== null} onPress={() => void run("test")}>
          <ButtonText>{busy === "test" ? "Testing…" : "Test connection"}</ButtonText>
        </Button>
        {presetId === "gmail" && capabilities?.googleSignIn ? (
          <Button variant="ghost" className="rounded-lg" disabled={busy !== null} onPress={() => void google()}>
            <ButtonText>{busy === "google" ? "Waiting for Google…" : "Sign in with Google instead"}</ButtonText>
          </Button>
        ) : null}
      </View>
      {result ? (
        <Text size="sm" className={result.ok ? "text-muted-foreground" : "text-destructive"}>
          {result.text}
        </Text>
      ) : null}
    </Card>
  );
}

// ----------------------------------------------------------- screen lock

function ScreenLockSection() {
  const api = useApi();
  const notify = useNotify();
  const colors = useColors();
  const lock = useLock();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [mode, setMode] = useState<"idle" | "change" | "off">("idle");
  const [busy, setBusy] = useState(false);
  const field = "h-10 rounded-lg border border-border bg-background px-3 text-sm text-foreground font-sans web:outline-none";

  const reset = () => {
    setCurrent("");
    setPassword("");
    setConfirm("");
    setMode("idle");
  };
  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await action();
      notify(done);
      reset();
    } catch (e) {
      notify("Couldn't save", (e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const setNew = (withCurrent: boolean) =>
    run(async () => {
      if (password !== confirm) throw new Error("The passwords don't match");
      await api.setLockPassword(password, withCurrent ? current : undefined);
      lock.setEnabled(true);
    }, withCurrent ? "Password changed" : "Screen lock on");

  const newPasswordFields = (
    <>
      <TextInput value={password} onChangeText={setPassword} secureTextEntry placeholder="New password (4+ characters)" placeholderTextColor={colors.muted} className={field} />
      <TextInput value={confirm} onChangeText={setConfirm} secureTextEntry placeholder="New password again" placeholderTextColor={colors.muted} className={field} />
    </>
  );

  if (!lock.enabled) {
    return (
      <Card className="gap-3 p-4">
        <Text size="xs" className="text-muted-foreground">
          Locks the app with a password, on every device. If you forget it, a code is emailed to one of your accounts. It hides your mail on screen; it doesn't encrypt it.
        </Text>
        {newPasswordFields}
        <View className="items-start">
          <Button size="sm" className="rounded-lg" disabled={busy || password.length < 4} onPress={() => void setNew(false)}>
            <ButtonText>Turn on screen lock</ButtonText>
          </Button>
        </View>
      </Card>
    );
  }

  return (
    <Card className="gap-3 p-4">
      <View className="flex-row flex-wrap items-center gap-3">
        <Text size="sm" className="flex-1 font-medium">
          Screen lock is on
        </Text>
        <Button size="sm" variant="outline" className="rounded-lg" onPress={lock.lock}>
          <ButtonText>Lock now</ButtonText>
        </Button>
      </View>
      <View className="gap-1.5">
        <Text size="sm" className="font-medium">
          Lock after
        </Text>
        <View className="items-start">
          <Segmented
            value={String(lock.autoLock)}
            onChange={(v) => lock.setAutoLock(Number(v) as AutoLock)}
            options={AUTO_LOCK_OPTIONS.map((m) => ({ value: String(m), label: m === 0 ? "Never" : `${m} min` }))}
          />
        </View>
        <Text size="xs" className="text-muted-foreground">
          Without use on this device. The app also locks whenever it starts.
        </Text>
      </View>
      <ToggleRow
        label="Lock when minimized"
        hint="Locks as soon as the app is minimized, hidden or in the background. Closing the app always locks it."
        value={lock.lockOnHide}
        onChange={lock.setLockOnHide}
      />
      {lock.biometric ? (
        <ToggleRow
          label={`Unlock with ${lock.biometric.name}`}
          hint={
            lock.biometric.kind === "touch-id"
              ? "Your fingerprint, on this Mac. The password still works."
              : "Your face with the camera, your fingerprint or your Windows PIN, on this computer. The password still works."
          }
          value={lock.biometricEnabled}
          onChange={(on) => {
            if (!on) return lock.setBiometricEnabled(false);
            const name = lock.biometric?.name ?? "";
            // Turned on only after a first yes, so it's known to work here.
            lock.verifyBiometric().then(
              () => {
                lock.setBiometricEnabled(true);
                notify(`${name} on`);
              },
              (e: Error) => notify(`Couldn't turn on ${name}`, e.message, "error"),
            );
          }}
        />
      ) : null}
      {mode === "idle" ? (
        <View className="flex-row gap-2">
          <Button size="sm" variant="outline" className="rounded-lg" onPress={() => setMode("change")}>
            <ButtonText>Change password</ButtonText>
          </Button>
          <Button size="sm" variant="ghost" className="rounded-lg" onPress={() => setMode("off")}>
            <ButtonText>Turn off</ButtonText>
          </Button>
        </View>
      ) : (
        <View className="gap-2">
          <TextInput value={current} onChangeText={setCurrent} secureTextEntry placeholder="Current password" placeholderTextColor={colors.muted} className={field} />
          {mode === "change" ? newPasswordFields : null}
          <View className="flex-row gap-2">
            <Button
              size="sm"
              className="rounded-lg"
              disabled={busy || !current || (mode === "change" && password.length < 4)}
              onPress={() =>
                void (mode === "change"
                  ? setNew(true)
                  : run(async () => {
                      await api.disableLock(current);
                      lock.setEnabled(false);
                    }, "Screen lock off"))
              }
            >
              <ButtonText>{mode === "change" ? "Change password" : "Turn off screen lock"}</ButtonText>
            </Button>
            <Button size="sm" variant="ghost" className="rounded-lg" onPress={reset}>
              <ButtonText>Cancel</ButtonText>
            </Button>
          </View>
        </View>
      )}
    </Card>
  );
}

// --------------------------------------------------------------- sending

function SendDelaySection() {
  const [delay, setDelay] = useSendDelay();
  const [autoDrafts, setAutoDrafts] = useAutoDrafts();
  const [trackOpens, setTrackOpens] = useTrackOpens();
  return (
    <Card className="gap-3 p-4">
      <ToggleRow
        label="Save drafts automatically"
        hint="What you write goes to the account's Drafts folder as you type, so closing the window or the app doesn't lose it."
        value={autoDrafts}
        onChange={setAutoDrafts}
      />
      <ToggleRow
        label="Track opens"
        hint="New messages get a tiny image that tells your server when it's loaded (change it per message in Compose). Needs the server online; approximate."
        value={trackOpens}
        onChange={setTrackOpens}
      />
      <View>
        <Text size="sm" className="font-medium">
          Delay sending
        </Text>
        <Text size="xs" className="text-muted-foreground">
          Every message waits this long before it goes out, with an Undo button meanwhile. It still goes out if you close the app.
        </Text>
      </View>
      <View className="items-start">
        <Segmented
          value={String(delay)}
          onChange={(value) => setDelay(Number(value) as SendDelay)}
          options={SEND_DELAYS.map((s) => ({ value: String(s), label: s === 0 ? "Off" : `${s} s` }))}
        />
      </View>
    </Card>
  );
}

// -------------------------------------------------------------------- AI

const AI_PROVIDERS: { value: AiProvider; label: string; keyHint: string; keyUrl: string }[] = [
  { value: "openai", label: "OpenAI", keyHint: "sk-…", keyUrl: "https://platform.openai.com/api-keys" },
  { value: "deepseek", label: "DeepSeek", keyHint: "sk-…", keyUrl: "https://platform.deepseek.com/api_keys" },
];

/** One service's API key: saved (masked, with Remove) or a field to paste it. */
function AiKeyRow({ provider }: { provider: (typeof AI_PROVIDERS)[number] }) {
  const { settings, save } = useAi();
  const notify = useNotify();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const saved = settings?.keys[provider.value] ?? null;

  const run = async (key: string | null) => {
    setBusy(true);
    try {
      await save({ keys: { [provider.value]: key } });
      setValue("");
      notify(key ? `${provider.label} key saved` : `${provider.label} key removed`);
    } catch (e) {
      notify(`Couldn't save the ${provider.label} key`, (e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View className="gap-1.5">
      <Text size="sm" className="font-medium">
        {provider.label} API key
      </Text>
      {saved ? (
        <View className="flex-row items-center gap-2">
          <Text size="sm" className="flex-1 text-muted-foreground">
            Saved · {saved}
          </Text>
          <Button size="sm" variant="outline" className="rounded-lg" disabled={busy} onPress={() => void run(null)}>
            <ButtonText>Remove</ButtonText>
          </Button>
        </View>
      ) : (
        <View className="flex-row items-center gap-2">
          <TextInput
            value={value}
            onChangeText={setValue}
            placeholder={provider.keyHint}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            className={`${inputClass} flex-1`}
          />
          <Button size="sm" className="rounded-lg" disabled={busy || value.trim().length < 10} onPress={() => void run(value.trim())}>
            <ButtonText>{busy ? "Checking…" : "Save"}</ButtonText>
          </Button>
        </View>
      )}
      {!saved ? (
        <Text size="xs" className="text-muted-foreground">
          Create one at{" "}
          <Text size="xs" className="text-foreground underline" onPress={() => void Linking.openURL(provider.keyUrl)}>
            {provider.keyUrl.replace("https://", "")}
          </Text>
          . It&apos;s checked, then kept encrypted on your server; the apps never get it back.
        </Text>
      ) : null}
    </View>
  );
}

/** The model for the chosen service: typed, or picked from the ones the key can use. */
function AiModelPicker({ provider }: { provider: AiProvider }) {
  const api = useApi();
  const notify = useNotify();
  const { settings, save } = useAi();
  const current = settings?.models[provider] ?? "";
  const [value, setValue] = useState(current);
  const [models, setModels] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(false);
  const hasKey = Boolean(settings?.keys[provider]);

  useEffect(() => {
    setValue(current);
    setModels(null);
  }, [provider, current]);

  const pick = async (model: string) => {
    setValue(model);
    try {
      await save({ models: { [provider]: model } });
    } catch (e) {
      notify("Couldn't change the model", (e as Error).message, "error");
    }
  };

  const load = async () => {
    setLoading(true);
    try {
      setModels(await api.aiModels(provider));
    } catch (e) {
      notify("Couldn't load the models", (e as Error).message, "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <View className="gap-1.5">
      <Text size="sm" className="font-medium">
        Model
      </Text>
      <View className="flex-row items-center gap-2">
        <TextInput value={value} onChangeText={setValue} autoCapitalize="none" autoCorrect={false} className={`${inputClass} flex-1`} />
        {value.trim() && value.trim() !== current ? (
          <Button size="sm" className="rounded-lg" onPress={() => void pick(value.trim())}>
            <ButtonText>Use</ButtonText>
          </Button>
        ) : null}
        {hasKey ? (
          <Button size="sm" variant="outline" className="rounded-lg" disabled={loading} onPress={() => void load()}>
            <ButtonText>{loading ? "Loading…" : "Show models"}</ButtonText>
          </Button>
        ) : null}
      </View>
      {models && !models.length ? (
        <Text size="xs" className="text-destructive">
          This key can&apos;t use any chat models. Allow some (e.g. gpt-4o-mini) for the key&apos;s project in the service&apos;s dashboard
          (OpenAI: Settings › Limits), or use a key from a project without limits.
        </Text>
      ) : models ? (
        <View className="flex-row flex-wrap gap-1.5 pt-1">
          {models.map((m) => (
            <Pressable
              key={m}
              onPress={() => void pick(m)}
              className={`rounded-full border px-2.5 py-1 ${m === current ? "border-primary bg-primary" : "border-border data-[hover=true]:bg-accent"}`}
            >
              <Text size="xs" className={m === current ? "text-primary-foreground" : "text-foreground"}>
                {m}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function AiSection() {
  const { settings, save } = useAi();
  const notify = useNotify();
  const [fixBeforeSend, setFixBeforeSend] = useFixBeforeSend();
  if (!settings) {
    return (
      <Card className="p-4">
        <Text size="sm" className="text-muted-foreground">
          Your server doesn&apos;t offer AI yet: update it to use OpenAI or DeepSeek here.
        </Text>
      </Card>
    );
  }
  const change = (update: Parameters<typeof save>[0]) => void save(update).catch((e: Error) => notify("Couldn't save", e.message, "error"));
  const chosen = AI_PROVIDERS.find((p) => p.value === settings.provider)!;
  return (
    <Card className="gap-4 p-4">
      <View>
        <Text size="sm" className="font-medium">
          Service
        </Text>
        <Text size="xs" className="text-muted-foreground">
          Used to improve, translate and correct what you write in Compose. Your text is sent to this service when you use
          them.
        </Text>
      </View>
      <View className="items-start">
        <Segmented value={settings.provider} onChange={(provider) => change({ provider })} options={AI_PROVIDERS.map((p) => ({ value: p.value, label: p.label }))} />
      </View>
      <AiKeyRow key={chosen.value} provider={chosen} />
      <AiModelPicker provider={settings.provider} />
      {!settings.ready ? (
        <Text size="xs" className="text-muted-foreground">
          Add a {chosen.label} API key to use AI in Compose.
        </Text>
      ) : null}
      <ToggleRow
        label="Check for mistakes before sending"
        hint="Send runs Fix errors first. If it finds any, the corrections show in your email and you choose: send with the fixes, send as written, or keep editing."
        value={fixBeforeSend}
        onChange={setFixBeforeSend}
      />
    </Card>
  );
}

// --------------------------------------------------------- notifications

/** Desktop app: OpenMail as the system's mail app, for email links (mailto:) clicked anywhere. */
function DefaultMailAppSection() {
  const colors = useColors();
  const desktop = Platform.OS === "web" ? window.mailDesktopWindow : undefined;
  const [status, setStatus] = useState<{ isDefault: boolean; viaSettings: boolean } | null>(null);
  const refresh = () => void desktop?.mailAppStatus?.().then(setStatus, () => setStatus(null));
  useEffect(() => {
    refresh();
    // Windows: the choice is made in Settings; it shows here when you come back to the app.
    if (Platform.OS !== "web") return;
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!status || !desktop?.makeDefaultMailApp) return null;
  const makeDefault = desktop.makeDefaultMailApp;

  return (
    <>
      <SectionTitle>Default mail app</SectionTitle>
      <Card className="flex-row items-center gap-3 p-4">
        <View className="flex-1">
          <Text size="sm" className="font-medium">
            {status.isDefault ? "OpenMail opens email links" : "Email links open in another app"}
          </Text>
          <Text size="xs" className="text-muted-foreground">
            {status.viaSettings && !status.isDefault
              ? "Links such as mailto:someone@example.com start a new message here. Windows lets you choose this in its Settings: pick OpenMail for MAILTO."
              : "Links such as mailto:someone@example.com, in the browser or other apps, start a new message here."}
          </Text>
        </View>
        {status.isDefault ? (
          <Check size={18} color={colors.accent} strokeWidth={2.5} />
        ) : (
          <Button size="sm" className="rounded-lg" onPress={() => void makeDefault().then(refresh)}>
            <ButtonText>{status.viaSettings ? "Open Windows Settings" : "Make default"}</ButtonText>
          </Button>
        )}
      </Card>
    </>
  );
}

function NotificationsSection() {
  const notify = useNotify();
  const { supported, enabled, permission, setEnabled, test, eventAlerts, setEventAlerts } = useNotifications();
  const followUps = useFollowUps();
  const alertsRow = (
    <>
      <ToggleRow
        label="Calendar alerts"
        hint="When an event's alert is due: a notice in the app, and a system notification when those are on."
        value={eventAlerts}
        onChange={setEventAlerts}
      />
      <ToggleRow
        label="Waiting for my reply"
        hint={`A yellow "Follow-up" button on the email in the list when a conversation's last message is from someone else, sent to you (not only in Cc), and you haven't replied for ${FOLLOW_UP_DAYS} days. "Ignore" silences it until someone writes again.`}
        value={followUps.enabled}
        onChange={followUps.setEnabled}
      />
    </>
  );

  if (!supported) {
    return (
      <Card className="gap-3 p-4">
        <Text size="sm" className="text-muted-foreground">
          New-mail notifications work in the browser and the desktop app for now. Phones are coming later.
        </Text>
        {alertsRow}
      </Card>
    );
  }

  const hint =
    permission === "denied"
      ? "Blocked. Allow notifications for this app in your browser or system settings, then turn this on again."
      : "A notification with the subject and the start of the message when mail arrives in an inbox.";

  return (
    <Card className="gap-3 p-4">
      <ToggleRow
        label="New mail notifications"
        hint={hint}
        value={enabled}
        onChange={(on) =>
          void setEnabled(on).then((result) => {
            if (on && result === "denied") {
              notify(
                "Notifications are blocked",
                typeof window !== "undefined" && window.mailDesktopNotifications
                  ? "This computer has no notification service available. On Windows, turn on notifications in Settings > System > Notifications."
                  : "Click the lock icon next to the address bar, allow Notifications for this site, then try again.",
                "error",
              );
            }
            if (on && result === "granted") test();
          })
        }
      />
      {enabled ? (
        <View className="items-start gap-1.5">
          <Button size="sm" variant="outline" className="rounded-lg" onPress={test}>
            <ButtonText>Send a test notification</ButtonText>
          </Button>
          <Text size="xs" className="text-muted-foreground">
            Nothing shows up? Do Not Disturb or a Focus (such as Sleep) keeps notifications quiet: they wait in the notification center.
          </Text>
        </View>
      ) : null}
      {alertsRow}
    </Card>
  );
}

// ---------------------------------------------------------------- labels

function LabelForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: Omit<MailLabel, "id">;
  submitLabel: string;
  onSubmit: (label: Omit<MailLabel, "id">) => Promise<void>;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(initial.name);
  const [color, setColor] = useState(initial.color);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    try {
      await onSubmit({ name: name.trim(), color });
      if (!onCancel) setName("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap items-end gap-3">
        <LabeledInput label="Name" value={name} onChange={setName} placeholder="e.g. Invoices" className="min-w-[200px] flex-1" />
        {name.trim() ? <LabelChip name={name.trim()} color={color} /> : null}
      </View>
      <ColorPicker value={color} onChange={setColor} />
      <View className="flex-row gap-2">
        <Button size="sm" className="rounded-lg" disabled={busy || !name.trim()} onPress={() => void submit()}>
          <ButtonText>{submitLabel}</ButtonText>
        </Button>
        {onCancel ? (
          <Button size="sm" variant="ghost" className="rounded-lg" onPress={onCancel}>
            <ButtonText>Cancel</ButtonText>
          </Button>
        ) : null}
      </View>
    </View>
  );
}

function LabelsSection() {
  const api = useApi();
  const notify = useNotify();
  const confirm = useConfirm();
  const { labels, reloadLabels } = useMail();
  const [editing, setEditing] = useState<string | null>(null);

  const run = async (done: string, action: () => Promise<unknown>) => {
    try {
      await action();
      await reloadLabels();
      notify(done);
      return true;
    } catch (e) {
      notify("Couldn't save the label", (e as Error).message, "error");
      return false;
    }
  };

  const remove = async (label: MailLabel) => {
    const ok = await confirm({
      title: `Delete “${label.name}”?`,
      message: "The label disappears from every message. The messages themselves stay where they are.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (ok) await run("Label deleted", () => api.removeLabel(label.id));
  };

  return (
    <Card>
      {labels.map((label) => (
        <View key={label.id} className="border-b border-border/70">
          {editing === label.id ? (
            <View className="p-4">
              <LabelForm
                initial={label}
                submitLabel="Save"
                onCancel={() => setEditing(null)}
                onSubmit={async (update) => {
                  if (await run("Label updated", () => api.updateLabel(label.id, update))) setEditing(null);
                }}
              />
            </View>
          ) : (
            <Pressable onPress={() => setEditing(label.id)} className="flex-row items-center gap-3 px-4 py-3 data-[hover=true]:bg-accent/50">
              <View className="flex-1 items-start">
                <LabelChip name={label.name} color={label.color} />
              </View>
              <IconButton icon={ChevronDown} label="Edit" onPress={() => setEditing(label.id)} />
              <IconButton icon={Trash2} label="Delete" onPress={() => void remove(label)} />
            </Pressable>
          )}
        </View>
      ))}
      <View className="gap-2 p-4">
        <Text size="sm" className="font-semibold">
          New label
        </Text>
        <LabelForm
          initial={{ name: "", color: ACCOUNT_COLORS[labels.length % ACCOUNT_COLORS.length]! }}
          submitLabel="Add label"
          onSubmit={async (label) => {
            await run("Label added", () => api.addLabel(label));
          }}
        />
      </View>
    </Card>
  );
}

// ------------------------------------------------------------ blocked senders

const BLOCK_KINDS = [
  { value: "address", label: "Address" },
  { value: "domain", label: "Domain" },
  { value: "regex", label: "Regex" },
] as const;

/** Rules whose senders' new mail goes to spam on its own: list, add, remove. */
function BlockedSendersSection() {
  const api = useApi();
  const notify = useNotify();
  const colors = useColors();
  const [rules, setRules] = useState<BlockRule[] | null>(null);
  const [kind, setKind] = useState<BlockKind>("address");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      setRules(await api.blocklist());
    } catch {
      setRules([]); // older servers: no blocking
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const add = async () => {
    setBusy(true);
    try {
      await api.addBlock({ kind, value: value.trim() });
      setValue("");
      await load();
      notify("Sender blocked", "New mail from it goes to spam.");
    } catch (e) {
      notify("Couldn't block", (e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  };
  const remove = async (rule: BlockRule) => {
    try {
      await api.removeBlock(rule.id);
      await load();
      notify("Unblocked", rule.value);
    } catch (e) {
      notify("Couldn't unblock", (e as Error).message, "error");
    }
  };
  const describeRule = (r: BlockRule) => (r.kind === "address" ? r.value : r.kind === "domain" ? `Everyone at @${r.value.replace(/^.*@/, "")}` : `/${r.value}/`);

  return (
    <Card>
      <View className="gap-3 p-4">
        <Text size="xs" className="text-muted-foreground">
          New mail from these senders goes to the account's spam folder on its own, without a notification. Add them here or with the Spam button on a message.
        </Text>
        {rules === null ? null : rules.length ? (
          <View>
            {rules.map((r, i) => (
              <View key={r.id} className={`flex-row items-center gap-3 py-2 ${i < rules.length - 1 ? "border-b border-border/70" : ""}`}>
                <View className="min-w-0 flex-1">
                  <Text size="sm" numberOfLines={1} className={r.kind === "regex" ? "font-mono" : ""}>
                    {describeRule(r)}
                  </Text>
                  <Text size="xs" className="text-muted-foreground">
                    {r.kind === "address" ? "Address" : r.kind === "domain" ? "Domain" : "Regular expression"}
                    {r.hits ? ` · ${r.hits} sent to spam` : ""}
                  </Text>
                </View>
                <IconButton icon={Trash2} label="Unblock" onPress={() => void remove(r)} />
              </View>
            ))}
          </View>
        ) : (
          <Text size="sm" className="text-muted-foreground">
            No blocked senders.
          </Text>
        )}
        <View className="flex-row flex-wrap items-center gap-2">
          <Segmented<BlockKind> value={kind} onChange={setKind} options={BLOCK_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
          <TextInput
            value={value}
            onChangeText={setValue}
            onSubmitEditing={() => value.trim() && void add()}
            placeholder={kind === "address" ? "spam@example.com" : kind === "domain" ? "example.com" : "@(promo|deals)\\.example\\.com$"}
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            className={`h-9 min-w-[200px] flex-1 rounded-lg border border-border bg-background px-3 text-sm text-foreground web:outline-none ${kind === "regex" ? "font-mono" : "font-sans"}`}
          />
          <Button size="sm" className="rounded-lg" disabled={busy || !value.trim()} onPress={() => void add()}>
            <ButtonText>Block</ButtonText>
          </Button>
        </View>
      </View>
    </Card>
  );
}

// ------------------------------------------------------------ appearance

function AccentPicker() {
  const { accent, setAccent } = useThemeMode();
  const { dark } = useColors();
  return (
    <View className="gap-2">
      <View>
        <Text size="sm" className="font-medium">
          Accent color
        </Text>
        <Text size="xs" className="text-muted-foreground">
          The background of unread messages, and the app's highlights.
        </Text>
      </View>
      <View className="flex-row flex-wrap gap-2">
        {ACCENTS.map((a) => {
          const color = dark ? a.dark : a.light;
          const on = a.id === accent.id;
          return (
            <Pressable
              key={a.id}
              onPress={() => setAccent(a.id)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={a.label}
              style={{ backgroundColor: color }}
              className={`h-8 w-8 items-center justify-center rounded-full ${on ? "border-2 border-foreground" : ""}`}
            >
              {on ? <Check size={16} color="#ffffff" strokeWidth={3} /> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/**
 * Background of one area: presets for the theme in use, a custom #rrggbb, or
 * the default. Light and dark mode keep their own choice.
 */
function SurfacePicker({ area, title, hint }: { area: SurfaceArea; title: string; hint: string }) {
  const { surfaces, setSurface } = useThemeMode();
  const colors = useColors();
  const theme = colors.dark ? "dark" : "light";
  const chosen = surfaces[theme][area];
  const current = area === "panel" ? colors.background : colors.surface;
  const [custom, setCustom] = useState(chosen ?? "");
  useEffect(() => setCustom(chosen ?? ""), [chosen]);
  const valid = /^#?[0-9a-f]{6}$/i.test(custom.trim());
  const applyCustom = () => valid && setSurface(area, `#${custom.trim().replace(/^#/, "")}`);

  return (
    <View className="gap-2">
      <View>
        <Text size="sm" className="font-medium">
          {title}
        </Text>
        <Text size="xs" className="text-muted-foreground">
          {hint} For {theme} mode; {theme === "dark" ? "light" : "dark"} mode keeps its own.
        </Text>
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        {SURFACE_PRESETS[theme].map((p) => {
          const on = current.toLowerCase() === p.color;
          return (
            <Pressable
              key={p.color}
              onPress={() => setSurface(area, p.color)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={p.label}
              style={{ backgroundColor: p.color }}
              className={`h-8 w-8 items-center justify-center rounded-full border ${on ? "border-2 border-foreground" : "border-border"}`}
            >
              {on ? <Check size={14} color={colors.foreground} strokeWidth={3} /> : null}
            </Pressable>
          );
        })}
        <View className="h-8 flex-row items-center gap-1.5 rounded-full border border-border pl-1 pr-2">
          <View style={{ backgroundColor: valid ? `#${custom.trim().replace(/^#/, "")}` : current }} className="h-6 w-6 rounded-full border border-border" />
          <TextInput
            value={custom}
            onChangeText={setCustom}
            onSubmitEditing={applyCustom}
            onBlur={applyCustom}
            placeholder="#rrggbb"
            placeholderTextColor={colors.muted}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={7}
            accessibilityLabel={`${title}: custom color`}
            className="h-8 w-20 text-sm text-foreground font-sans web:outline-none"
          />
        </View>
        {chosen ? (
          <Pressable onPress={() => setSurface(area, null)} className="rounded-md px-2 py-1 data-[hover=true]:bg-accent">
            <Text size="sm" className="text-muted-foreground underline">
              Default
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

/** "30 s", "1 min", "15 min". */
function intervalLabel(seconds: number): string {
  return seconds < 60 ? `${seconds} s` : `${seconds / 60} min`;
}

// ---------------------------------------------------------------- screen

/** Appearance: how each message's account shows in the list. */
function AccountMarkerPicker() {
  const [marker, setMarker] = useAccountMarker();
  return (
    <View className="gap-2">
      <View>
        <Text size="sm" className="font-medium">
          Mail account in the list
        </Text>
        <Text size="xs" className="text-muted-foreground">
          How each email shows which account it belongs to, in the views that mix several accounts (e.g. All inboxes).
        </Text>
      </View>
      <View className="items-start">
        <Segmented<AccountMarker>
          value={marker}
          onChange={setMarker}
          options={[
            { value: "stripe", label: "Color stripe" },
            { value: "dotLabel", label: "Dot and name" },
            { value: "dot", label: "Dot only" },
          ]}
        />
      </View>
    </View>
  );
}

export default function SettingsScreen() {
  const isWide = useIsWide();
  const { accounts, groupConversations, setGroupConversations, checkInterval, setCheckInterval } = useMail();
  const { mode, setMode } = useThemeMode();

  return (
    <KeyboardAvoidingView className="flex-1 bg-background" behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Header
        safeTop={!isWide}
        title="Settings"
        left={!isWide ? <IconButton icon={ArrowLeft} label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} /> : undefined}
      />
      <ScrollView contentContainerClassName="mx-auto w-full max-w-3xl px-4 pb-16" keyboardShouldPersistTaps="handled">
        <SectionTitle>Accounts</SectionTitle>
        {accounts.length ? (
          <Card>
            {accounts.map((a, i) => (
              <AccountRow key={a.id} account={a} last={i === accounts.length - 1} />
            ))}
          </Card>
        ) : (
          <Text size="sm" className="px-1 text-muted-foreground">
            No accounts yet. Add one below.
          </Text>
        )}

        <SectionTitle>Add an account</SectionTitle>
        <AddAccount />

        <SectionTitle>Server</SectionTitle>
        <Card className="p-4">
          <ServerForm compact />
        </Card>

        <SectionTitle>Reading</SectionTitle>
        <Card className="gap-3 p-4">
          <ToggleRow
            label="Group by conversation"
            hint="One row per conversation in the message list, most recent first."
            value={groupConversations}
            onChange={setGroupConversations}
          />
          <View>
            <Text size="sm" className="font-medium">
              Check for new mail every
            </Text>
            <Text size="xs" className="text-muted-foreground">
              Refreshes the list and the unread count on the browser tab's icon. In the browser a service worker does the
              checking, also while the tab is in the background.
            </Text>
          </View>
          <View className="items-start">
            <Segmented
              value={String(checkInterval)}
              onChange={(value) => setCheckInterval(Number(value) as CheckInterval)}
              options={CHECK_INTERVALS.map((s) => ({ value: String(s), label: intervalLabel(s) }))}
            />
          </View>
        </Card>

        <SectionTitle>Screen lock</SectionTitle>
        <ScreenLockSection />

        <SectionTitle>Sending</SectionTitle>
        <SendDelaySection />

        <SectionTitle>Notifications</SectionTitle>
        <NotificationsSection />

        <DefaultMailAppSection />

        <SectionTitle>AI</SectionTitle>
        <AiSection />

        <SectionTitle>Labels</SectionTitle>
        <LabelsSection />

        <SectionTitle>Blocked senders</SectionTitle>
        <BlockedSendersSection />
        <SectionTitle>Appearance</SectionTitle>
        <Card className="gap-4 p-4">
          <View className="items-start">
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: "system", label: "System" },
                { value: "light", label: "Light" },
                { value: "dark", label: "Dark" },
              ]}
            />
          </View>
          <AccentPicker />
          <SurfacePicker area="panel" title="Main panel" hint="Behind the mail list, messages and the other screens." />
          <SurfacePicker area="drawer" title="Sidebar and drawers" hint="The mailboxes sidebar, the phone's mailboxes drawer and pop-ups." />
          <AccountMarkerPicker />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
