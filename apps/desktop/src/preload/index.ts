import { contextBridge, ipcRenderer } from "electron";

interface NotificationMail {
  from: string;
  subject: string;
  preview: string;
}

contextBridge.exposeInMainWorld("mailDesktopNotifications", {
  isSupported: (): Promise<boolean> => ipcRenderer.invoke("mail:notifications-supported"),
  /**
   * Actions: button labels (Windows and macOS); a press is reported to onAction.
   * Mail: a new message's parts, laid out as sender, subject and text on macOS.
   */
  show: (title: string, body: string, tag: string, actions?: string[], mail?: NotificationMail): void => {
    ipcRenderer.send("mail:show-notification", { title, body, tag, actions, mail });
  },
  onAction: (callback: (tag: string, index: number) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, tag: string, index: number) => callback(tag, index);
    ipcRenderer.on("mail:notification-action", listener);
    return () => ipcRenderer.removeListener("mail:notification-action", listener);
  },
  onClick: (callback: (tag: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, tag: string) => callback(tag);
    ipcRenderer.on("mail:notification-click", listener);
    return () => ipcRenderer.removeListener("mail:notification-click", listener);
  },
  /** The system refused a notification (turned off for the app): its tag and the error. */
  onFailed: (callback: (tag: string, error: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, tag: string, error: string) => callback(tag, error);
    ipcRenderer.on("mail:notification-failed", listener);
    return () => ipcRenderer.removeListener("mail:notification-failed", listener);
  },
});

contextBridge.exposeInMainWorld("mailDesktopWindow", {
  /** The plain tray icon (PNG data URL), to draw the unread count on. */
  trayIcon: (): Promise<string> => ipcRenderer.invoke("mail:tray-icon"),
  /** The unread count, with 32-pixel images of it for the tray and the taskbar button; null images for 0. */
  setUnread: (count: number, images: { tray: string; overlay: string } | null): void => {
    ipcRenderer.send("mail:set-unread", count, images);
  },
  /** Called when the window is minimized or hidden (macOS Cmd+H). */
  onHidden: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on("mail:window-hidden", listener);
    return () => ipcRenderer.removeListener("mail:window-hidden", listener);
  },
  /** Email links (mailto:) opened with the app; links that came while nobody listened arrive first. */
  onMailto: (callback: (url: string) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, url: string) => callback(url);
    ipcRenderer.on("mail:mailto", listener);
    void ipcRenderer.invoke("mail:mailto-ready").then((urls: string[]) => urls.forEach(callback));
    return () => {
      ipcRenderer.removeListener("mail:mailto", listener);
      ipcRenderer.send("mail:mailto-off");
    };
  },
  /** Whether the app opens email links; null where it can't (development, AppImage). */
  mailAppStatus: (): Promise<{ isDefault: boolean; viaSettings: boolean } | null> => ipcRenderer.invoke("mail:mail-app-status"),
  /** macOS and Linux: makes it the default. Windows: opens Settings → Default apps at OpenMail. */
  makeDefaultMailApp: (): Promise<void> => ipcRenderer.invoke("mail:make-default-mail-app"),
});

contextBridge.exposeInMainWorld("mailDesktopBiometric", {
  /** What can unlock the app here: Windows Hello, Touch ID, or nothing (null). */
  kind: (): Promise<"windows-hello" | "touch-id" | null> => ipcRenderer.invoke("mail:biometric-kind"),
  /** Shows the system prompt: "Verified", "Canceled", … or "Error …". */
  verify: (): Promise<string> => ipcRenderer.invoke("mail:biometric-verify"),
});
