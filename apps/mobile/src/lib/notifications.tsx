import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import { router } from "expo-router";
import { displayName, messageKey, type CalendarEvent, type EventReminder, type NewMail } from "@mail-app/api-client";
import { useNotify } from "@/src/components/kit";
import { dayStart, eventKey, formatEventTime, openedEvents } from "./calendarDates";
import { useApi } from "./connection";
import { useLock } from "./lock";
import { useMail } from "./mail";
import { isPopout } from "./popout";
import { loadJson, saveJson } from "./storage";
import { useMessageActions } from "./useMessageActions";

const STORAGE_KEY = "mail.notifications";
const ALERTS_KEY = "mail.eventAlerts";

/** "In 15 min", "In 2 h", "Now"… until the event starts. */
function untilStart(event: CalendarEvent): string {
  const start = event.allDay ? dayStart(event.start).getTime() : Date.parse(event.start);
  const minutes = Math.round((start - Date.now()) / 60_000);
  if (minutes <= 0) return "Now";
  if (minutes < 60) return `In ${minutes} min`;
  if (minutes < 24 * 60) return `In ${Math.round(minutes / 60)} h`;
  const days = Math.round(minutes / (24 * 60));
  return days === 1 ? "Tomorrow" : `In ${days} days`;
}

function openEvent(event: CalendarEvent) {
  const key = eventKey(event);
  openedEvents.set(key, event);
  router.push({ pathname: "/event", params: { key } });
}

declare global {
  interface Window {
    mailDesktopNotifications?: {
      isSupported: () => Promise<boolean>;
      /** Mail: older desktop apps ignore it and show title and body. */
      show: (title: string, body: string, tag: string, actions?: string[], mail?: NotificationMail) => void;
      onClick: (callback: (tag: string) => void) => () => void;
      /** Older desktop apps lack it: their notifications have no buttons. */
      onAction?: (callback: (tag: string, index: number) => void) => () => void;
      /** Older desktop apps lack it: a refused notification goes unnoticed. */
      onFailed?: (callback: (tag: string, error: string) => void) => () => void;
    };
  }
}

/** Browser notifications on web, native Electron notifications on desktop. */
const browserNotificationsSupported = Platform.OS === "web" && typeof window !== "undefined" && "Notification" in window;
export const notificationsSupported = Platform.OS === "web" && typeof window !== "undefined" &&
  (browserNotificationsSupported || Boolean(window.mailDesktopNotifications));

export type NotificationPermissionState = NotificationPermission | "unsupported";

interface NotificationsState {
  supported: boolean;
  /** The user turned them on on this device (and the system allows them). */
  enabled: boolean;
  permission: NotificationPermissionState;
  /** Turning on asks the system for permission the first time. Resolves the resulting permission. */
  setEnabled: (on: boolean) => Promise<NotificationPermissionState>;
  /** Shows a sample notification. */
  test: () => void;
  /** Calendar alerts: an in-app notice, plus a system notification when those are on. */
  eventAlerts: boolean;
  setEventAlerts: (on: boolean) => void;
}

const Context = createContext<NotificationsState | null>(null);

const TEST_TAG = "mail-test";

/** Where this computer's system turns notifications on for the app. */
function blockedNotificationsHint(): string {
  const platform = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (/Mac/i.test(platform)) return "Turn them on in System Settings → Notifications → OpenMail.";
  if (/Windows/i.test(platform)) return "Turn them on in Settings → System → Notifications → OpenMail.";
  return "Turn them on for OpenMail in your desktop's notification settings.";
}

const desktopClickHandlers = new Map<string, () => void>();
let removeDesktopClickListener: (() => void) | undefined;
const desktopActionHandlers = new Map<string, NotificationAction[]>();
let removeDesktopActionListener: (() => void) | undefined;

/** A new message's parts: macOS shows them as title, subtitle and text. */
interface NotificationMail {
  from: string;
  subject: string;
  preview: string;
}

