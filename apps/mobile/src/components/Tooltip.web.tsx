import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useColors } from "@/src/lib/theme";

const DELAY_MS = 350;
/** Space kept between a label and the window's edges. */
const EDGE = 4;

export type Anchor = { x: number; y: number; width: number; height: number };
export type Placement = "below" | "above" | "right";

/**
 * A hover label rendered into <body> with fixed positioning, so no pane,
 * card or scroll area can clip it or paint over it. It goes on the preferred
 * side of the anchor, flips to the other side when there's no room, and is
 * always kept inside the window.
 */
export function HoverLabel({ label, anchor, placement = "below" }: { label: string; anchor: Anchor; placement?: Placement }) {
  const colors = useColors();
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left: number;
    let top: number;
    if (placement === "right") {
      left = anchor.x + anchor.width + 8;
      if (left + w > vw - EDGE) left = anchor.x - 8 - w;
      top = anchor.y + anchor.height / 2 - h / 2;
    } else {
      left = anchor.x + anchor.width / 2 - w / 2;
      const below = anchor.y + anchor.height + 4;
      const above = anchor.y - 4 - h;
      const fitsBelow = below + h <= vh - EDGE;
      const fitsAbove = above >= EDGE;
      top = placement === "above" ? (fitsAbove || !fitsBelow ? above : below) : fitsBelow || !fitsAbove ? below : above;
    }
    setPos({
      left: Math.min(Math.max(left, EDGE), vw - w - EDGE),
      top: Math.min(Math.max(top, EDGE), vh - h - EDGE),
    });
  }, [label, anchor.x, anchor.y, anchor.width, anchor.height, placement]);

  return createPortal(
    <div
      ref={box}
      style={{
        position: "fixed",
        zIndex: 1000,
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        visibility: pos ? "visible" : "hidden",
        pointerEvents: "none",
        whiteSpace: "nowrap",
        padding: "4px 8px",
        borderRadius: 6,
        fontSize: 12,
        fontWeight: 500,
        fontFamily: "Inter, ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        background: colors.foreground,
        color: colors.background,
      }}
    >
      {label}
    </div>,
    document.body,
  );
}

/**
 * A hover label for a small icon (not a button). Only listens to hovering, so
 * a click still reaches the row underneath.
 */
export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [at, setAt] = useState<Anchor | null>(null);

  const show = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const r = anchor.current?.getBoundingClientRect();
      if (r) setAt({ x: r.left, y: r.top, width: r.width, height: r.height });
    }, DELAY_MS);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setAt(null);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <span ref={anchor} onMouseEnter={show} onMouseLeave={hide} aria-label={label} style={{ display: "inline-flex" }}>
      {children}
      {at ? <HoverLabel label={label} anchor={at} /> : null}
    </span>
  );
}
