// Windows Hello (face with the camera, fingerprint, or the Windows PIN) to unlock
// the app's screen lock. It runs through Windows PowerShell, which every Windows
// has, so the app needs no native module. The screen lock only hides mail on
// screen (nothing is encrypted with the password), so a yes from Windows Hello
// can simply end it on this device.
import { execFile } from "node:child_process";
import { join } from "node:path";
import type { BrowserWindow } from "electron";

const powershell = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

// Loads the WinRT types, and AsTask to wait for their async operations.
const PRELUDE = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${"`"}1' } | Select-Object -First 1
function Await($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  try { $task.Wait() } catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; Write-Output ("RESULT:Error 0x{0:X8} {1}" -f $e.HResult, $e.Message); exit 2 }
  Write-Output "RESULT:$($task.Result)"
}
`;

const AVAILABILITY = String.raw`${PRELUDE}
Await ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])
`;

/**
 * The prompt, owned by the app's window (IUserConsentVerifierInterop): it opens
 * on top of the app. The plain UserConsentVerifier.RequestVerificationAsync has
 * no window of its own here and can open behind the app.
 */
const verifyScript = (hwnd: bigint, message: string): string => String.raw`${PRELUDE}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MailHello {
  [ComImport, Guid("39E050C3-4E74-441A-8DC0-B81104DF949C"), InterfaceType(ComInterfaceType.InterfaceIsIInspectable)]
  private interface IUserConsentVerifierInterop {
    [PreserveSig] int RequestVerificationForWindowAsync(IntPtr appWindow, IntPtr message, [In] ref Guid riid, out IntPtr operation);
  }
  [DllImport("combase.dll", CharSet = CharSet.Unicode)] private static extern int WindowsCreateString(string s, int length, out IntPtr hstring);
  [DllImport("combase.dll")] private static extern int WindowsDeleteString(IntPtr hstring);
  [DllImport("combase.dll")] private static extern int RoGetActivationFactory(IntPtr classId, [In] ref Guid iid, out IntPtr factory);
  public static object Request(IntPtr hwnd, string message) {
    const string cls = "Windows.Security.Credentials.UI.UserConsentVerifier";
    IntPtr classId, text, factoryPtr, op;
    Marshal.ThrowExceptionForHR(WindowsCreateString(cls, cls.Length, out classId));
    Marshal.ThrowExceptionForHR(WindowsCreateString(message, message.Length, out text));
    try {
      Guid interopIid = typeof(IUserConsentVerifierInterop).GUID;
      Marshal.ThrowExceptionForHR(RoGetActivationFactory(classId, ref interopIid, out factoryPtr));
      var factory = (IUserConsentVerifierInterop)Marshal.GetObjectForIUnknown(factoryPtr);
      Marshal.Release(factoryPtr);
      // The IID of IAsyncOperation<UserConsentVerificationResult>.
      Guid opIid = new Guid("fd596ffd-2318-558f-9dbe-d21df43764a5");
      Marshal.ThrowExceptionForHR(factory.RequestVerificationForWindowAsync(hwnd, text, ref opIid, out op));
      object result = Marshal.GetObjectForIUnknown(op);
      Marshal.Release(op);
      return result;
    } finally {
      WindowsDeleteString(classId);
      WindowsDeleteString(text);
    }
  }
}
'@
Await ([MailHello]::Request([IntPtr]${hwnd.toString()}, '${message.replace(/'/g, "''")}')) ([Windows.Security.Credentials.UI.UserConsentVerificationResult])
`;

function run(script: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      powershell,
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
      { windowsHide: true, timeout: 5 * 60_000 },
      (error, stdout) => {
        // The answer is the line marked RESULT: (PowerShell can print other things around it).
        const out = /^RESULT:(.*)$/m.exec(stdout)?.[1]?.trim();
        resolve(out || `Error ${error?.message ?? "no answer"}`);
      },
    );
  });
}

let available: Promise<boolean> | null = null;

/** Windows Hello is set up on this computer (a camera, fingerprint reader or PIN). */
export function helloAvailable(): Promise<boolean> {
  if (process.platform !== "win32") return Promise.resolve(false);
  // Asked once per run; a failed check is asked again next time.
  available ??= run(AVAILABILITY).then((result) => {
    if (result !== "Available") available = null;
    return result === "Available";
  });
  return available;
}

let pending: Promise<string> | null = null;

/**
 * Shows the Windows Hello prompt over the window. Resolves with the result:
 * "Verified", "Canceled", "RetriesExhausted", "DeviceBusy"… or "Error …".
 * One prompt at a time: asking again while one is open gets the same answer.
 */
export function helloVerify(win: BrowserWindow, message: string): Promise<string> {
  if (process.platform !== "win32") return Promise.resolve("DeviceNotPresent");
  if (pending) return pending;
  const handle = win.getNativeWindowHandle();
  const hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0));
  pending = run(verifyScript(hwnd, message)).finally(() => (pending = null));
  return pending;
}
