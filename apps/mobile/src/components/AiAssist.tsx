import { useState } from "react";
import { TextInput, View } from "react-native";
import { router } from "expo-router";
import { Check, Languages, Sparkles, SpellCheck, X } from "lucide-react-native";
import { draftToHtml, stripQuote, type AiAction, type AiTextResult } from "@mail-app/api-client";
import { Button, ButtonText } from "@/components/ui/button";
import { Pressable } from "@/components/ui/pressable";
import { Text } from "@/components/ui/text";
import { useAi } from "@/src/lib/ai";
import { useApi } from "@/src/lib/connection";
import { useColors } from "@/src/lib/theme";
import { IconButton, useNotify } from "./kit";

const LANGUAGES = ["English", "Português", "Español", "Français", "Deutsch", "Italiano"];

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** The text in pieces: as written, or a mistake with its correction. */
function highlight(text: string, result: AiTextResult) {
  const parts: ({ kind: "text"; value: string } | { kind: "error"; original: string; correction: string })[] = [];
  let at = 0;
  for (const error of result.errors ?? []) {
    const found = text.indexOf(error.original, at);
    if (found === -1) continue;
    if (found > at) parts.push({ kind: "text", value: text.slice(at, found) });
    parts.push({ kind: "error", original: error.original, correction: error.correction });
    at = found + error.original.length;
  }
  if (at < text.length) parts.push({ kind: "text", value: text.slice(at) });
  return parts;
}

/**
 * Compose's AI panel: improve, translate or correct what you wrote (the quoted
 * message is left alone). The result is shown first; nothing changes until Replace.
 */
export function AiAssist({
  html,
  text,
  onReplace,
  onClose,
}: {
  html: string | null;
  text: string;
  /** The new body: `html` is null on phones. */
  onReplace: (next: { html: string | null; text: string }) => void;
  onClose: () => void;
}) {
  const api = useApi();
  const notify = useNotify();
  const colors = useColors();
  const { ready, settings } = useAi();
  const [busy, setBusy] = useState<AiAction | null>(null);
  const [language, setLanguage] = useState("English");
  const [choosingLanguage, setChoosingLanguage] = useState(false);
  const [result, setResult] = useState<{ action: AiAction; source: string; value: AiTextResult } | null>(null);

  const own = stripQuote(html, text);
  // What follows what you wrote: the quoted message, kept as it is.
  const textTail = text.slice(own.text.length);
  const quoteAt = html?.indexOf('<div class="quoted"') ?? -1;
  const htmlTail = html && quoteAt !== -1 ? `<div><br></div>${html.slice(quoteAt)}` : "";

  const run = async (action: AiAction) => {
    if (!own.text.trim()) {
      notify("Write something first");
      return;
    }
    setBusy(action);
    setChoosingLanguage(false);
    try {
      const value = await api.aiText({ action, text: own.text, language: action === "translate" ? language : undefined });
      setResult({ action, source: own.text, value });
    } catch (e) {
      notify("The AI request failed", (e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };

  const replace = () => {
    if (!result) return;
    const { value } = result;
    let nextHtml: string | null = null;
    if (html !== null) {
      // Corrections go into the formatted text where they can, keeping bold, links, etc.
      let ownHtml = own.html ?? "";
      let allFound = result.action === "fix";
      for (const error of value.errors ?? []) {
        const at = ownHtml.indexOf(escapeHtml(error.original));
        if (at === -1) {
          allFound = false;
          break;
        }
        ownHtml = ownHtml.slice(0, at) + escapeHtml(error.correction) + ownHtml.slice(at + escapeHtml(error.original).length);
      }
      nextHtml = (allFound ? ownHtml : draftToHtml(value.text)) + htmlTail;
    }
    onReplace({ html: nextHtml, text: value.text + textTail });
    setResult(null);
    notify(result.action === "fix" ? "Corrections applied" : result.action === "translate" ? "Translated" : "Text replaced");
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

  const stale = result && result.source !== own.text;
  return (
    <View className="my-2 gap-2 rounded-lg border border-border bg-muted/40 p-3">
      <View className="flex-row flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" className="rounded-lg" disabled={busy !== null} onPress={() => void run("improve")}>
          <Sparkles size={14} color={colors.foreground} strokeWidth={1.75} />
          <ButtonText>{busy === "improve" ? "Improving…" : "Improve"}</ButtonText>
        </Button>
        <Button size="sm" variant="outline" className="rounded-lg" disabled={busy !== null} onPress={() => setChoosingLanguage((o) => !o)}>
          <Languages size={14} color={colors.foreground} strokeWidth={1.75} />
          <ButtonText>{busy === "translate" ? "Translating…" : `Translate to ${language}`}</ButtonText>
        </Button>
        <Button size="sm" variant="outline" className="rounded-lg" disabled={busy !== null} onPress={() => void run("fix")}>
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
          <Button size="sm" className="rounded-lg" onPress={() => void run("translate")}>
            <ButtonText>Translate</ButtonText>
          </Button>
        </View>
      ) : null}

      {result ? (
        <View className="gap-2 rounded-lg border border-border bg-background p-3">
          {result.action === "fix" && !result.value.errors?.length ? (
            <View className="flex-row items-center gap-2">
              <Check size={16} color={colors.accent} />
              <Text size="sm">No mistakes found.</Text>
            </View>
          ) : result.action === "fix" ? (
            <>
              <Text size="xs" className="text-muted-foreground">
                {result.value.errors!.length} {result.value.errors!.length === 1 ? "mistake" : "mistakes"} found:
              </Text>
              <Text size="sm" selectable className="leading-6">
                {highlight(result.source, result.value).map((part, i) =>
                  part.kind === "text" ? (
                    <Text key={i} size="sm">
                      {part.value}
                    </Text>
                  ) : (
                    <Text key={i} size="sm">
                      <Text size="sm" className="bg-red-500/15 text-red-600 line-through">
                        {part.original}
                      </Text>
                      <Text size="sm" className="bg-green-500/15 font-medium text-green-700">
                        {part.correction}
                      </Text>
                    </Text>
                  ),
                )}
              </Text>
              <View className="gap-0.5 border-t border-border/70 pt-2">
                {result.value.errors!.map((e, i) => (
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
            </>
          ) : (
            <>
              <Text size="sm" selectable className="leading-6">
                {result.value.text}
              </Text>
              {result.value.notes ? (
                <Text size="xs" className="text-muted-foreground">
                  {result.value.notes}
                </Text>
              ) : null}
            </>
          )}
          {stale ? (
            <Text size="xs" className="text-muted-foreground">
              You changed the text since: replacing it drops those changes.
            </Text>
          ) : null}
          <View className="flex-row flex-wrap gap-2">
            {result.action !== "fix" || result.value.errors?.length ? (
              <Button size="sm" className="rounded-lg" onPress={replace}>
                <ButtonText>
                  {result.action === "fix" ? `Apply ${result.value.errors!.length === 1 ? "the fix" : `${result.value.errors!.length} fixes`}` : "Replace my text"}
                </ButtonText>
              </Button>
            ) : null}
            <Button size="sm" variant="outline" className="rounded-lg" onPress={() => setResult(null)}>
              <ButtonText>{result.action === "fix" && !result.value.errors?.length ? "OK" : "Discard"}</ButtonText>
            </Button>
          </View>
        </View>
      ) : null}
    </View>
  );
}
