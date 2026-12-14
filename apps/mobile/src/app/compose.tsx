import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { CalendarClock, Minus, Paperclip, Send, Sparkles, SpellCheck, Trash2, TriangleAlert, X } from "lucide-react-native";
import {
  draftToHtml,
  formatAddress,
  forwardDraft,
  hasQuote,
  messageKey,
  replyDraft,
  stripQuote,
  type Address,
  type OutgoingMail,
  type AiAction,
} from "@mail-app/api-client";
import { Button, ButtonText } from "@/components/ui/button";
import { Pressable } from "@/components/ui/pressable";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { ColorDot, Header, IconButton, Loading, Segmented, useConfirm, useNotify, type NotifyOptions } from "@/src/components/kit";
import { AiReviewBar, AiSetupNotice, AiTranslateBar, aiReviewLabel, runAi, useAiActions, type AiReview } from "@/src/components/AiAssist";
import { AiTranslateButton } from "@/src/components/AiTranslateButton";
import { RecipientInput } from "@/src/components/RecipientInput";
import { RichEditor } from "@/src/components/RichEditor";
import { SignaturePreview } from "@/src/components/SignaturePreview";
import { pickFiles, type PickedFile } from "@/src/components/pickFiles";
import { SchedulePicker } from "@/src/components/SchedulePicker";
import { useApi, useConnection } from "@/src/lib/connection";
import { formatSize, formatWhen } from "@/src/lib/format";
import { useDrafts, type ComposeParams, type MinimizedDraft } from "@/src/lib/drafts";
import { refreshScheduled } from "@/src/lib/scheduledCount";
import { useSendDelay } from "@/src/lib/sendDelay";
import { useAutoDrafts, useFixBeforeSend, useSignaturePosition, useTrackOpens } from "@/src/lib/composePrefs";
import { AI_MARK, ownText, unmark, type Body } from "@/src/lib/aiEdits";
import { useAi } from "@/src/lib/ai";
import { useMail } from "@/src/lib/mail";
import { useColors } from "@/src/lib/theme";

type Mode = "new" | "reply" | "replyAll" | "forward" | "edit" | "draft";

const TITLES: Record<Mode, string> = {
  new: "New message",
  reply: "Reply",
  replyAll: "Reply all",
  forward: "Forward",
  edit: "Edit scheduled message",
  draft: "Draft",
};

type ServerDraft = { accountId: string; folder: string; uid: number };

/** What Send or Schedule was about to do. */
type SendIntent = { kind: "now" } | { kind: "schedule"; date: Date };

/** `layer`: fields with address suggestions draw above the ones after them (web stacks every view on its own). */
function Field({ label, children, layer }: { label: string; children: React.ReactNode; layer?: number }) {
  return (
    <View className="min-h-12 flex-row items-center gap-3 border-b border-border/70 px-1" style={layer ? { zIndex: layer } : undefined}>
      <Text size="sm" className="w-14 text-muted-foreground">
        {label}
      </Text>
      <View className="flex-1 flex-row items-center">{children}</View>
    </View>
  );
}

function close() {
  if (router.canGoBack()) router.back();
  else router.replace("/");
}

