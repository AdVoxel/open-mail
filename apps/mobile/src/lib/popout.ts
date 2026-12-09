import { Platform } from "react-native";

/**
 * This window shows one message on its own: it was opened with "Open in new window".
 * Read once at load; later navigation inside the window (Reply…) keeps it.
 */
export const isPopout =
  Platform.OS === "web" && typeof window !== "undefined" && new URLSearchParams(window.location.search).has("popout");

/** Web and desktop: opens the message in a window of its own. */
export function openInNewWindow(message: { accountId: string; folder: string; uid: number }): void {
  const params = new URLSearchParams({ accountId: message.accountId, folder: message.folder, uid: String(message.uid), popout: "1" });
  // Named per message, so a second click brings back the same window.
  const name = `mail-${message.accountId}-${message.folder}-${message.uid}`.replace(/[^\w-]/g, "_");
  const child = window.open(`/message?${params}`, name, "popup,width=960,height=860");
  child?.focus();
}
