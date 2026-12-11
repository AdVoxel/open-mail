import type { ReactNode } from "react";
import { View } from "react-native";

export type Anchor = { x: number; y: number; width: number; height: number };
export type Placement = "below" | "above" | "right";

/** Phones have no hover, so there is no hover label to show. */
export function HoverLabel(_props: { label: string; anchor: Anchor; placement?: Placement }) {
  return null;
}

/** Phones have no hover: the icon is shown as is, labelled for screen readers. */
export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return <View accessibilityLabel={label}>{children}</View>;
}
