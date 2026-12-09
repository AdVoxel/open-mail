import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { router } from "expo-router";
import { displayName, messageKey, type FollowUp, type MessageHeader } from "@mail-app/api-client";
import { useNotify } from "@/src/components/kit";
import { useApi } from "./connection";
import { useLock } from "./lock";
import { useMail } from "./mail";
import { isPopout } from "./popout";
import { loadJson, saveJson } from "./storage";

const ENABLED_KEY = "mail.followUps";
const SHOWN_KEY = "mail.followUpsShown";
const DAY = 24 * 60 * 60_000;
/** A conversation is flagged when its last message has waited this long for your reply. */
export const FOLLOW_UP_DAYS = 3;
/** Checked again this often (and after each refresh of the list). */
const CHECK_EVERY = 15 * 60_000;

interface FollowUpsState {
  enabled: boolean;
  setEnabled: (on: boolean) => void;
  /** The waiting conversation a message belongs to (its last message), if any. */
  waitingFor: (m: Pick<MessageHeader, "accountId" | "folder" | "uid">) => FollowUp | undefined;
  /** No more flag or notice until someone writes in the conversation again. */
  ignore: (f: FollowUp) => Promise<void>;
}

const Context = createContext<FollowUpsState | null>(null);

export const waitingDays = (f: FollowUp) => Math.max(1, Math.floor((Date.now() - Date.parse(f.date)) / DAY));

/**
 * Conversations waiting for your reply: the last message is from someone else,
 * sent to you (not only in Cc), and unanswered for 3 days. Flagged in the list
 * and the reader, with a notice in the app once a day; Ignore silences one until
 * someone writes in it again.
 */
export function FollowUpsProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const notify = useNotify();
  const { locked } = useLock();
  const { refreshTick } = useMail();
  const [enabled, setEnabledState] = useState(true);
  const [items, setItems] = useState<FollowUp[]>([]);

  useEffect(() => {
    void loadJson<boolean>(ENABLED_KEY).then((saved) => typeof saved === "boolean" && setEnabledState(saved));
  }, []);

  const setEnabled = useCallback((on: boolean) => {
    setEnabledState(on);
    void saveJson(ENABLED_KEY, on);
  }, []);

  const ignore = useCallback(
    async (f: FollowUp) => {
      setItems((list) => list.filter((x) => x.conversation !== f.conversation));
      try {
        await api.ignoreFollowUp(f.conversation, f.date);
      } catch (e) {
        setItems((list) => [...list, f]);
        notify("Couldn't ignore it", (e as Error).message, "error");
      }
    },
    [api, notify],
  );
  const latest = useRef({ ignore, locked });
  latest.current = { ignore, locked };

  /** A notice for conversations not mentioned in the last day. */
  const announce = useCallback(
    async (list: FollowUp[]) => {
      if (isPopout || latest.current.locked || !list.length) return;
      const now = Date.now();
      const shown = (await loadJson<Record<string, number>>(SHOWN_KEY)) ?? {};
      const due = list.filter((f) => !shown[f.conversation] || now - shown[f.conversation]! > DAY);
      if (!due.length) return;
      for (const f of due) shown[f.conversation] = now;
      for (const [key, at] of Object.entries(shown)) if (now - at > 30 * DAY) delete shown[key];
      void saveJson(SHOWN_KEY, shown);

      const first = due[0]!; // waiting longest
      const open = () => router.push({ pathname: "/message", params: { accountId: first.accountId, folder: first.folder, uid: String(first.uid) } });
      const days = (f: FollowUp) => `${waitingDays(f)} ${waitingDays(f) === 1 ? "day" : "days"}`;
      if (due.length === 1) {
        notify(`Waiting for your reply: ${first.subject || "(no subject)"}`, `${displayName(first.from)} · ${days(first)}`, "info", {
          duration: 20_000,
          actions: [
            { label: "Open", onPress: open },
            { label: "Ignore", onPress: () => void latest.current.ignore(first) },
          ],
        });
      } else {
        notify(
          `${due.length} emails are waiting for your reply`,
          due
            .slice(0, 3)
            .map((f) => `${displayName(f.from)}: ${f.subject || "(no subject)"} (${days(f)})`)
            .join("\n") + (due.length > 3 ? "\n…" : ""),
          "info",
          { duration: 20_000, action: { label: "Open the oldest", onPress: open } },
        );
      }
    },
    [notify],
  );

  const check = useCallback(
    async (fresh: boolean) => {
      try {
        const { items: next } = await api.followUps(FOLLOW_UP_DAYS, fresh);
        setItems(next);
        void announce(next);
      } catch {
        // Older servers or unreachable: no flags until the next check.
      }
    },
    [api, announce],
  );

  useEffect(() => {
    if (!enabled) {
      setItems([]);
      return;
    }
    const first = setTimeout(() => void check(false), 5_000);
    const timer = setInterval(() => void check(false), CHECK_EVERY);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [enabled, check]);

  // The Refresh button: look again now.
  useEffect(() => {
    if (enabled && refreshTick) void check(true);
  }, [enabled, refreshTick, check]);

  const byMessage = useMemo(() => new Map(items.map((f) => [messageKey(f), f])), [items]);
  const value = useMemo<FollowUpsState>(
    () => ({ enabled, setEnabled, waitingFor: (m) => byMessage.get(messageKey(m)), ignore }),
    [enabled, setEnabled, byMessage, ignore],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useFollowUps(): FollowUpsState {
  const value = useContext(Context);
  if (!value) throw new Error("useFollowUps must be used inside FollowUpsProvider");
  return value;
}
