// An AI change shown and decided inside the web/desktop editor (RichEditor.web):
// the changed words are highlighted, a correction shows the words it replaced
// struck through, and buttons right after the change keep or undo it.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, Undo2 } from "lucide-react-native";
import { AI_MARK } from "@/src/lib/aiEdits";
import { useColors } from "@/src/lib/theme";

const FIX = `[${AI_MARK}="fix"]`;

/** Styles for the marks (see aiEdits) and the buttons after them, inside [data-rich-editor]. */
export const AI_STYLE = `
  [data-rich-editor] [${AI_MARK}] { background-color: rgba(34, 197, 94, 0.22); border-radius: 2px; }
  [data-rich-editor] ${FIX} { cursor: pointer; }
  [data-rich-editor] ${FIX}::before {
    content: attr(data-ai-was); color: var(--rich-editor-removed); text-decoration: line-through;
    background-color: rgba(239, 68, 68, 0.14); border-radius: 2px; margin-right: 2px;
  }
  [data-rich-editor] [data-ai-controls] { display: inline-block; vertical-align: middle; margin-left: 6px; user-select: none; }
`;

function SmallButton({ onPress, title, children }: { onPress: () => void; title?: string; children: ReactNode }) {
  const colors = useColors();
  return (
    <button
      type="button"
      title={title}
      // Keep the cursor where it is in the text.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
      onMouseEnter={(e) => (e.currentTarget.style.background = colors.border)}
      onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: "1px 7px",
        border: "none",
        borderRadius: 999,
        background: "transparent",
        color: colors.foreground,
        font: "inherit",
        cursor: "pointer",
      }}
    >
      {children}
    </button>
  );
}

/** The buttons right after the change: what it was, keep, undo. */
export function AiControls({ label, hint, keepLabel, undoLabel, onKeep, onUndo }: {
  label: string;
  hint?: string;
  keepLabel: string;
  undoLabel: string;
  onKeep: () => void;
  onUndo: () => void;
}) {
  const colors = useColors();
  return (
    <span
      title={hint}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 2,
        padding: "1px 2px 1px 9px",
        border: "1px solid rgba(22, 163, 74, 0.45)",
        borderRadius: 999,
        background: colors.background,
        fontSize: 12,
        lineHeight: "18px",
        whiteSpace: "nowrap",
      }}
    >
      <span style={{ color: colors.muted, marginRight: 2 }}>{label}</span>
      <SmallButton onPress={onKeep}>
        <Check size={12} color={colors.foreground} strokeWidth={2} />
        {keepLabel}
      </SmallButton>
      <SmallButton onPress={onUndo}>
        <Undo2 size={12} color={colors.foreground} strokeWidth={2} />
        {undoLabel}
      </SmallButton>
    </span>
  );
}

/** Space kept between the card and the window's edges. */
const EDGE = 8;

/** A clicked correction: what it replaced and why, to keep or undo just this one. */
export function AiFixCard({ mark, onKeep, onUndo, onClose }: {
  mark: HTMLElement;
  onKeep: () => void;
  onUndo: () => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const r = mark.getBoundingClientRect();
    const below = r.bottom + 6;
    const top = below + el.offsetHeight <= window.innerHeight - EDGE ? below : r.top - 6 - el.offsetHeight;
    setPos({
      left: Math.min(Math.max(r.left, EDGE), window.innerWidth - el.offsetWidth - EDGE),
      top: Math.max(top, EDGE),
    });
  }, [mark]);

  // Closes on a click elsewhere, Escape, scrolling or resizing (it would be left behind).
  useEffect(() => {
    const away = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!box.current?.contains(target) && !mark.contains(target)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
    };
  }, [mark, onClose]);

  const reason = mark.getAttribute("data-ai-reason");
  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-label="AI correction"
      style={{
        position: "fixed",
        zIndex: 1000,
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        visibility: pos ? "visible" : "hidden",
        maxWidth: 340,
        padding: "8px 10px",
        borderRadius: 10,
        border: `1px solid ${colors.border}`,
        background: colors.background,
        color: colors.foreground,
        boxShadow: "0 6px 24px rgba(0, 0, 0, 0.18)",
        fontFamily: "sans-serif",
        fontSize: 13,
        lineHeight: "19px",
      }}
    >
      <div style={{ overflowWrap: "anywhere" }}>
        <span style={{ color: colors.destructive, textDecoration: "line-through" }}>{mark.getAttribute("data-ai-was")}</span>
        {" → "}
        <span style={{ color: "#16a34a", fontWeight: 600 }}>{mark.textContent}</span>
      </div>
      {reason ? <div style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{reason}</div> : null}
      <div style={{ display: "flex", gap: 4, marginTop: 6, marginLeft: -7 }}>
        <SmallButton onPress={onKeep}>
          <Check size={13} color={colors.foreground} strokeWidth={2} />
          Keep
        </SmallButton>
        <SmallButton onPress={onUndo}>
          <Undo2 size={13} color={colors.foreground} strokeWidth={2} />
          Undo
        </SmallButton>
      </div>
    </div>,
    document.body,
  );
}
