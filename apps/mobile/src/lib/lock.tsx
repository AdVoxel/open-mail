import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState, Platform } from "react-native";
import { useApi } from "./connection";
import { isPopout } from "./popout";
import { loadJson, saveJson } from "./storage";

const AUTO_LOCK_KEY = "mail.autoLock";
const LOCK_ON_HIDE_KEY = "mail.lockOnHide";

declare global {
  interface Window {
    /** Desktop app only (Electron preload). */
    mailDesktopWindow?: {
      onHidden: (callback: () => void) => () => void;
      /** Older desktop apps lack these: no unread count in the tray. */
      trayIcon?: () => Promise<string>;
      setUnread?: (count: number, images: { tray: string; overlay: string } | null) => void;
    };
    /** This window is unlocked: a message window it opens starts unlocked too. */
    mailUnlocked?: boolean;
  }
}
/** Minutes without use before the app locks itself (0 = never). */
export const AUTO_LOCK_OPTIONS = [0, 1, 5, 15, 30] as const;
export type AutoLock = (typeof AUTO_LOCK_OPTIONS)[number];

interface LockState {
  /** The status is known (until then nothing is shown, so mail doesn't flash before the lock). */
  ready: boolean;
  /** A password is set (on the server, for every device). */
  enabled: boolean;
  locked: boolean;
  lock: () => void;
  /** Checks the password on the server; throws when it's wrong. */
  unlock: (password: string) => Promise<void>;
  /** After the password was set, changed or reset elsewhere in the app. */
  setEnabled: (enabled: boolean) => void;
  /** Ends the lock after a reset with a mailed code. */
  unlockAfterReset: () => void;
  autoLock: AutoLock;
  setAutoLock: (minutes: AutoLock) => void;
  /** Lock as soon as the app is minimized, hidden or sent to the background. */
  lockOnHide: boolean;
  setLockOnHide: (on: boolean) => void;
}

const Context = createContext<LockState | null>(null);

/** A message window opened from an unlocked window of the app (same origin only). */
function openedUnlocked(): boolean {
  if (!isPopout) return false;
  try {
    return (window.opener as Window | null)?.mailUnlocked === true;
  } catch {
    return false;
  }
}

/** Web and desktop: locking one window of the app locks them all. */
const lockChannel = Platform.OS === "web" && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("mail.lock") : null;

export function LockProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const [ready, setReady] = useState(false);
  const [enabled, setEnabledState] = useState(false);
  const [locked, setLocked] = useState(false);
  const [autoLock, setAutoLockState] = useState<AutoLock>(5);
  const [lockOnHide, setLockOnHideState] = useState(true);
  const lastActive = useRef(Date.now());

  // Locked from the start when a password is set. Older servers have no lock: unlocked.
  useEffect(() => {
    let cancelled = false;
    api.lockStatus().then(
      ({ enabled }) => {
        if (cancelled) return;
        setEnabledState(enabled);
        setLocked(enabled && !openedUnlocked());
        setReady(true);
      },
      () => !cancelled && setReady(true),
    );
    void loadJson<number>(AUTO_LOCK_KEY).then((saved) => {
      if (!cancelled && AUTO_LOCK_OPTIONS.includes(saved as AutoLock)) setAutoLockState(saved as AutoLock);
    });
    void loadJson<boolean>(LOCK_ON_HIDE_KEY).then((saved) => {
      if (!cancelled && typeof saved === "boolean") setLockOnHideState(saved);
    });
    return () => {
      cancelled = true;
    };
  }, [api]);

  // Auto-lock: count time since the last key press, click or touch.
  useEffect(() => {
    if (!enabled || !autoLock) return;
    const touch = () => (lastActive.current = Date.now());
    touch();
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    if (Platform.OS === "web") events.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const timer = setInterval(() => {
      if (Date.now() - lastActive.current > autoLock * 60_000) setLocked(true);
    }, 10_000);
    // Phones: a long time in the background counts as idle too.
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && Date.now() - lastActive.current > autoLock * 60_000) setLocked(true);
      if (state !== "active") touch();
    });
    return () => {
      if (Platform.OS === "web") events.forEach((e) => window.removeEventListener(e, touch));
      clearInterval(timer);
      sub.remove();
    };
  }, [enabled, autoLock]);

  // Lock when put away: the desktop window is minimized or hidden, the browser tab
  // is hidden, or the phone app goes to the background. (Closing the app needs
  // nothing here: it always starts locked.)
  useEffect(() => {
    if (!enabled || !lockOnHide) return;
    const lockNow = () => setLocked(true);
    const cleanups: (() => void)[] = [];
    if (Platform.OS === "web" && typeof window !== "undefined") {
      if (window.mailDesktopWindow) cleanups.push(window.mailDesktopWindow.onHidden(lockNow));
      const onVisibility = () => document.visibilityState === "hidden" && lockNow();
      document.addEventListener("visibilitychange", onVisibility);
      cleanups.push(() => document.removeEventListener("visibilitychange", onVisibility));
    } else {
      const sub = AppState.addEventListener("change", (state) => state === "background" && lockNow());
      cleanups.push(() => sub.remove());
    }
    return () => cleanups.forEach((c) => c());
  }, [enabled, lockOnHide]);

  // Other windows of the app follow a lock; this one tells them, and its message windows, about its state.
  useEffect(() => {
    if (!lockChannel) return;
    const onMessage = () => setLocked(true);
    lockChannel.addEventListener("message", onMessage);
    return () => lockChannel.removeEventListener("message", onMessage);
  }, []);
  const isLocked = enabled && locked;
  const wasUnlocked = useRef(false);
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined") return;
    window.mailUnlocked = ready && !isLocked;
    // Only a lock after use: a window that starts locked (a new tab) leaves the others alone.
    if (isLocked && wasUnlocked.current) lockChannel?.postMessage("lock");
    wasUnlocked.current = ready && !isLocked;
  }, [ready, isLocked]);

  const unlock = useCallback(
    async (password: string) => {
      await api.unlock(password);
      lastActive.current = Date.now();
      setLocked(false);
    },
    [api],
  );

  const value = useMemo<LockState>(
    () => ({
      ready,
      enabled,
      locked: enabled && locked,
      lock: () => enabled && setLocked(true),
      unlock,
      setEnabled: (on) => {
        setEnabledState(on);
        if (!on) setLocked(false);
      },
      unlockAfterReset: () => {
        lastActive.current = Date.now();
        setLocked(false);
      },
      autoLock,
      setAutoLock: (minutes) => {
        setAutoLockState(minutes);
        void saveJson(AUTO_LOCK_KEY, minutes);
      },
      lockOnHide,
      setLockOnHide: (on) => {
        setLockOnHideState(on);
        void saveJson(LOCK_ON_HIDE_KEY, on);
      },
    }),
    [ready, enabled, locked, unlock, autoLock, lockOnHide],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useLock(): LockState {
  const value = useContext(Context);
  if (!value) throw new Error("useLock must be used inside LockProvider");
  return value;
}
