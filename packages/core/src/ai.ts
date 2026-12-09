// AI help for the apps: improve, translate and correct what you write. OpenAI
// and DeepSeek both speak the OpenAI chat API; the keys are saved encrypted with
// the accounts and never sent back to the apps.
import type { ConfigStore, StoredAi } from "./config.js";
import { MailError } from "./mail.js";
import type {
  AiProvider,
  AiSettings,
  AiSettingsUpdate,
  AiTextError,
  AiTextRequest,
  AiTextResult,
} from "./types.js";

const PROVIDERS: Record<AiProvider, { name: string; baseUrl: string; defaultModel: string }> = {
  openai: { name: "OpenAI", baseUrl: "https://api.openai.com/v1", defaultModel: "gpt-4o-mini" },
  deepseek: { name: "DeepSeek", baseUrl: "https://api.deepseek.com", defaultModel: "deepseek-chat" },
};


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
};

function mask(key: string | undefined): string | null {
  if (!key) return null;
  return key.length > 10 ? `${key.slice(0, 3)}…${key.slice(-4)}` : "…";
}

export class AiService {
  constructor(private store: ConfigStore) {}

  private stored(): StoredAi {
    const saved = this.store.ai();
    return {
      provider: saved?.provider ?? "openai",
      models: saved?.models ?? {},
      keys: saved?.keys ?? {},
    };
  }

  settings(): AiSettings {
    const s = this.stored();
    return {
      provider: s.provider,
      models: { openai: s.models.openai || PROVIDERS.openai.defaultModel, deepseek: s.models.deepseek || PROVIDERS.deepseek.defaultModel },
      keys: { openai: mask(s.keys.openai), deepseek: mask(s.keys.deepseek) },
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
    this.store.setAi(next);
    return this.settings();
  }

  /** The chat models a service offers to this key. */
  async models(provider: AiProvider): Promise<string[]> {
    const { name } = PROVIDERS[provider];
    const key = this.stored().keys[provider];
    if (!key) throw new MailError(400, `Add a ${name} API key first`);
    const { all, chat } = await this.listModels(provider, key);
    if (!chat.length) {
      // E.g. an OpenAI project limited to coding models.
      throw new MailError(
        400,
        `This ${name} key can't use any chat models (it only has ${all.slice(0, 5).join(", ")}${all.length > 5 ? "…" : ""}). ` +
          `Allow chat models for the key's project in ${name}'s dashboard, or use another key.`,
      );
    }
    return chat;
  }

  private async listModels(provider: AiProvider, key: string): Promise<{ all: string[]; chat: string[] }> {
    const { name, baseUrl } = PROVIDERS[provider];
    const res = await this.call(provider, `${baseUrl}/models`, { headers: { Authorization: `Bearer ${key}` } });
    const data = (await res.json()) as { data?: { id: string }[] };
    const ids = (data.data ?? []).map((m) => m.id);
    // Only models that write text (no embeddings, speech, images…).
    const chat = ids.filter((id) => !/(embed|whisper|tts|dall-e|image|audio|realtime|transcribe|moderation|search|davinci|babbage|computer-use|codex)/i.test(id));
    if (!ids.length) throw new MailError(502, `${name} sent no models for this key`);
    return { all: ids.sort(), chat: chat.sort() };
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
