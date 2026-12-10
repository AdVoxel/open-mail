import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { messageKey, type FollowUp, type MessageHeader } from "@mail-app/api-client";
import { useNotify } from "@/src/components/kit";
import { useApi } from "./connection";
import { useMail } from "./mail";
import { loadJson, saveJson } from "./storage";

const ENABLED_KEY = "mail.followUps";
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
 * (a yellow "Follow-up" button) and the reader, no notice in the app; Ignore
 * silences one until someone writes in it again.
 */
export function FollowUpsProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const notify = useNotify();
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
  const check = useCallback(
    async (fresh: boolean) => {
      try {
        const { items: next } = await api.followUps(FOLLOW_UP_DAYS, fresh);
        setItems(next);
      } catch {
        // Older servers or unreachable: no flags until the next check.
      }
    },
    [api],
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