/** A button on a desktop notification (Windows and macOS). */
interface NotificationAction {
  label: string;
  run: () => void;
}

function show(title: string, body: string, tag: string, onClick?: () => void, actions: NotificationAction[] = [], mail?: NotificationMail) {
  const desktop = window.mailDesktopNotifications;
  if (desktop) {
    if (onClick) {
      desktopClickHandlers.set(tag, onClick);
      removeDesktopClickListener ??= desktop.onClick((clickedTag) => {
        window.focus();
        const callback = desktopClickHandlers.get(clickedTag);
        desktopClickHandlers.delete(clickedTag);
        desktopActionHandlers.delete(clickedTag);
        callback?.();
      });
    }
    const withButtons = actions.length > 0 && Boolean(desktop.onAction);
    if (withButtons) {
      desktopActionHandlers.set(tag, actions);
      removeDesktopActionListener ??= desktop.onAction!((actedTag, index) => {
        const handlers = desktopActionHandlers.get(actedTag);
        desktopActionHandlers.delete(actedTag);
        desktopClickHandlers.delete(actedTag);
        handlers?.[index]?.run();
      });
    }
    desktop.show(title, body, tag, withButtons ? actions.map((a) => a.label) : undefined, mail);
    return;
  }
  const notification = new Notification(title, { body, tag });
  notification.onclick = () => {
    window.focus();
    notification.close();
    onClick?.();
  };
}

