import { useState } from "react";
import { TextInput, View } from "react-native";
import { router } from "expo-router";
import { Check, Languages, Send, Sparkles, SpellCheck, Undo2, X } from "lucide-react-native";
import type { AiAction, AiTextError } from "@mail-app/api-client";
import { Button, ButtonText } from "@/components/ui/button";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { useAi } from "@/src/lib/ai";
import { applyFixes, applyRewrite, ownText, type Body } from "@/src/lib/aiEdits";
import { useApi } from "@/src/lib/connection";
import { useColors } from "@/src/lib/theme";
import { IconButton, useNotify } from "./kit";

const LANGUAGES = ["English", "Português", "Español", "Français", "Deutsch", "Italiano"];

/** An AI change shown in the email, waiting to be kept or undone. */
export interface AiReview {
  action: AiAction;
  /** The body before the change (Undo puts it back). */
  before: Body;
  /** "fix": the mistakes put right in the text. */
  errors?: AiTextError[];
  notes?: string;
  /** Set when the check ran because you pressed Send: what to do once you choose. */
  sending?: boolean;
}

/** Runs an AI action on what you wrote and returns the body with the change in it (null: nothing to change). */
export async function runAi(
  api: ReturnType<typeof useApi>,
  action: AiAction,
  body: Body,
  language?: string,
): Promise<{ body: Body; review: Omit<AiReview, "sending"> } | null> {
  const text = ownText(body);
  const result = await api.aiText({ action, text, language: action === "translate" ? language : undefined });
  if (action === "fix") {
    const errors = result.errors ?? [];
    if (!errors.length) return null;
    const fixed = applyFixes(body, errors);
    if (!fixed.applied) return null;
    return { body: fixed.body, review: { action, before: body, errors } };
  }
  if (result.text.trim() === text.trim()) return null;
  return { body: applyRewrite(body, result.text), review: { action, before: body, notes: result.notes } };
}

/**
 * Compose's AI bar: improve, translate or correct what you wrote (the quoted
 * message is left alone). The change goes straight into the email, marked, for
 * you to keep or undo there.
 */
