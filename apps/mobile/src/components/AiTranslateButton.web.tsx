import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from "react";
import { createPortal } from "react-dom";
import { View } from "react-native";
import { Languages } from "lucide-react-native";
import { AiTranslateBar } from "./AiAssist";
import type { AiTranslateButtonProps } from "./AiTranslateButton";
import { IconButton } from "./kit";

/** Space kept between the menu and the window's edges. */
const EDGE = 8;

/** Compose's Translate button: the languages open in a menu under it. */
export function AiTranslateButton({ open, busy, disabled, onToggle, onClose, onTranslate }: AiTranslateButtonProps) {
  const anchor = useRef<ComponentRef<typeof View>>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const a = anchor.current as unknown as HTMLElement | null;
    const m = menu.current;
    if (!open || !a || !m) return setPos(null);
    const r = a.getBoundingClientRect();
    setPos({
      left: Math.min(Math.max(r.left, EDGE), window.innerWidth - m.offsetWidth - EDGE),
      top: r.bottom + 4,
    });
  }, [open]);

  // Closes on a click elsewhere, Escape, or when the page moves under it.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const target = e.target as Node;
      const a = anchor.current as unknown as HTMLElement | null;
      if (!menu.current?.contains(target) && !a?.contains(target)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", key);
    window.addEventListener("resize", onClose);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", key);
      window.removeEventListener("resize", onClose);
    };
  }, [open, onClose]);

  return (
    <View ref={anchor}>
      <IconButton icon={Languages} size={16} label="Translate (AI)" active={open || busy} onPress={onToggle} disabled={disabled} />
      {open
        ? createPortal(
            <div
              ref={menu}
              style={{
                position: "fixed",
                zIndex: 1000,
                left: pos?.left ?? 0,
                top: pos?.top ?? 0,
                visibility: pos ? "visible" : "hidden",
                width: 380,
                maxWidth: `calc(100vw - ${EDGE * 2}px)`,
                borderRadius: 10,
                boxShadow: "0 6px 24px rgba(0, 0, 0, 0.18)",
              }}
            >
              <AiTranslateBar floating busy={busy} disabled={disabled} onTranslate={onTranslate} onClose={onClose} />
            </div>,
            document.body,
          )
        : null}
    </View>
  );
}
