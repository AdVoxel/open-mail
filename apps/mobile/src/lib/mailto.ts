import { useEffect } from "react";
import { Platform } from "react-native";
import { router } from "expo-router";

export type MailtoFields = { to: string; cc: string; bcc: string; subject: string; body: string };

const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/**
 * An email link: mailto:a@x.com,b@y.com?cc=…&bcc=…&subject=…&body=… (RFC 6068).
 * "+" stays a plus (it's part of addresses), unlike in web forms.
 */
export function parseMailto(url: string): MailtoFields | null {
  if (!/^mailto:/i.test(url)) return null;
  const rest = url.slice("mailto:".length);
  const q = rest.indexOf("?");
  const recipients = { to: [] as string[], cc: [] as string[], bcc: [] as string[] };
  let subject = "";
  let body = "";
  const path = decode(q < 0 ? rest : rest.slice(0, q)).trim();
  if (path) recipients.to.push(path);
  if (q >= 0) {
    for (const pair of rest.slice(q + 1).split("&")) {
      const eq = pair.indexOf("=");
      const key = decode(eq < 0 ? pair : pair.slice(0, eq)).toLowerCase();
      const value = eq < 0 ? "" : decode(pair.slice(eq + 1));
      if (!value.trim()) continue;
      if (key === "to" || key === "cc" || key === "bcc") recipients[key].push(value.trim());
      else if (key === "subject" && !subject) subject = value;
      else if (key === "body" && !body) body = value.replace(/\r\n?/g, "\n");
    }
  }
  const join = (list: string[]) => list.join(", ");
  return { to: join(recipients.to), cc: join(recipients.cc), bcc: join(recipients.bcc), subject, body };
}

/** Desktop app: an email link opened with the app starts a new message with what it gives. */
export function useMailtoLinks(): void {
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const desktop = window.mailDesktopWindow;
    if (!desktop?.onMailto) return;
    return desktop.onMailto((url) => {
      const fields = parseMailto(url);
      if (!fields) return;
      const params = Object.fromEntries(Object.entries(fields).filter(([, value]) => value));
      router.push({ pathname: "/compose", params: { mode: "new", ...params } });
    });
  }, []);
}
