import type { ReactNode } from "react";
import { useState } from "react";
import { TextInput } from "react-native";
import { useColors } from "@/src/lib/theme";

export interface RichEditorProps {
  /** The draft to start from, as HTML (see draftToHtml). Read once. */
  initialHtml: string;
  /** Plain text for phones; also the HTML on web/desktop (RichEditor.web.tsx). */
  initialText: string;
  /** `html` is null on phones, which send plain text. */
  onChange: (html: string | null, text: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  /**
   * Web/desktop: shows the signature inside the text where it will go (read-only,
   * never part of `onChange`; the server adds the real one when sending).
   */
  signature?: { html: string; position: "before-quote" | "end" } | null;
  /** Web/desktop: extra buttons at the end of the formatting toolbar (e.g. AI). */
  toolbarEnd?: ReactNode;
  /**
   * Web/desktop: an AI change is in the text, highlighted (see aiEdits). Buttons
   * right after it keep or undo it; a correction can also be clicked to keep or
   * undo just that one. Typing keeps whatever is still highlighted.
   */
  aiChange?: AiChangeInText | null;
}

export interface AiChangeInText {
  /** "fix": corrections, each undone in place. "rewrite": improved or translated text. */
  kind: "fix" | "rewrite";
  /** Shown before the buttons (for "fix" the editor counts the corrections left instead). */
  label: string;
  /** More about the change, shown on hover (e.g. the AI's notes). */
  hint?: string;
  /** Puts back the text from before a rewrite. */
  onUndo: () => void;
}

/**
 * Phones: a plain text box for now (formatting is web/desktop only, see RichEditor.web.tsx).
 * AI changes can't be highlighted here: compose shows them in a bar instead.
 */
export function RichEditor({ initialText, onChange, placeholder, autoFocus }: RichEditorProps) {
  const colors = useColors();
  const [text, setText] = useState(initialText);
  return (
    <TextInput
      value={text}
      onChangeText={(next) => {
        setText(next);
        onChange(null, next);
      }}
      multiline
      autoFocus={autoFocus}
      placeholder={placeholder}
      placeholderTextColor={colors.muted}
      textAlignVertical="top"
      className="min-h-[320px] flex-1 py-4 text-[15px] leading-6 text-foreground font-sans"
    />
  );
}
