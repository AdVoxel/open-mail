// Desktop shell: a native window around the shared Expo/gluestack UI.
// The UI talks to the mail server over HTTP; no mail code runs here.
import { app, BrowserWindow, ipcMain, Menu, nativeImage, net, Notification, protocol, shell, systemPreferences, Tray } from "electron";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { helloAvailable, helloVerify } from "./windowsHello.js";
import { mailAppStatus, mailtoIn, makeDefaultMailApp } from "./mailApp.js";

// The name in menus (About/Hide/Quit), the tray and window titles. The data folder
// keeps the package's name (@mail-app/desktop), where existing settings live.
const appName = "OpenMail";
const userData = app.getPath("userData");
app.setName(appName);
app.setPath("userData", userData);

// Dev: the Expo web dev server (npm run web). Packaged: the exported build in out/web.
const devUrl = process.env.MAIL_UI_URL ?? (app.isPackaged ? undefined : "http://localhost:8081");
const webRoot = join(import.meta.dirname, "../web");
// Windows and Linux need an icon for running windows as well as the packaged executable.
const desktopIcon = process.platform === "darwin" ? undefined : app.isPackaged
  ? join(process.resourcesPath, "icons", process.platform === "win32" ? "mail.ico" : "mail.png")
  : join(app.getAppPath(), "../mobile/assets", process.platform === "win32" ? "windows/email.ico" : "linux/email-512.png");
// Windows toasts don't show .ico images, so notifications get a PNG there.
const notificationIcon = process.platform !== "win32" ? desktopIcon : app.isPackaged
  ? join(process.resourcesPath, "icons", "mail.png")
  : join(app.getAppPath(), "../mobile/assets/windows/icon-256.png");
const activeNotifications = new Map<string, Notification>();
// The tray (Windows notification area, macOS menu bar, Linux): the app's icon with the unread count.
const trayIconPath = app.isPackaged
  ? join(process.resourcesPath, "icons", "tray.png")
  : join(app.getAppPath(), "../mobile/assets", process.platform === "win32" ? "windows/icon-32.png" : process.platform === "darwin" ? "apple/default.png" : "linux/email-32.png");
let tray: Tray | null = null;
let mainWindow: BrowserWindow | null = null;
// Windows rejects toast ids over 64 UTF-16 characters, and tags can be longer
// (they carry account and message ids), so the toast id is a fixed-length hash.
const notificationId = (tag: string): string => createHash("sha256").update(tag).digest("hex").slice(0, 32);

// A standard scheme gives the UI a stable origin, so its saved settings persist.
// Not "secure": the UI must be able to call an http:// server on your network.
protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, supportFetchAPI: true, corsEnabled: true } },
]);

function serveExportedUi(): void {
  protocol.handle("app", (request) => {
    const path = normalize(decodeURIComponent(new URL(request.url).pathname)).replace(/^([/\\])+/, "");
    const file = join(webRoot, path);
    // Unknown paths are app routes (single-page app): serve index.html.
    const target = file.startsWith(webRoot) && extname(file) && existsSync(file) ? file : join(webRoot, "index.html");
    return net.fetch(pathToFileURL(target).toString());
  });
}

// No File/View/Window menus. Windows and Linux get no menu bar at all.
// macOS always has a menu bar, so it keeps the app menu (About, Hide, Quit) and the
// Edit menu: Cmd+C/V/X/A/Z in text fields come from it. It has to stay visible,
// since macOS ignores the shortcuts of items in a hidden menu.
function setAppMenu(): void {
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: "appMenu" },
    { role: "editMenu" },
  ]));
}

/** Right-click in a text field: Cut, Copy, Paste and Select All. */
function textFieldMenu(win: BrowserWindow): void {
  win.webContents.on("context-menu", (_event, params) => {
    if (!params.isEditable) return;
    const can = params.editFlags;
    Menu.buildFromTemplate([
      { role: "undo", enabled: can.canUndo },
      { role: "redo", enabled: can.canRedo },
      { type: "separator" },
      { role: "cut", enabled: can.canCut },
      { role: "copy", enabled: can.canCopy },
      { role: "paste", enabled: can.canPaste },
      { type: "separator" },
      { role: "selectAll", enabled: can.canSelectAll },
    ]).popup({ window: win });
  });
}

