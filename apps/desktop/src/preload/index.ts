import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("mailDesktopNotifications", {
  isSupported: (): Promise<boolean> => ipcRenderer.invoke("mail:notifications-supported"),
  /** Actions: button labels (Windows and macOS); a press is reported to onAction. */
  show: (title: string, body: string, tag: string, actions?: string[]): void => {
    ipcRenderer.send("mail:show-notification", { title, body, tag, actions });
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
});

contextBridge.exposeInMainWorld("mailDesktopWindow", {
  /** Called when the window is minimized or hidden (macOS Cmd+H). */
  onHidden: (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on("mail:window-hidden", listener);
    return () => ipcRenderer.removeListener("mail:window-hidden", listener);
  },
});
