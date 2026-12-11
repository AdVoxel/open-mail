import type { ReactNode } from "react";
import { View } from "react-native";
import { Moon, Sun } from "lucide-react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useDrafts } from "@/src/lib/drafts";
import { ReaderSchemeView, useThemeMode } from "@/src/lib/theme";
import { IconButton } from "./kit";

/** The reading pane, with the white / black background toggle in its bottom left corner (the scrollbar runs down the right). */
export function ReaderPane({ children }: { children: ReactNode }) {
  return (
    <ReaderSchemeView>
      {children}
      <ReaderSchemeToggle />
    </ReaderSchemeView>
  );
}

/** Sun: white background, moon: black, whatever the theme. Pressing the one that's on goes back to the theme's. */
function ReaderSchemeToggle() {
  const { readerScheme, setReaderScheme } = useThemeMode();
  const { drafts } = useDrafts();
  const insets = useSafeAreaInsets();
  // Above the minimized drafts' bars, which run along the bottom.
  const bottom = 16 + insets.bottom + (drafts.length ? 44 : 0);
  const pick = (scheme: "light" | "dark") => setReaderScheme(readerScheme === scheme ? null : scheme);
  return (
    <View style={{ position: "absolute", left: 16, bottom, zIndex: 20 }} className="flex-row rounded-xl border border-border bg-background p-0.5 shadow-hard-2">
      <IconButton
        icon={Sun}
        size={15}
        label={readerScheme === "light" ? "Background as the theme" : "White background"}
        active={readerScheme === "light"}
        onPress={() => pick("light")}
        tooltipAbove
      />
      <IconButton
        icon={Moon}
        size={15}
        label={readerScheme === "dark" ? "Background as the theme" : "Black background"}
        active={readerScheme === "dark"}
        onPress={() => pick("dark")}
        tooltipAbove
      />
    </View>
  );
}
