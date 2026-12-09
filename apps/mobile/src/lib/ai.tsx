import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { AiSettings, AiSettingsUpdate } from "@mail-app/api-client";
import { useApi } from "./connection";

interface AiState {
  /** Null until loaded, or on servers without AI. */
  settings: AiSettings | null;
  /** AI requests can be made (a key for the chosen service is saved). */
  ready: boolean;
  save: (update: AiSettingsUpdate) => Promise<AiSettings>;
  reload: () => Promise<void>;
}

const Context = createContext<AiState | null>(null);

/** AI settings for the whole app. */
export function AiProvider({ children }: { children: ReactNode }) {
  const api = useApi();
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

  const value = useMemo(() => ({ settings, ready: Boolean(settings?.ready), save, reload }), [settings, save, reload]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useAi(): AiState {
  const value = useContext(Context);
  if (!value) throw new Error("useAi must be used inside AiProvider");
  return value;
}