function registerNotificationIpc(): void {
  ipcMain.handle("mail:notifications-supported", () => Notification.isSupported());
  ipcMain.on("mail:show-notification", (event, request: {
    title: string;
    body: string;
    tag: string;
    actions?: string[];
    mail?: { from: string; subject: string; preview: string };
  }) => {
    if (!BrowserWindow.fromWebContents(event.sender) || !Notification.isSupported()) return;
    activeNotifications.get(request.tag)?.close();
    // Buttons (Mark as read, Delete…) on Windows and macOS; Linux shows the notification without them.
    const actions = process.platform === "linux" ? [] : (request.actions ?? []).map((text) => ({ type: "button" as const, text }));
    // macOS has a subtitle line: sender, then subject, then the start of the text (as Apple Mail does).
    const mail = process.platform === "darwin" ? request.mail : undefined;
    const notification = new Notification({
      title: mail ? mail.from : request.title,
      subtitle: mail ? mail.subject : undefined,
      body: mail ? mail.preview : request.body,
      id: notificationId(request.tag),
      icon: notificationIcon,
      actions,
    });
    // A button does its job in the background: the window stays where it is.
    notification.on("action", (details) => {
      if (!event.sender.isDestroyed()) event.sender.send("mail:notification-action", request.tag, details.actionIndex);
    });
    activeNotifications.set(request.tag, notification);
    notification.on("click", () => {
      if (event.sender.isDestroyed()) return;
      // The page can't bring back a minimized window itself; Windows only flashes the taskbar.
      const win = BrowserWindow.fromWebContents(event.sender);
      if (win) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
      }
      event.sender.send("mail:notification-click", request.tag);
    });
    notification.on("close", () => {
      if (activeNotifications.get(request.tag) === notification) activeNotifications.delete(request.tag);
    });
    // The system refused it (notifications turned off for the app): the page tells the user.
    notification.on("failed", (_event, error) => {
      if (activeNotifications.get(request.tag) === notification) activeNotifications.delete(request.tag);
      if (!event.sender.isDestroyed()) event.sender.send("mail:notification-failed", request.tag, error);
    });
    notification.show();
  });
}

/** The plain tray icon, 16 points (32 pixels on high-DPI screens). */
function trayBaseIcon(): Electron.NativeImage {
  const image = nativeImage.createFromPath(trayIconPath);
  if (image.isEmpty()) return image;
  return nativeImage.createFromBuffer(image.resize({ width: 32, height: 32 }).toPNG(), { scaleFactor: 2 });
}

/** A 32-pixel PNG drawn by the page, shown at 16 points. */
function imageFromPage(dataUrl: string): Electron.NativeImage {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return nativeImage.createFromBuffer(Buffer.from(base64, "base64"), { scaleFactor: 2 });
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    void createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray(): void {
  const base = trayBaseIcon();
  tray = new Tray(base);
  tray.setToolTip(appName);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `Open ${appName}`, click: showMainWindow },
    { type: "separator" },
    { label: "Quit", role: "quit" },
  ]));
  // Windows and Linux: a click opens the app (macOS opens the menu instead).
  tray.on("click", () => {
    if (process.platform !== "darwin") showMainWindow();
  });
}

/** The unread count from the page: on the tray icon, the taskbar button (Windows) and the dock (macOS). */
function registerUnreadIpc(): void {
  ipcMain.handle("mail:tray-icon", () => trayBaseIcon().toDataURL());
  ipcMain.on("mail:set-unread", (event, count: number, images: { tray: string; overlay: string } | null) => {
    const label = count > 0 ? `${appName} — ${count} unread` : appName;
    if (tray && !tray.isDestroyed()) {
      // macOS writes the count next to the icon instead.
      tray.setImage(count > 0 && images && process.platform !== "darwin" ? imageFromPage(images.tray) : trayBaseIcon());
      tray.setToolTip(label);
      if (process.platform === "darwin") tray.setTitle(count > 0 ? String(count) : "");
    }
    const win = BrowserWindow.fromWebContents(event.sender);
    if (process.platform === "win32" && win) win.setOverlayIcon(count > 0 && images ? imageFromPage(images.overlay) : null, label);
    if (process.platform !== "win32") app.setBadgeCount(Math.max(0, count));
  });
}

/**
 * Unlocking the screen lock with what the computer offers: Windows Hello (face
 * with the camera, fingerprint, Windows PIN) or Touch ID on a Mac. The screen
 * lock only hides mail on screen, so a yes here can simply end it on this device.
 */
type BiometricKind = "windows-hello" | "touch-id";

async function biometricKind(): Promise<BiometricKind | null> {
  if (process.platform === "win32") return (await helloAvailable()) ? "windows-hello" : null;
  if (process.platform === "darwin") return systemPreferences.canPromptTouchID() ? "touch-id" : null;
  return null;
}

let touchIdPending: Promise<string> | null = null;

