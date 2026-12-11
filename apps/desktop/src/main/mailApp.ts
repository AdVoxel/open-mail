// OpenMail as the system's mail app: email links (mailto:) clicked anywhere open a new message here.
//   macOS:   the app declares mailto in its Info.plist (package.json "protocols"); making it the
//            default is one call.
//   Windows: the installer registers it as a mail app (installer/mailto.nsh). Windows lets only
//            the user choose the default, in Settings → Default apps, which the button opens.
//   Linux:   the .deb's desktop entry declares mailto (package.json "protocols"); xdg-mime makes
//            it the default. An AppImage has no installed desktop entry, so it can't be chosen.
import { app, shell } from "electron";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";

/** The desktop entry the .deb installs (named after linux.executableName). */
const linuxDesktopFile = "open-mail.desktop";
/** The names installer/mailto.nsh registers. */
const windowsProgId = "OpenMail.mailto";
const windowsRegisteredApp = "OpenMail";

export type MailAppStatus = {
  isDefault: boolean;
  /** Windows: the user picks the default in Settings, which makeDefaultMailApp opens. */
  viaSettings: boolean;
};

function run(command: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(command, args, { windowsHide: true, timeout: 5000 }, (error, stdout) => resolve(error ? null : stdout));
  });
}

/** Whether OpenMail opens email links; null where it can't be the mail app (development, AppImage). */
export async function mailAppStatus(): Promise<MailAppStatus | null> {
  // In development the registered app would be Electron itself.
  if (!app.isPackaged) return null;
  if (process.platform === "darwin") return { isDefault: app.isDefaultProtocolClient("mailto"), viaSettings: false };
  if (process.platform === "win32") {
    // Newer Windows 11 builds keep the choice in UserChoiceLatest, older ones in UserChoice.
    for (const key of ["UserChoiceLatest", "UserChoice"]) {
      const out = await run("reg", ["query", `HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\mailto\\${key}`, "/v", "ProgId"]);
      const progId = out?.match(/ProgId\s+REG_SZ\s+(\S+)/i)?.[1];
      if (progId) return { isDefault: progId.toLowerCase() === windowsProgId.toLowerCase(), viaSettings: true };
    }
    return { isDefault: false, viaSettings: true };
  }
  if (process.env.APPIMAGE || !existsSync(`/usr/share/applications/${linuxDesktopFile}`)) return null;
  const current = await run("xdg-mime", ["query", "default", "x-scheme-handler/mailto"]);
  if (current === null) return null;
  return { isDefault: current.trim() === linuxDesktopFile, viaSettings: false };
}

export async function makeDefaultMailApp(): Promise<void> {
  if (!app.isPackaged) return;
  if (process.platform === "darwin") app.setAsDefaultProtocolClient("mailto");
  else if (process.platform === "win32") await shell.openExternal(`ms-settings:defaultapps?registeredAppUser=${windowsRegisteredApp}`);
  else await run("xdg-mime", ["default", linuxDesktopFile, "x-scheme-handler/mailto"]);
}

/** The email link among a program's arguments (Windows and Linux start the app with it). */
export const mailtoIn = (argv: string[]): string | undefined => argv.find((arg) => /^mailto:/i.test(arg));
