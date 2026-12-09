// AI help for the apps: improve, translate and correct what you write, and find
// mail that has waited too long for your reply. OpenAI and DeepSeek both speak
// the OpenAI chat API; the keys are saved encrypted with the accounts and never
// sent back to the apps.
import type { ConfigStore, StoredAi } from "./config.js";
import { MailError, type MailService } from "./mail.js";
import type {
  AiProvider,
  AiSettings,
  AiSettingsUpdate,
  AiTextError,
  AiTextRequest,
  AiTextResult,
  FollowUpsResult,
  MessageHeader,
} from "./types.js";

const PROVIDERS: Record<AiProvider, { name: string; baseUrl: string; defaultModel: string }> = {
  openai: { name: "OpenAI", baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4o-mini" },
  deepseek: { name: "DeepSeek", baseUrl: "https://api.deepseek.com", defaultModel: "deepseek-chat" },
};

const DAY = 24 * 60 * 60_000;
/** Mail older than this isn't brought up any more. */
const FOLLOW_UP_MAX_AGE = 21 * DAY;
/** Follow-ups are looked for again after this long (each check costs an AI request). */
const FOLLOW_UP_CACHE_MS = 2 * 60 * 60_000;
/** Messages looked at per check at most. */
const FOLLOW_UP_CANDIDATES = 15;
/** Senders that never wait for an answer. */
const AUTOMATED = /(^|[._+-])(no-?reply|do-?not-?reply|notifications?|notify|newsletters?|mailer-daemon|postmaster|bounces?|alerts?|marketing|updates|digest)([._+-]|@)/i;

const PROMPTS = {
  improve:
    "You improve emails. Keep the author's language, meaning, facts, names, numbers and links, and roughly the same length and tone. " +
    "Fix grammar, make it clear, natural and well organised. Don't add a subject, and don't add a greeting or sign-off that isn't there. " +
    'Answer with JSON only: {"text": "<the improved email, plain text with line breaks>", "notes": "<one short sentence, in the email\'s language, on what you changed>"}',
  translate: (language: string) =>
    `You translate emails into ${language}. Keep the meaning, tone, line breaks, names, numbers and links. ` +
    'Answer with JSON only: {"text": "<the translated email, plain text with line breaks>"}',
  fix:
    "You proofread emails. Find spelling, grammar, punctuation and accent mistakes only; don't change the style or wording otherwise, and keep the language. " +
    'Answer with JSON only: {"text": "<the email with every mistake corrected>", "errors": [{"original": "<the wrong word or short phrase, copied exactly as written>", ' +
    '"correction": "<what replaces it>", "reason": "<a short explanation in the email\'s language>"}]}. Use an empty errors list when there are none.',
  followUps:
    "You help someone keep up with their email. For each message, decide whether its sender is waiting for a personal reply from them " +
    "(a question, a request, something to confirm or decide). Newsletters, notifications, receipts, automatic messages and plain information don't need one. " +
    'Answer with JSON only: {"items": [{"index": <the message\'s index>, "needsReply": true or false, "reason": "<a few words, in the message\'s language, on what is expected>"}]}',
};

function mask(key: string | undefined): string | null {
  if (!key) return null;
  return key.length > 10 ? `${key.slice(0, 3)}…${key.slice(-4)}` : "…";
}

function messageKey(m: Pick<MessageHeader, "accountId" | "folder" | "uid">): string {
  return `${m.accountId}:${m.folder}:${m.uid}`;
}

export class AiService {
  private followUpCache?: { at: number; key: string; result: FollowUpsResult };
  /** What the AI said about a message, so it isn't asked twice. */
  private decisions = new Map<string, { needsReply: boolean; reason: string }>();

  constructor(
    private store: ConfigStore,
    private mail: MailService,
  ) {}

  private stored(): StoredAi {
    const saved = this.store.ai();
    return {
      provider: saved?.provider ?? "openai",
      models: saved?.models ?? {},
      keys: saved?.keys ?? {},
      followUps: { enabled: saved?.followUps?.enabled ?? true, afterDays: saved?.followUps?.afterDays ?? 2 },
    };
  }

  settings(): AiSettings {
    const s = this.stored();
    return {
      provider: s.provider,
      models: { openai: s.models.openai || PROVIDERS.openai.defaultModel, deepseek: s.models.deepseek || PROVIDERS.deepseek.defaultModel },
      keys: { openai: mask(s.keys.openai), deepseek: mask(s.keys.deepseek) },
      followUps: s.followUps,
      ready: Boolean(s.keys[s.provider]),
    };
  }

  /** Saves changes; a new key is checked with its service first. */
  async update(update: AiSettingsUpdate): Promise<AiSettings> {
    const next = this.stored();
    for (const [provider, key] of Object.entries(update.keys ?? {}) as [AiProvider, string | null][]) {
      if (key) {
        await this.listModels(provider, key); // throws when the service refuses the key
        next.keys[provider] = key;
      } else {
        delete next.keys[provider];
      }
    }
    if (update.provider) next.provider = update.provider;
    for (const [provider, model] of Object.entries(update.models ?? {}) as [AiProvider, string][]) next.models[provider] = model.trim();
    next.followUps = { ...next.followUps, ...update.followUps };
    this.store.setAi(next);
    this.followUpCache = undefined;
    return this.settings();
  }

  /** The chat models a service offers to this key. */
  async models(provider: AiProvider): Promise<string[]> {
    const key = this.stored().keys[provider];
    if (!key) throw new MailError(400, `Add a ${PROVIDERS[provider].name} API key first`);
    return this.listModels(provider, key);
  }

  private async listModels(provider: AiProvider, key: string): Promise<string[]> {
    const { name, baseUrl } = PROVIDERS[provider];
    const res = await this.call(provider, `${baseUrl}/models`, { headers: { Authorization: `Bearer ${key}` } });
    const data = (await res.json()) as { data?: { id: string }[] };
    const ids = (data.data ?? []).map((m) => m.id);
    // Only models that write text (no embeddings, speech, images…).
    const chat = ids.filter((id) => !/(embed|whisper|tts|dall-e|image|audio|realtime|transcribe|moderation|search|davinci|babbage|computer-use|codex)/i.test(id));
    if (!ids.length) throw new MailError(502, `${name} sent no models for this key`);
    return chat.sort();
  }

  /** Improve, translate or correct a text. */
  async text(request: AiTextRequest): Promise<AiTextResult> {
    const text = request.text.trim();
    if (!text) throw new MailError(400, "Write something first");
    const system =
      request.action === "improve" ? PROMPTS.improve : request.action === "translate" ? PROMPTS.translate(request.language?.trim() || "English") : PROMPTS.fix;
    const answer = (await this.chat(system, text)) as { text?: unknown; errors?: unknown; notes?: unknown };
    if (typeof answer.text !== "string" || !answer.text.trim()) throw new MailError(502, "The AI sent back no text; try again");
    const result: AiTextResult = { text: answer.text.replace(/\r\n/g, "\n").trim() };
    if (typeof answer.notes === "string" && answer.notes.trim()) result.notes = answer.notes.trim();
    if (request.action === "fix") {
      result.errors = (Array.isArray(answer.errors) ? answer.errors : [])
        .filter((e): e is AiTextError => Boolean(e) && typeof e.original === "string" && typeof e.correction === "string")
        .filter((e) => e.original && e.original !== e.correction && text.includes(e.original))
        .map((e) => ({ original: e.original, correction: e.correction, reason: typeof e.reason === "string" ? e.reason : "" }));
    }
    return result;
  }

  /** Inbox mail that has waited at least the chosen number of days for your reply. */
  async followUps(fresh = false): Promise<FollowUpsResult> {
    const s = this.stored();
    const empty = { items: [], checkedAt: new Date().toISOString() };
    if (!s.followUps.enabled || !s.keys[s.provider]) return empty;
    const cacheKey = `${s.provider}:${s.models[s.provider] ?? ""}:${s.followUps.afterDays}`;
    if (!fresh && this.followUpCache && this.followUpCache.key === cacheKey && Date.now() - this.followUpCache.at < FOLLOW_UP_CACHE_MS) {
      return this.followUpCache.result;
    }

    const accounts = this.mail.listAccounts();
    const own = new Set(accounts.flatMap((a) => [a.address, a.login]).map((x) => x.trim().toLowerCase()));
    const isOwn = (address: string) => own.has(address.trim().toLowerCase());
    const now = Date.now();
    const minAge = s.followUps.afterDays * DAY;
    const page = await this.mail.listAllInboxes(200);
    const candidates = page.messages
      .filter((m) => {
        const age = now - Date.parse(m.date);
        return !m.answered && !isOwn(m.from.address) && !AUTOMATED.test(m.from.address) && age >= minAge && age <= FOLLOW_UP_MAX_AGE;
      })
      .slice(0, FOLLOW_UP_CANDIDATES);

    // Answered from another app (no Answered flag): a later message from you in the conversation.
    const waiting: MessageHeader[] = [];
    for (const m of candidates) {
      try {
        const thread = await this.mail.getThread(m.accountId, m.folder, m.uid);
        if (thread.some((h) => isOwn(h.from.address) && Date.parse(h.date) > Date.parse(m.date))) continue;
      } catch {
        // Without the conversation, the message still counts.
      }
      waiting.push(m);
    }

    const unknown = waiting.filter((m) => !this.decisions.has(messageKey(m)));
    if (unknown.length) {
      const previews = await Promise.all(
        unknown.map((m) => this.mail.getMessage(m.accountId, m.folder, m.uid).then((full) => full.text.trim().slice(0, 700), () => "")),
      );
      const list = unknown.map((m, index) => ({ index, from: `${m.from.name} <${m.from.address}>`, subject: m.subject, received: m.date, text: previews[index] }));
      const answer = (await this.chat(PROMPTS.followUps, JSON.stringify(list))) as { items?: { index?: unknown; needsReply?: unknown; reason?: unknown }[] };
      for (const item of answer.items ?? []) {
        const m = typeof item.index === "number" ? unknown[item.index] : undefined;
        if (m) this.decisions.set(messageKey(m), { needsReply: item.needsReply === true, reason: typeof item.reason === "string" ? item.reason : "" });
      }
    }

    const result: FollowUpsResult = {
      items: waiting
        .filter((m) => this.decisions.get(messageKey(m))?.needsReply)
        .map((m) => ({ accountId: m.accountId, folder: m.folder, uid: m.uid, subject: m.subject, from: m.from, date: m.date, reason: this.decisions.get(messageKey(m))!.reason })),
      checkedAt: new Date().toISOString(),
    };
    this.followUpCache = { at: Date.now(), key: cacheKey, result };
    return result;
  }

  /** One chat request that answers in JSON. */
  private async chat(system: string, user: string): Promise<unknown> {
    const s = this.stored();
    const provider = s.provider;
    const key = s.keys[provider];
    const { name, baseUrl, defaultModel } = PROVIDERS[provider];
    if (!key) throw new MailError(400, `Add a ${name} API key in Settings → AI first`);
    const res = await this.call(provider, `${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: s.models[provider] || defaultModel,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user.slice(0, 30_000) },
        ],
        response_format: { type: "json_object" },
      }),
    });
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content ?? "";
    try {
      return JSON.parse(content.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
    } catch {
      throw new MailError(502, `${name} sent an answer that couldn't be read; try again`);
    }
  }

  /** A request to a service; its own error message when it refuses. */
  private async call(provider: AiProvider, url: string, init: RequestInit): Promise<Response> {
    const { name } = PROVIDERS[provider];
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(90_000) });
    } catch (err) {
      const timedOut = (err as Error).name === "TimeoutError";
      throw new MailError(502, timedOut ? `${name} didn't answer in time` : `Can't reach ${name}`);
    }
    if (res.ok) return res;
    const data = (await res.json().catch(() => null)) as { error?: { message?: string } | string } | null;
    const message = typeof data?.error === "string" ? data.error : data?.error?.message;
    if (res.status === 401) throw new MailError(400, `${name} refused the API key${message ? `: ${message}` : ""}`);
    throw new MailError(502, `${name}: ${message ?? `HTTP ${res.status}`}`);
  }
}