/** Touch ID: "Verified", "Canceled" or "Error …", like Windows Hello's answers. */
function touchIdVerify(): Promise<string> {
  // macOS shows: "OpenMail is trying to unlock your mail."
  touchIdPending ??= systemPreferences
    .promptTouchID("unlock your mail")
    .then(
      () => "Verified",
      // "Canceled by user", or the prompt's password button (the app's own password is the fallback).
      (e: Error) =>
        /cancel|fallback/i.test(e.message) ? "Canceled" : /lock(ed)? ?out|too many/i.test(e.message) ? "RetriesExhausted" : `Error ${e.message}`,
    )
    .finally(() => (touchIdPending = null));
  return touchIdPending;
}

function registerBiometricIpc(): void {
  ipcMain.handle("mail:biometric-kind", () => biometricKind().catch(() => null));
  ipcMain.handle("mail:biometric-verify", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return "Error no window";
    if (process.platform === "darwin") return touchIdVerify();
    if (process.platform === "win32") return helloVerify(win, "Unlock Mail");
    return "DeviceNotPresent";
  });
}

async function waitFor(url: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

const webPreferences: Electron.WebPreferences = {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  preload: join(import.meta.dirname, "../preload/index.cjs"),
};

/** The app's own pages (a message opened in a new window), not links in emails. */
const isAppUrl = (url: string): boolean => url.startsWith("app://") || Boolean(devUrl && url.startsWith(devUrl));

/** What every window of the app does: the main one and the messages opened in their own. */
function setUpWindow(win: BrowserWindow): void {
  // The UI locks itself (when the screen lock is on) as soon as the window is put away.
  const hidden = () => {
    if (!win.webContents.isDestroyed()) win.webContents.send("mail:window-hidden");
  };
  win.on("minimize", hidden);
  win.on("hide", hidden);
  textFieldMenu(win);

  // "Open in new window" opens an app window; links in emails open in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: { minWidth: 520, minHeight: 420, title: appName, icon: desktopIcon, backgroundColor: "#ffffff", webPreferences },
      };
    }
    if (/^https?:|^mailto:/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("did-create-window", (child) => setUpWindow(child));
  win.webContents.on("will-navigate", (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
      if (/^https?:|^mailto:/.test(url)) void shell.openExternal(url);
    }
  });
}

async function createWindow(): Promise<void> {
  const win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 760,
    minHeight: 520,
    title: appName,
    icon: desktopIcon,
    backgroundColor: "#ffffff",
    webPreferences,
  });

  mainWindow = win;
  win.webContents.on("destroyed", () => activeNotifications.clear());
  setUpWindow(win);

  if (devUrl) {
    await waitFor(devUrl);
    await win.loadURL(devUrl);
  } else {
    await win.loadURL("app://mail/");
  }

}

// Email links (mailto:) open a new message. The page asks for them once it can show one
// (connected); links that come before that wait here.
const pendingMailto: string[] = [];
let mailtoPage: Electron.WebContents | null = null;

function openMailto(url: string): void {
  if (mailtoPage && !mailtoPage.isDestroyed()) mailtoPage.send("mail:mailto", url);
  else pendingMailto.push(url);
  if (app.isReady()) showMainWindow();
}

function registerMailtoIpc(): void {
  ipcMain.handle("mail:mailto-ready", (event) => {
    mailtoPage = event.sender;
    return pendingMailto.splice(0);
  });
  ipcMain.on("mail:mailto-off", (event) => {
    if (mailtoPage === event.sender) mailtoPage = null;
  });
  ipcMain.handle("mail:mail-app-status", () => mailAppStatus());
  ipcMain.handle("mail:make-default-mail-app", () => makeDefaultMailApp());
}

// One running app. Opening it again shows its window; on Windows and Linux an email link
// starts the app with the link as an argument, which goes to the running one.
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
app.on("second-instance", (_event, argv) => {
  const url = mailtoIn(argv);
  if (url) openMailto(url);
  else if (app.isReady()) showMainWindow();
});
const launchMailto = mailtoIn(process.argv);
if (launchMailto) pendingMailto.push(launchMailto);
// macOS hands links to the running app, also the one it starts for them.
app.on("open-url", (event, url) => {
  if (!/^mailto:/i.test(url)) return;
  event.preventDefault();
  openMailto(url);
});

// Windows shows notifications only for an app with an id (the same as the installer's appId).
app.setAppUserModelId("com.openmail.desktop");

app.whenReady().then(() => {
  if (!primaryInstance) return;
  setAppMenu();
  registerMailtoIpc();
  registerNotificationIpc();
  registerUnreadIpc();
  registerBiometricIpc();
  createTray();
  if (!devUrl) serveExportedUi();
  void createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