/**
 * Listens to the server for new mail: refreshes the list when it concerns the
 * mailbox on screen, and shows a system notification when they're on.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const { refresh, mailbox, updateMessage, removeMessage } = useMail();
  const { locked } = useLock();
  const notify = useNotify();
  const [eventAlerts, setEventAlertsState] = useState(true);
  const [enabled, setEnabledState] = useState(false);
  const [permission, setPermission] = useState<NotificationPermissionState>(
    browserNotificationsSupported ? Notification.permission : notificationsSupported ? "granted" : "unsupported",
  );

  useEffect(() => {
    void loadJson<boolean>(STORAGE_KEY).then((saved) => saved !== null && setEnabledState(saved));
    void loadJson<boolean>(ALERTS_KEY).then((saved) => saved !== null && setEventAlertsState(saved));
  }, []);

  // The stream outlives renders; it reads the latest values from here.
  // The notification's buttons, done in the background (the window isn't brought up).
  type Ref = NewMail["message"];
  const markRead = (m: Ref) => {
    const key = messageKey(m);
    updateMessage(key, { seen: true });
    api.setFlags(m.accountId, m.folder, m.uid, { seen: true }).catch((e: Error) => {
      updateMessage(key, { seen: false });
      notify("Couldn't mark as read", e.message, "error");
    });
  };
  const remove = (m: Ref) => {
    api.remove(m.accountId, m.folder, m.uid).then(
      () => removeMessage(messageKey(m)),
      (e: Error) => notify("Couldn't delete", e.message, "error"),
    );
  };

  // Spam: to the spam folder, and the sender is blocked from then on (Undo in the app takes both back).
  const actions = useMessageActions();
  const spam = (m: Ref) => void actions.reportSpam([m], { kind: "sender" });

  const latest = useRef({ enabled, refresh, mailbox, locked, eventAlerts, notify, markRead, remove, spam });
  latest.current = { enabled, refresh, mailbox, locked, eventAlerts, notify, markRead, remove, spam };

  useEffect(() => {
    if (!notificationsSupported) return; // needs a streaming fetch, which phones' fetch lacks
    if (isPopout) return; // the main window listens; a message's own window would notify twice
    const controller = new AbortController();
    const onMail = ({ message, preview }: NewMail) => {
      const { enabled, refresh, mailbox, locked } = latest.current;
      const inboxShown = mailbox.folder.toUpperCase() === "INBOX" && (mailbox.accountId === null || mailbox.accountId === message.accountId);
      if (inboxShown) {
        void refresh();
      }
      if (!enabled || (!window.mailDesktopNotifications && Notification.permission !== "granted")) return;
      // While locked, nothing about the message shows outside the app.
      if (locked) return show("New mail", "Unlock Mail to read it.", "mail-locked");
      const from = displayName(message.from);
      show(
        message.subject || "(no subject)",
        preview ? `${from}: ${preview}` : from,
        `${message.accountId}:${message.uid}`,
        () => router.push({ pathname: "/message", params: { accountId: message.accountId, folder: message.folder, uid: String(message.uid) } }),
        [
          { label: "Mark as read", run: () => latest.current.markRead(message) },
          { label: "Delete", run: () => latest.current.remove(message) },
          { label: "Spam", run: () => latest.current.spam(message) },
        ],
        { from, subject: message.subject || "(no subject)", preview },
      );
    };
    const onReminder = ({ event }: EventReminder) => {
      const { enabled, locked, eventAlerts, notify } = latest.current;
      if (!eventAlerts) return;
      const details = [untilStart(event), formatEventTime(event), event.location].filter(Boolean).join(" · ");
      if (!locked) notify(event.title, details, "info", { duration: 15_000, action: { label: "Open", onPress: () => openEvent(event) } });
      if (!enabled || (!window.mailDesktopNotifications && Notification.permission !== "granted")) return;
      if (locked) return show("Calendar alert", "Unlock Mail to see it.", "event-locked");
      show(event.title, details, `event:${eventKey(event)}`, () => openEvent(event));
    };
    void (async () => {
      for (let attempt = 0; !controller.signal.aborted; attempt++) {
        try {
          await api.watchNewMail(onMail, controller.signal, onReminder);
          attempt = 0; // it was connected: reconnect quickly
        } catch {
          // Server down, offline or too old for /api/events: try again later.
        }
        if (controller.signal.aborted) return;
        await new Promise((r) => setTimeout(r, Math.min(60_000, 2_000 * 2 ** attempt)));
      }
    })();
    return () => controller.abort();
  }, [api]);

  const setEnabled = useCallback(async (on: boolean): Promise<NotificationPermissionState> => {
    if (!notificationsSupported) return "unsupported";
    if (window.mailDesktopNotifications) {
      const current = await window.mailDesktopNotifications.isSupported() ? "granted" : "denied";
      setPermission(current);
      const next = on && current === "granted";
      setEnabledState(next);
      void saveJson(STORAGE_KEY, next);
      return current;
    }
    let current = Notification.permission;
    if (on && current === "default") current = await Notification.requestPermission();
    setPermission(current);
    const next = on && current === "granted";
    setEnabledState(next);
    void saveJson(STORAGE_KEY, next);
    return current;
  }, []);

  const test = useCallback(() => {
    if (typeof window === "undefined") return;
    const desktop = window.mailDesktopNotifications;
    if (!desktop && !(browserNotificationsSupported && Notification.permission === "granted")) return;
    // Desktop: the system can refuse it (notifications turned off for OpenMail); say where to turn them on.
    if (desktop?.onFailed) {
      const off = desktop.onFailed((tag) => {
        if (tag !== TEST_TAG) return;
        off();
        clearTimeout(timer);
        notify("Notifications are blocked for OpenMail", blockedNotificationsHint(), "error", { duration: 15_000 });
      });
      const timer = setTimeout(off, 10_000);
    }
    show("Notifications are on", "New mail will show up like this.", TEST_TAG);
  }, [notify]);

  const setEventAlerts = useCallback((on: boolean) => {
    setEventAlertsState(on);
    void saveJson(ALERTS_KEY, on);
  }, []);

  const value = useMemo(
    () => ({ supported: notificationsSupported, enabled: enabled && permission === "granted", permission, setEnabled, test, eventAlerts, setEventAlerts }),
    [enabled, permission, setEnabled, test, eventAlerts, setEventAlerts],
  );
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useNotifications(): NotificationsState {
  const value = useContext(Context);
  if (!value) throw new Error("useNotifications must be used inside NotificationsProvider");
  return value;
}