export default function ComposeScreen() {
  const params = useLocalSearchParams<{
    mode?: Mode;
    accountId?: string;
    folder?: string;
    uid?: string;
    scheduledId?: string;
    /** A draft minimized to a bar, being reopened. */
    draft?: string;
    /** New message to this address (from Contacts or an email link). */
    to?: string;
    /** New message from an email link (mailto:): what the link gives. */
    cc?: string;
    bcc?: string;
    subject?: string;
    body?: string;
  }>();
  const drafts = useDrafts();
  const [sendDelay] = useSendDelay();
  const [autoDrafts] = useAutoDrafts();
  const [fixBeforeSend] = useFixBeforeSend();
  const [trackByDefault] = useTrackOpens();
  /** This message gets the open-tracking pixel (default from Settings). */
  const [track, setTrack] = useState<boolean | null>(null);
  const tracking = track ?? trackByDefault;
  /** Ask the recipient's mail app for a read receipt. */
  const [readReceipt, setReadReceipt] = useState(false);
  const { connection } = useConnection();
  // Recipients must reach the pixel: a server on this computer can't be.
  const serverIsLocal = /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/i.test(connection?.url ?? "");
  const [signaturePosition, setSignaturePosition] = useSignaturePosition();
  const mode: Mode = params.mode ?? "new";
  const api = useApi();
  const notify = useNotify();
  const confirm = useConfirm();
  const colors = useColors();
  const { accounts, mailbox, updateMessage } = useMail();

  const [from, setFrom] = useState(params.accountId ?? mailbox.accountId ?? accounts[0]?.id ?? "");
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [bcc, setBcc] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  /** The formatted body from the web/desktop editor; null on phones (plain text only). */
  const [html, setHtml] = useState<string | null>(null);
  /** What the editor starts from; a new `version` reloads it. */
  const [seed, setSeed] = useState({ html: "", text: "", version: 0 });
  const [threading, setThreading] = useState<Pick<OutgoingMail, "inReplyTo" | "references">>({});
  const [attachments, setAttachments] = useState<PickedFile[]>([]);
  const [sendAt, setSendAt] = useState<Date | undefined>();
  const [loading, setLoading] = useState(mode !== "new");
  const [busy, setBusy] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  /** Add the From account's signature (applied by the server when the mail goes out). */
  const [withSignature, setWithSignature] = useState(true);
  const signature = accounts.find((a) => a.id === from)?.signature.trim() ?? "";
  /** Your own addresses: every account's address and sign-in name (the address can be an alias). */
  const ownAddresses = new Set(accounts.flatMap((a) => [a.address, a.login]).filter((x) => x?.includes("@")).map((x) => x.toLowerCase()));
  const isOwn = (address: string) => ownAddresses.has(address.toLowerCase());
  /** The reply is addressed to you (in To). */
  const toSelf = (mode === "reply" || mode === "replyAll") && (to.match(/[^\s<>,;"]+@[^\s<>,;"]+/g) ?? []).some(isOwn);
  /** The account the message being replied to is in, when the reply goes out from another one. */
  const replyAccount = mode === "reply" || mode === "replyAll" ? accounts.find((a) => a.id === params.accountId) : undefined;
  const otherAccount = Boolean(replyAccount && from && from !== replyAccount.id);
  const fromAddress = accounts.find((a) => a.id === from)?.address ?? "";
  /** Replying to your own message: who it went to, to address the reply to them instead. */
  const [ownReply, setOwnReply] = useState<{ to: string; cc: string } | null>(null);

  // Drafts: what you write is saved to the account's Drafts folder a few seconds after you stop.
  /** The copy in the Drafts folder (replaced on each save, removed when sent or discarded). */
  const serverDraft = useRef<ServerDraft | null>(null);
  /** You changed something (a prefilled reply isn't saved until you do). */
  const edited = useRef(false);
  /** The editor reports its content once when it loads; that isn't an edit. */
  const editorLoaded = useRef(false);
  /** Sent or discarded: no more saves. */
  const finished = useRef(false);
  const lastSaved = useRef("");
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  /** Why the last save failed (shown in the header until a save works). */
  const [draftError, setDraftError] = useState<string | null>(null);
  const markEdited = <T,>(set: (value: T) => void) => (value: T) => {
    edited.current = true;
    set(value);
  };

  useEffect(() => {
    if (!from && accounts[0]) setFrom(accounts[0].id);
  }, [accounts, from]);

  // Prefill for replies, forwards and scheduled edits; or everything, for a reopened minimized draft.
  useEffect(() => {
    const draft = params.draft ? drafts.get(params.draft) : undefined;
    if (draft) {
      setFrom(draft.from);
      setTo(draft.to);
      setCc(draft.cc);
      setBcc(draft.bcc);
      setShowCc(draft.showCc);
      setSubject(draft.subject);
      setText(draft.text);
      setHtml(draft.html);
      editorLoaded.current = false;
      setSeed((s) => ({ html: draft.html ?? draftToHtml(draft.text), text: draft.text, version: s.version + 1 }));
      setThreading(draft.threading);
      setAttachments(draft.attachments);
      setSendAt(draft.sendAt);
      setWithSignature(draft.withSignature);
      serverDraft.current = draft.serverDraft ?? null;
      edited.current = true;
      setLoading(false);
      drafts.remove(draft.id);
      return;
    }
    let cancelled = false;
    const fill = (mail: Partial<OutgoingMail>) => {
      setTo(mail.to ?? "");
      setCc(mail.cc ?? "");
      setBcc(mail.bcc ?? "");
      setShowCc(Boolean(mail.cc || mail.bcc));
      setSubject(mail.subject ?? "");
      setText(mail.text ?? "");
      editorLoaded.current = false; // the reloaded editor's first report isn't an edit
      setSeed((s) => ({ html: mail.html ?? draftToHtml(mail.text ?? ""), text: mail.text ?? "", version: s.version + 1 }));
      setThreading({ inReplyTo: mail.inReplyTo, references: mail.references });
      if (mail.signature !== undefined) setWithSignature(mail.signature);
    };
    (async () => {
      try {
        if (mode === "edit" && params.scheduledId) {
          const item = await api.scheduledItem(params.scheduledId);
          if (cancelled) return;
          fill({ ...item, signature: item.signature ?? false });
          setFrom(item.accountId);
          setSendAt(new Date(item.sendAt));
          setAttachments((item.attachments ?? []).map((a) => ({ ...a, size: Math.floor((a.content.length * 3) / 4) })));
        } else if (mode === "draft" && params.accountId && params.folder && params.uid) {
          const message = await api.message(params.accountId, params.folder, Number(params.uid));
          if (cancelled) return;
          fill({
            to: message.to.map(formatAddress).join(", "),
            cc: message.cc.map(formatAddress).join(", "),
            subject: message.subject === "(no subject)" ? "" : message.subject,
            text: message.text,
            html: message.html ?? undefined,
            inReplyTo: message.references.at(-1),
            references: message.references,
          });
          setFrom(params.accountId);
          setAttachments([]);
          serverDraft.current = { accountId: params.accountId, folder: params.folder, uid: Number(params.uid) };
        } else if (mode !== "new" && params.accountId && params.folder && params.uid) {
          const message = await api.message(params.accountId, params.folder, Number(params.uid));
          if (cancelled) return;
          const own = accounts.find((a) => a.id === params.accountId)?.address ?? "";
          fill(mode === "forward" ? forwardDraft(message) : replyDraft(message, own, mode === "replyAll"));
          if (mode !== "forward" && isOwn(message.from.address)) {
            const others = (list: Address[]) => list.filter((a) => !isOwn(a.address)).map(formatAddress).join(", ");
            setOwnReply({ to: others(message.to), cc: mode === "replyAll" ? others(message.cc) : "" });
          }
        }
      } catch (e) {
        notify("Couldn't load the message", (e as Error).message, "error");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, mode, params.scheduledId, params.accountId, params.folder, params.uid, params.draft]);

  // New message from Contacts (an address) or an email link (anything a mailto: gives).
  useEffect(() => {
    if (mode !== "new" || params.draft) return;
    if (params.to) setTo(params.to);
    if (params.cc || params.bcc) {
      setCc(params.cc ?? "");
      setBcc(params.bcc ?? "");
      setShowCc(true);
    }
    if (params.subject) setSubject(params.subject);
    if (params.body) {
      const body = params.body;
      setText(body);
      editorLoaded.current = false; // the reloaded editor's first report isn't an edit
      setSeed((s) => ({ html: draftToHtml(body), text: body, version: s.version + 1 }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.to, params.cc, params.bcc, params.subject, params.body]);

  /** Keeps the draft in a bar at the bottom of the screen and goes back to the mail. */
  /** Everything on the screen, to minimize it or bring it back after Undo. */
  const snapshot = (): Omit<MinimizedDraft, "id"> => ({
    params: { mode, accountId: params.accountId, folder: params.folder, uid: params.uid, scheduledId: params.scheduledId },
    from,
    to,
    cc,
    bcc,
    showCc,
    subject,
    text,
    html: unmark(html),
    threading,
    attachments,
    sendAt,
    withSignature,
    serverDraft: serverDraft.current,
  });

  const minimize = () => {
    void saveDraft();
    drafts.minimize({ ...snapshot(), id: params.draft });
    close();
  };

  /** The message to send or save; `body` when it was just changed (state catches up on the next render). */
  const mail = (body: Body = { html, text }): OutgoingMail => ({
    to: to.trim(),
    cc: cc.trim() || undefined,
    bcc: bcc.trim() || undefined,
    subject: subject.trim(),
    text: body.text,
    html: unmark(body.html) ?? undefined,
    signature: withSignature && Boolean(signature),
    signaturePosition,
    track: tracking,
    readReceipt: readReceipt || undefined,
    ...threading,
    attachments: attachments.length ? attachments.map(({ filename, contentType, content }) => ({ filename, contentType, content })) : undefined,
  });

  // ------------------------------------------------------------ drafts

  const contentKey = () =>
    JSON.stringify([from, to, cc, bcc, subject, text, html, attachments.map((a) => `${a.filename}:${a.size}`)]);
  // Saves and the page-close handler read the latest values from here.
  const current = useRef({ from, mail: mail(), key: contentKey() });
  current.current = { from, mail: mail(), key: contentKey() };

  /** Saves to the Drafts folder (one save at a time; nothing when unchanged). Resolves false when it failed. */
  const saveDraft = useCallback((options: { keepalive?: boolean } = {}): Promise<boolean> => {
    const run = async (): Promise<boolean> => {
      const { from: account, mail: outgoing, key } = current.current;
      if (finished.current || !edited.current || !account || key === lastSaved.current) return true;
      try {
        const previous = serverDraft.current;
        if (previous && previous.accountId !== account) {
          // Now from another account: its copy goes from the old account's Drafts.
          await api.discardDraft(previous.accountId, previous.folder, previous.uid).catch(() => undefined);
          serverDraft.current = null;
        }
        const saved = await api.saveDraft(account, outgoing, serverDraft.current ?? undefined, options);
        serverDraft.current = saved.uid ? { accountId: account, folder: saved.folder, uid: saved.uid } : null;
        lastSaved.current = key;
        setSavedAt(new Date());
        setDraftError(null);
        return true;
      } catch (e) {
        const message = (e as Error).message;
        // An out-of-date server doesn't know the drafts endpoint.
        setDraftError(message === "Not found" ? "the server is out of date, restart it" : message);
        return false;
      }
    };
    saving.current = saving.current.then(run, run);
    return saving.current;
  }, [api]);

  /** After sending or discarding: no more saves, and the Drafts copy goes. */
  const dropDraft = useCallback(async () => {
    finished.current = true;
    await saving.current;
    const copy = serverDraft.current;
    serverDraft.current = null;
    if (copy) await api.discardDraft(copy.accountId, copy.folder, copy.uid).catch(() => undefined);
  }, [api]);

  // Save a few seconds after you stop typing (scheduled-mail edits live in Scheduled, not Drafts).
  useEffect(() => {
    if (!autoDrafts || loading || mode === "edit" || !edited.current) return;
    const timer = setTimeout(() => void saveDraft(), 3000);
    return () => clearTimeout(timer);
  }, [autoDrafts, loading, mode, saveDraft, from, to, cc, bcc, subject, text, html, attachments]);

  // The window or app closing: save what's there right away.
  useEffect(() => {
    if (!autoDrafts || mode === "edit") return;
    const now = () => void saveDraft({ keepalive: true });
    const sub = AppState.addEventListener("change", (state) => state !== "active" && now());
    if (Platform.OS === "web") {
      window.addEventListener("beforeunload", now);
      window.addEventListener("pagehide", now);
    }
    return () => {
      sub.remove();
      if (Platform.OS === "web") {
        window.removeEventListener("beforeunload", now);
        window.removeEventListener("pagehide", now);
      }
    };
  }, [autoDrafts, mode, saveDraft]);

  // AI: improve, translate or correct the text (shown when the server offers it).
  const ai = useAi();
  /** The bar under the toolbar: the Translate button's languages, or how to set AI up. */
  const [aiPanel, setAiPanel] = useState<"translate" | "setup" | null>(null);
  /** An AI change in the email (highlighted), to keep or undo. */
  const [review, setReview] = useState<AiReview | null>(null);
  /** What Send was doing when its check for mistakes stopped it. */
  const pendingSend = useRef<SendIntent | null>(null);
  /** Send's check for mistakes is running. */
  const [checking, setChecking] = useState(false);
  const replaceBody = (next: Body) => {
    edited.current = true;
    setText(next.text);
    setHtml(next.html);
    setSeed((s) => ({ html: next.html ?? draftToHtml(next.text), text: next.text, version: s.version + 1 }));
  };
  const showAiChange = (next: Body, change: AiReview) => {
    replaceBody(next);
    setReview(change);
  };
  const aiActions = useAiActions({ html, text }, showAiChange);
  const aiPress = (action: AiAction) => {
    if (!ai.ready) return setAiPanel("setup");
    if (action === "translate") return setAiPanel((p) => (p === "translate" ? null : "translate"));
    setAiPanel(null);
    void aiActions.run(action);
  };
  const aiOff = loading || Boolean(review) || aiActions.busy !== null;
  const closeAiPanel = useCallback(() => setAiPanel(null), []);
  const translate = (language: string) => void aiActions.run("translate", language).then(closeAiPanel);
  /** Web/desktop: the change is decided inside the text, except Send's check (send with or without the fixes). */
  const reviewInText = Platform.OS === "web" && review && !review.sending ? review : null;
  // Improve, Translate, Fix errors: in the formatting toolbar on web/desktop, in the header on phones (no toolbar there).
  const aiButtons = (
    <>
      <IconButton icon={Sparkles} size={16} label={aiActions.busy === "improve" ? "Improving…" : "Improve the text (AI)"} active={aiActions.busy === "improve"} onPress={() => aiPress("improve")} disabled={aiOff} />
      <AiTranslateButton
        open={aiPanel === "translate"}
        busy={aiActions.busy === "translate"}
        disabled={aiOff}
        onToggle={() => aiPress("translate")}
        onClose={closeAiPanel}
        onTranslate={translate}
      />
      <IconButton icon={SpellCheck} size={16} label={aiActions.busy === "fix" ? "Checking…" : "Fix errors (AI)"} active={aiActions.busy === "fix"} onPress={() => aiPress("fix")} disabled={aiOff} />
    </>
  );
  /** Keeps the AI change: the highlights go, the words stay. */
  const keepAiChange = (): Body => {
    const kept = { html: unmark(html), text };
    replaceBody(kept);
    setReview(null);
    return kept;
  };
  const undoAiChange = (): Body | null => {
    if (!review) return null;
    replaceBody(review.before);
    setReview(null);
    pendingSend.current = null;
    return review.before;
  };
  /** After Send's check: send with the fixes or as written. */
  const finishSend = (withFixes: boolean) => {
    const intent = pendingSend.current;
    pendingSend.current = null;
    const body = withFixes ? keepAiChange() : undoAiChange();
    if (!intent || !body) return;
    if (intent.kind === "now") void sendNow(body, true);
    else schedule(intent.date, body, true);
  };

  const removeQuote = () => {
    const stripped = stripQuote(html, text);
    edited.current = true;
    setText(stripped.text);
    setHtml(stripped.html);
    setSeed((s) => ({ html: stripped.html ?? draftToHtml(stripped.text), text: stripped.text, version: s.version + 1 }));
  };

  const validate = (): boolean => {
    if (!from) {
      notify("Add an account first", "Accounts are added in Settings.", "error");
      return false;
    }
    if (!to.trim()) {
      notify("Add a recipient", undefined, "error");
      return false;
    }
    return true;
  };

  const markAnswered = () => {
    if ((mode === "reply" || mode === "replyAll") && params.accountId && params.folder && params.uid) {
      const ref = { accountId: params.accountId, folder: params.folder, uid: Number(params.uid) };
      updateMessage(messageKey(ref), { answered: true });
      void api.setFlags(ref.accountId, ref.folder, ref.uid, { answered: true }).catch(() => {});
    }
  };

  type Done = string | { title: string; description?: string; options?: NotifyOptions };

  async function act(action: () => Promise<Done>, intent: SendIntent, body: Body = { html, text }, checked = false) {
    if (!validate()) return;
    // Already asked before Send's check for mistakes stopped it.
    const warnings = checked ? [] : [
      toSelf ? "Your own address is in To, so you'd be replying to yourself." : "",
      otherAccount ? `It goes out from ${fromAddress}, but the message you're replying to is in ${replyAccount!.address}.` : "",
    ].filter(Boolean);
    if (
      warnings.length &&
      !(await confirm({
        title: toSelf && !otherAccount ? "This reply goes to you" : "Check this reply",
        message: `${warnings.join(" ")} Send it anyway?`,
        confirmLabel: "Send anyway",
      }))
    ) {
      return;
    }
    // Settings › AI: check for mistakes first; the fixes show in the email to send with or without.
    if (!checked && fixBeforeSend && ai.ready && ownText(body).trim()) {
      setBusy(true);
      setChecking(true);
      try {
        const found = await runAi(api, "fix", { html: unmark(body.html), text: body.text });
        if (found) {
          pendingSend.current = intent;
          showAiChange(found.body, { ...found.review, sending: true });
          setBusy(false);
          setChecking(false);
          return;
        }
      } catch (e) {
        setBusy(false);
        setChecking(false);
        if (!(await confirm({ title: "Couldn't check for mistakes", message: `${(e as Error).message}. Send it anyway?`, confirmLabel: "Send anyway" }))) return;
      }
    }
    setChecking(false);
    setBusy(true);
    try {
      const done = await action();
      void refreshScheduled(); // the count on "Scheduled" in the sidebar
      void dropDraft();
      if (typeof done === "string") notify(done);
      else notify(done.title, done.description, "info", done.options);
      close();
    } catch (e) {
      notify("Not sent", (e as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  /** Undo for a delayed send: cancel it and reopen what was written (unless it already went). */
  const undoSend = async (scheduledId: string, draft: Omit<MinimizedDraft, "id">) => {
    try {
      const item = await api.scheduledItem(scheduledId);
      if (item.status !== "pending") throw new Error(item.status);
      await api.cancelScheduled(scheduledId);
      void refreshScheduled();
    } catch {
      notify("Too late to undo", "The message was already sent.", "error");
      return;
    }
    // A scheduled mail that was being edited is gone now: it comes back as a new message.
    const reopened: ComposeParams = { ...draft.params, scheduledId: undefined, mode: draft.params.mode === "edit" ? "new" : draft.params.mode };
    const id = drafts.minimize({ ...draft, params: reopened, sendAt: undefined });
    const routeParams = Object.fromEntries(Object.entries({ ...reopened, draft: id }).filter(([, v]) => v !== undefined));
    router.push({ pathname: "/compose", params: routeParams });
  };

  /** "Send now" on the send-delay notice: skip the rest of the delay. */
  const sendImmediately = async (scheduledId: string) => {
    try {
      const result = await api.sendScheduledNow(scheduledId);
      if (result.status !== "sent") throw new Error(result.error ?? "Sending failed");
      notify("Message sent");
    } catch (e) {
      // Already gone by itself in the meantime: that's what was asked.
      const item = await api.scheduledItem(scheduledId).catch(() => null);
      if (item?.status === "sent") notify("Message sent");
      else notify("Not sent", (e as Error).message, "error");
    } finally {
      void refreshScheduled();
    }
  };

  const sendNow = (body?: Body, checked = false) =>
    act(async (): Promise<Done> => {
      // Send delay: queue it on the server for a few seconds, with Undo meanwhile.
      if (sendDelay > 0) {
        const sendAt = new Date(Date.now() + sendDelay * 1000);
        let scheduledId: string;
        if (mode === "edit" && params.scheduledId) {
          await api.updateScheduled(params.scheduledId, { ...mail(body), accountId: from, sendAt });
          scheduledId = params.scheduledId;
        } else {
          scheduledId = (await api.schedule(from, mail(body), sendAt)).id;
          markAnswered();
        }
        const draft = { ...snapshot(), ...(body && { html: unmark(body.html), text: body.text }) };
        return {
          title: `Sending in ${sendDelay} seconds`,
          description: subject.trim() || undefined,
          options: {
            duration: sendDelay * 1000,
            actions: [
              { label: "Undo", onPress: () => void undoSend(scheduledId, draft) },
              { label: "Send now", onPress: () => void sendImmediately(scheduledId) },
            ],
          },
        };
      }
      if (mode === "edit" && params.scheduledId) {
        await api.updateScheduled(params.scheduledId, { ...mail(body), accountId: from });
        const result = await api.sendScheduledNow(params.scheduledId);
        if (result.status !== "sent") throw new Error(result.error ?? "Sending failed");
      } else {
        await api.send(from, mail(body));
        markAnswered();
      }
      return "Message sent";
    }, { kind: "now" }, body, checked);

  const schedule = (date: Date, body?: Body, checked = false) => {
    setPickerOpen(false);
    void act(async () => {
      if (mode === "edit" && params.scheduledId) {
        await api.updateScheduled(params.scheduledId, { ...mail(body), accountId: from, sendAt: date });
      } else {
        await api.schedule(from, mail(body), date);
        markAnswered();
      }
      return `Scheduled for ${formatWhen(date)}`;
    }, { kind: "schedule", date }, body, checked);
  };

  /** Closes, keeping what you wrote in Drafts (when saving drafts is on). */
  const closeCompose = async () => {
    const dirty = edited.current && Boolean(to || subject || text.trim() || attachments.length);
    if (dirty && autoDrafts && mode !== "edit") {
      if (await saveDraft()) {
        if (serverDraft.current || lastSaved.current) notify("Saved to Drafts");
        return close();
      }
      const why = draftError ? ` (${draftError})` : "";
      if (!(await confirm({ title: "Couldn't save the draft", message: `Close anyway? What you wrote will be lost${why}.`, confirmLabel: "Close", destructive: true }))) return;
      return close();
    }
    if (dirty && !(await confirm({ title: "Discard this message?", confirmLabel: "Discard", destructive: true }))) return;
    close();
  };

  /** Throws the message away, including its copy in Drafts. */
  const discard = async () => {
    const dirty = Boolean(to || subject || text.trim() || attachments.length);
    if (dirty && !(await confirm({ title: "Discard this message?", message: "Its copy in Drafts is deleted too.", confirmLabel: "Discard", destructive: true }))) return;
    await dropDraft();
    close();
  };

  const attach = async () => {
    try {
      const files = await pickFiles();
      const total = [...attachments, ...files].reduce((sum, f) => sum + f.size, 0);
      if (total > 20 * 1024 * 1024) {
        notify("Attachments are too large", "Keep them under 20 MB in total.", "error");
        return;
      }
      edited.current = true;
      setAttachments((a) => [...a, ...files]);
    } catch (e) {
      notify("Couldn't attach the file", (e as Error).message, "error");
    }
  };

  const inputClass = "h-11 flex-1 text-[15px] text-foreground font-sans web:outline-none";

  return (
    <KeyboardAvoidingView className="flex-1 bg-background" behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Header
        safeTop
        title={TITLES[mode]}
        subtitle={
          mode === "edit" && sendAt
            ? `Scheduled for ${formatWhen(sendAt)}`
            : draftError
              ? `Draft not saved: ${draftError}`
              : savedAt
                ? `Draft saved ${savedAt.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
                : undefined
        }
        left={
          <>
            <IconButton icon={X} label={autoDrafts && mode !== "edit" ? "Close (keeps the draft)" : "Close"} onPress={() => void closeCompose()} />
            <IconButton icon={Minus} label="Minimize" onPress={minimize} disabled={busy || loading} />
          </>
        }
        right={
          <>
            {ai.settings && Platform.OS !== "web" ? aiButtons : null}
            <IconButton icon={Trash2} label="Discard" onPress={() => void discard()} disabled={busy} />
            <IconButton icon={Paperclip} label="Attach files" onPress={() => void attach()} disabled={busy || loading} />
            <IconButton icon={CalendarClock} label={mode === "edit" ? "Reschedule" : "Schedule send"} onPress={() => setPickerOpen(true)} disabled={busy || loading} />
            {mode === "edit" ? (
              <Button
                size="sm"
                variant="outline"
                className="ml-1 rounded-lg"
                disabled={busy || loading}
                onPress={() => sendAt && schedule(sendAt > new Date() ? sendAt : new Date(Date.now() + 60_000))}
              >
                <ButtonText>Save</ButtonText>
              </Button>
            ) : null}
            <Button size="sm" className="ml-1 rounded-lg" disabled={busy || loading} onPress={() => void sendNow()}>
              <Send size={14} color={colors.background} strokeWidth={2} />
              <ButtonText>{checking ? "Checking…" : busy ? "Sending…" : mode === "edit" ? "Send now" : "Send"}</ButtonText>
            </Button>
          </>
        }
      />

      {loading ? (
        <Loading />
      ) : (
        <ScrollView className="flex-1" contentContainerClassName="mx-auto w-full max-w-3xl grow px-4 pb-8" keyboardShouldPersistTaps="handled">
          {accounts.length > 1 ? (
            <Field label="From">
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-1.5 py-2">
                {accounts.map((a) => (
                  <Pressable
                    key={a.id}
                    onPress={() => markEdited(setFrom)(a.id)}
                    className={`rounded-full border px-3 py-1 ${a.id === from ? "border-primary bg-primary" : "border-border data-[hover=true]:bg-accent"}`}
                  >
                    <View className="flex-row items-center gap-1.5">
                      <ColorDot color={a.color} />
                      <Text size="sm" className={a.id === from ? "text-primary-foreground" : "text-foreground"}>
                        {a.address}
                      </Text>
                    </View>
                  </Pressable>
                ))}
              </ScrollView>
            </Field>
          ) : null}
          {otherAccount ? (
            <View className="my-2 flex-row flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2">
              <TriangleAlert size={16} color="#d97706" />
              <Text size="sm" className="min-w-0 flex-1">
                Replying from {fromAddress}, but this message is in {replyAccount!.address}.
              </Text>
              <Button size="sm" variant="outline" className="rounded-lg" onPress={() => markEdited(setFrom)(replyAccount!.id)}>
                <ButtonText>Reply from {replyAccount!.address}</ButtonText>
              </Button>
            </View>
          ) : null}
          <Field label="To" layer={3}>
            <RecipientInput
              value={to}
              onChangeText={markEdited(setTo)}
              autoFocus={(mode === "new" && !params.to) || mode === "forward"}
              placeholder="Name or name@example.com, …"
              className={inputClass}
            />
            {!showCc ? (
              <Pressable onPress={() => setShowCc(true)} className="rounded-md px-2 py-1 data-[hover=true]:bg-accent">
                <Text size="sm" className="text-muted-foreground">
                  Cc Bcc
                </Text>
              </Pressable>
            ) : null}
          </Field>
          {toSelf ? (
            <View className="my-2 flex-row flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2">
              <TriangleAlert size={16} color="#d97706" />
              <Text size="sm" className="min-w-0 flex-1">
                {ownReply ? "This is your own message: the reply goes to you." : "This reply goes to you."}
              </Text>
              {ownReply?.to ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-lg"
                  onPress={() => {
                    edited.current = true;
                    setTo(ownReply.to);
                    setCc(ownReply.cc);
                    if (ownReply.cc) setShowCc(true);
                  }}
                >
                  <ButtonText>{ownReply.cc ? "Reply to the original To and Cc" : "Reply to the original recipients"}</ButtonText>
                </Button>
              ) : null}
            </View>
          ) : null}
          {showCc ? (
            <>
              <Field label="Cc" layer={2}>
                <RecipientInput value={cc} onChangeText={markEdited(setCc)} className={inputClass} />
              </Field>
              <Field label="Bcc" layer={1}>
                <RecipientInput value={bcc} onChangeText={markEdited(setBcc)} className={inputClass} />
              </Field>
            </>
          ) : null}
          <Field label="Subject">
            <TextInput value={subject} onChangeText={markEdited(setSubject)} placeholderTextColor={colors.muted} className={`${inputClass} font-medium`} />
          </Field>

          {attachments.length ? (
            <View className="flex-row flex-wrap gap-2 border-b border-border/70 py-3">
              {attachments.map((a, i) => (
                <View key={`${a.filename}-${i}`} className="flex-row items-center gap-2 rounded-lg border border-border py-1 pl-3 pr-1">
                  <Paperclip size={13} color={colors.muted} />
                  <Text size="sm" numberOfLines={1} className="max-w-[180px]">
                    {a.filename}
                  </Text>
                  <Text size="xs" className="text-muted-foreground">
                    {formatSize(a.size)}
                  </Text>
                  <IconButton icon={X} size={14} label={`Remove ${a.filename}`} onPress={() => markEdited(setAttachments)(attachments.filter((_, j) => j !== i))} />
                </View>
              ))}
            </View>
          ) : null}

          {aiPanel === "setup" ? <AiSetupNotice onClose={() => setAiPanel(null)} /> : null}
          {/* Web/desktop: a menu under the Translate button instead. */}
          {aiPanel === "translate" && Platform.OS !== "web" ? (
            <AiTranslateBar busy={aiActions.busy === "translate"} disabled={aiOff} onTranslate={translate} onClose={closeAiPanel} />
          ) : null}
          {review && !reviewInText ? (
            <AiReviewBar
              review={review}
              busy={busy}
              compact={Platform.OS === "web"}
              onKeep={() => void keepAiChange()}
              onUndo={() => void undoAiChange()}
              onSend={finishSend}
            />
          ) : null}

          <RichEditor
            key={seed.version}
            initialHtml={seed.html}
            initialText={seed.text}
            onChange={(nextHtml, nextText) => {
              if (editorLoaded.current || Platform.OS !== "web") edited.current = true;
              editorLoaded.current = true;
              setHtml(nextHtml);
              setText(nextText);
              // Every change kept or undone in the text: nothing left to decide.
              if (reviewInText && !nextHtml?.includes(AI_MARK)) setReview(null);
            }}
            autoFocus={mode === "reply" || mode === "replyAll"}
            placeholder="Write your message…"
            signature={withSignature && signature ? { html: signature, position: signaturePosition } : null}
            toolbarEnd={ai.settings ? aiButtons : null}
            aiChange={
              reviewInText
                ? { kind: reviewInText.action === "fix" ? "fix" : "rewrite", label: aiReviewLabel(reviewInText), hint: reviewInText.notes, onUndo: () => void undoAiChange() }
                : null
            }
          />

          {signature ? (
            <View className="gap-2 border-t border-border/70 py-3">
              <View className="flex-row items-center gap-3">
                <Text size="sm" className="flex-1 font-medium">
                  Signature
                </Text>
                <Switch size="sm" value={withSignature} onValueChange={setWithSignature} />
              </View>
              {withSignature && hasQuote(html, text) ? (
                <View className="items-start">
                  <Segmented
                    value={signaturePosition}
                    onChange={setSignaturePosition}
                    options={[
                      { value: "before-quote", label: "Above the quoted text" },
                      { value: "end", label: "At the end" },
                    ]}
                  />
                </View>
              ) : null}
              {/* Web and desktop show it inside the text, where it will go. */}
              {withSignature && Platform.OS !== "web" ? <SignaturePreview html={signature} /> : null}
            </View>
          ) : null}

          <View className="gap-1 border-t border-border/70 py-3">
            <View className="flex-row items-center gap-3">
              <Text size="sm" className="flex-1 font-medium">
                Track opens
              </Text>
              <Switch size="sm" value={tracking} onValueChange={setTrack} />
            </View>
            {tracking ? (
              <Text size="xs" className="text-muted-foreground">
                {serverIsLocal
                  ? "Your server runs on this computer, so recipients can't load the tracking image: opens are only recorded once it's online (e.g. apimail.advoxel.com)."
                  : "Adds a tiny image. Approximate: Apple Mail loads images by itself, and many apps block them."}
              </Text>
            ) : null}
          </View>

          <View className="gap-1 border-t border-border/70 py-3">
            <View className="flex-row items-center gap-3">
              <Text size="sm" className="flex-1 font-medium">
                Ask for a read receipt
              </Text>
              <Switch size="sm" value={readReceipt} onValueChange={setReadReceipt} />
            </View>
            {readReceipt ? (
              <Text size="xs" className="text-muted-foreground">
                Only some mail apps send one, and they ask the reader first (Outlook, Thunderbird); it comes back as an email. Gmail and Apple Mail never send one.
              </Text>
            ) : null}
          </View>

          {hasQuote(html, text) ? (
            <View className="items-start border-t border-border/70 py-3">
              <Button size="sm" variant="outline" className="rounded-lg" onPress={removeQuote}>
                <ButtonText>Remove quoted text</ButtonText>
              </Button>
            </View>
          ) : null}
        </ScrollView>
      )}

      <SchedulePicker
        isOpen={pickerOpen}
        initial={sendAt}
        onClose={() => setPickerOpen(false)}
        onPick={(date) => schedule(date)}
        confirmLabel={mode === "edit" ? "Reschedule" : "Schedule"}
      />
    </KeyboardAvoidingView>
  );
}
