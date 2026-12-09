import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { router } from "expo-router";
import { displayName, type AiSettings, type AiSettingsUpdate, type FollowUp } from "@mail-app/api-client";
import { useNotify } from "@/src/components/kit";
import { useApi } from "./connection";
import { useLock } from "./lock";
import { isPopout } from "./popout";
import { loadJson, saveJson } from "./storage";

const SHOWN_KEY = "mail.followUpsShown";
const DAY = 24 * 60 * 60_000;
/** Looks for mail waiting for your reply this often (the server keeps its answer for 2 h). */
const CHECK_EVERY = 60 * 60_000;

interface AiState {
  /** Null until loaded, or on servers without AI. */
  settings: AiSettings | null;
  /** AI requests can be made (a key for the chosen service is saved). */
  ready: boolean;
  save: (update: AiSettingsUpdate) => Promise<AiSettings>;
  reload: () => Promise<void>;
}

const Context = createContext<AiState | null>(null);

const followUpKey = (f: FollowUp) => `${f.accountId}:${f.folder}:${f.uid}`;

/** AI settings for the whole app, and in-app notices about mail waiting for your reply. */
export function AiProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const notify = useNotify();
  const { locked } = useLock();
  const [settings, setSettings] = useState<AiSettings | null>(null);

  const reload = useCallback(async () => {
    try {
      setSettings(await api.aiSettings());
    } catch {
      setSettings(null); // older servers: no AI
    }
  }, [api]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const save = useCallback(
    async (update: AiSettingsUpdate) => {
      const next = await api.saveAiSettings(update);
      setSettings(next);
      return next;
    },
    [api],
  );

  // Waiting for your reply: one notice per message a day at most, in the main window only.
  const followUpsOn = Boolean(settings?.ready && settings.followUps.enabled);
  const afterDays = settings?.followUps.afterDays;
  useEffect(() => {
    if (isPopout || !followUpsOn || locked) return;
    let cancelled = false;
    const check = async () => {
      try {
        const { items } = await api.aiFollowUps();
        if (cancelled || !items.length) return;
        const now = Date.now();
        const shown = (await loadJson<Record<string, number>>(SHOWN_KEY)) ?? {};
        const due = items.filter((f) => !shown[followUpKey(f)] || now - shown[followUpKey(f)]! > DAY);
        if (!due.length) return;
        for (const f of due) shown[followUpKey(f)] = now;
        for (const [key, at] of Object.entries(shown)) if (now - at > 30 * DAY) delete shown[key];
        void saveJson(SHOWN_KEY, shown);

        due.sort((a, b) => Date.parse(a.date) - Date.parse(b.date)); // oldest first
        const first = due[0]!;
        const days = (f: FollowUp) => Math.max(1, Math.floor((now - Date.parse(f.date)) / DAY));
        const open = () =>
          router.push({ pathname: "/message", params: { accountId: first.accountId, folder: first.folder, uid: String(first.uid) } });
        if (due.length === 1) {
          notify(
            `Waiting for your reply: ${first.subject || "(no subject)"}`,
            `${displayName(first.from)} · ${days(first)} ${days(first) === 1 ? "day" : "days"}${first.reason ? ` · ${first.reason}` : ""}`,
            "info",
            { duration: 20_000, action: { label: "Open", onPress: open } },
          );
        } else {
          notify(
            `${due.length} emails are waiting for your reply`,
            due
              .slice(0, 3)
              .map((f) => `${displayName(f.from)}: ${f.subject || "(no subject)"} (${days(f)} d)`)
              .join("\n") + (due.length > 3 ? "\n…" : ""),
            "info",
            { duration: 20_000, action: { label: "Open the oldest", onPress: open } },
          );
        }
      } catch {
        // AI or mail server unavailable: try again at the next check.
      }
    };
    const first = setTimeout(() => void check(), 20_000); // after start-up
    const timer = setInterval(() => void check(), CHECK_EVERY);
    return () => {
      cancelled = true;
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [api, notify, followUpsOn, afterDays, locked]);

  const value = useMemo(() => ({ settings, ready: Boolean(settings?.ready), save, reload }), [settings, save, reload]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useAi(): AiState {
  const value = useContext(Context);
  if (!value) throw new Error("useAi must be used inside AiProvider");
  return value;
}
