import { useSyncExternalStore } from "react";
import { loadJson, saveJson } from "./storage";

/**
 * How a message's account shows in the list (unified views with several accounts):
 * - "stripe": an 8px stripe of the account's color down the row's left edge
 * - "dotLabel": a dot and the account's name under the subject
 * - "dot": just the dot, before the subject
 */
export type AccountMarker = "stripe" | "dotLabel" | "dot";

const KEY = "mail.accountMarker";
const VALUES: readonly AccountMarker[] = ["stripe", "dotLabel", "dot"];

// One value for the whole app, so the list follows Settings at once.
let current: AccountMarker = "dotLabel";
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

void loadJson<AccountMarker>(KEY).then((saved) => {
  if (saved && VALUES.includes(saved) && saved !== current) {
    current = saved;
    emit();
  }
});

function setAccountMarker(next: AccountMarker) {
  current = next;
  emit();
  void saveJson(KEY, next);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAccountMarker(): [AccountMarker, (next: AccountMarker) => void] {
  const value = useSyncExternalStore(subscribe, () => current, () => current);
  return [value, setAccountMarker];
}