export function AiAssist({
  body,
  disabled,
  onChange,
  onClose,
}: {
  body: Body;
  /** A change is waiting to be kept or undone. */
  disabled?: boolean;
  onChange: (next: Body, review: AiReview) => void;
  onClose: () => void;
}) {
  const api = useApi();
  const notify = useNotify();
  const colors = useColors();
  const { ready, settings } = useAi();
  const [busy, setBusy] = useState<AiAction | null>(null);
  const [language, setLanguage] = useState("English");
  const [choosingLanguage, setChoosingLanguage] = useState(false);

  const run = async (action: AiAction) => {
    if (!ownText(body).trim()) {
      notify("Write something first");
      return;
    }
    setBusy(action);
    setChoosingLanguage(false);
    try {
      const done = await runAi(api, action, body, language);
      if (!done) notify(action === "fix" ? "No mistakes found" : "Nothing to change");
      else onChange(done.body, done.review);
    } catch (e) {
      notify("The AI request failed", (e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };

  if (!ready) {
    return (
      <View className="my-2 flex-row items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2">
        <Sparkles size={16} color={colors.muted} />
        <Text size="sm" className="min-w-0 flex-1">
          {settings ? "Add an OpenAI or DeepSeek API key to use AI." : "Your server doesn't offer AI yet: update it first."}
        </Text>
        {settings ? (
          <Button size="sm" variant="outline" className="rounded-lg" onPress={() => router.navigate("/settings")}>
            <ButtonText>Settings</ButtonText>
          </Button>
        ) : null}
        <IconButton icon={X} size={16} label="Close" onPress={onClose} />
      </View>
    );
  }

  const off = busy !== null || disabled;
  return (
    <View className="my-2 gap-2 rounded-lg border border-border bg-muted/40 p-3">
      <View className="flex-row flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" className="rounded-lg" disabled={off} onPress={() => void run("improve")}>
          <Sparkles size={14} color={colors.foreground} strokeWidth={1.75} />
          <ButtonText>{busy === "improve" ? "Improving…" : "Improve"}</ButtonText>
        </Button>
        <Button size="sm" variant="outline" className="rounded-lg" disabled={off} onPress={() => setChoosingLanguage((o) => !o)}>
          <Languages size={14} color={colors.foreground} strokeWidth={1.75} />
          <ButtonText>{busy === "translate" ? "Translating…" : `Translate to ${language}`}</ButtonText>
        </Button>
        <Button size="sm" variant="outline" className="rounded-lg" disabled={off} onPress={() => void run("fix")}>
          <SpellCheck size={14} color={colors.foreground} strokeWidth={1.75} />
          <ButtonText>{busy === "fix" ? "Checking…" : "Fix errors"}</ButtonText>
        </Button>
        <View className="flex-1" />
        <IconButton icon={X} size={16} label="Close AI" onPress={onClose} />
      </View>

      {choosingLanguage ? (
        <View className="flex-row flex-wrap items-center gap-1.5">
          {LANGUAGES.map((l) => (
            <Pressable
              key={l}
              onPress={() => setLanguage(l)}
              className={`rounded-full border px-2.5 py-1 ${l === language ? "border-primary bg-primary" : "border-border data-[hover=true]:bg-accent"}`}
            >
              <Text size="xs" className={l === language ? "text-primary-foreground" : "text-foreground"}>
                {l}
              </Text>
            </Pressable>
          ))}
          <TextInput
            value={LANGUAGES.includes(language) ? "" : language}
            onChangeText={(v) => setLanguage(v || "English")}
            placeholder="Other language…"
            placeholderTextColor={colors.muted}
            className="h-8 w-36 rounded-full border border-border px-3 text-xs text-foreground font-sans web:outline-none"
          />
          <Button size="sm" className="rounded-lg" disabled={off} onPress={() => void run("translate")}>
            <ButtonText>Translate</ButtonText>
          </Button>
        </View>
      ) : null}
    </View>
  );
}

/**
 * Shown in the email while an AI change is in it (highlighted): keep it or undo it.
 * After Send's check for mistakes, it offers to send with or without the fixes.
 */
export function AiReviewBar({
  review,
  busy,
  onKeep,
  onUndo,
  onSend,
}: {
  review: AiReview;
  busy?: boolean;
  onKeep: () => void;
  onUndo: () => void;
  /** Only for Send's check: send with the fixes (true) or as written (false). */
  onSend: (withFixes: boolean) => void;
}) {
  const colors = useColors();
  const count = review.errors?.length ?? 0;
  const title =
    review.action === "fix"
      ? `${count} ${count === 1 ? "mistake" : "mistakes"} corrected${review.sending ? " before sending" : ""}`
      : review.action === "translate"
        ? "Translated"
        : "Improved";
  return (
    <View className="my-2 gap-2 rounded-lg border border-green-600/40 bg-green-500/10 p-3">
      <View className="flex-row flex-wrap items-center gap-2">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text size="sm" className="font-medium">
            {title}
          </Text>
          <Text size="xs" className="text-muted-foreground">
            {review.notes ? `${review.notes} ` : ""}
            The changes are highlighted in your email{review.action === "fix" ? " (point at one to see what it was)" : ""}.
          </Text>
        </View>
        {review.sending ? (
          <>
            <Button size="sm" className="rounded-lg" disabled={busy} onPress={() => onSend(true)}>
              <Send size={14} color={colors.background} strokeWidth={1.75} />
              <ButtonText>Send with fixes</ButtonText>
            </Button>
            <Button size="sm" variant="outline" className="rounded-lg" disabled={busy} onPress={() => onSend(false)}>
              <ButtonText>Send as written</ButtonText>
            </Button>
            <Button size="sm" variant="outline" className="rounded-lg" disabled={busy} onPress={onUndo}>
              <ButtonText>Cancel</ButtonText>
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" className="rounded-lg" onPress={onKeep}>
              <Check size={14} color={colors.background} strokeWidth={1.75} />
              <ButtonText>Keep</ButtonText>
            </Button>
            <Button size="sm" variant="outline" className="rounded-lg" onPress={onUndo}>
              <Undo2 size={14} color={colors.foreground} strokeWidth={1.75} />
              <ButtonText>Undo</ButtonText>
            </Button>
          </>
        )}
      </View>
      {count ? (
        <View className="gap-0.5 border-t border-green-600/20 pt-2">
          {review.errors!.map((e, i) => (
            <Text key={i} size="xs" className="text-muted-foreground">
              <Text size="xs" className="text-red-600 line-through">
                {e.original}
              </Text>
              {" → "}
              <Text size="xs" className="font-medium text-green-700">
                {e.correction}
              </Text>
              {e.reason ? ` · ${e.reason}` : ""}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}
