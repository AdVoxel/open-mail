// Read receipts for mail you receive (RFC 8098, Message Disposition Notifications).
// A sender asks for one with the Disposition-Notification-To header; the receipt is a
// multipart/report email back to that address. Whether a message's request was answered
// (sent or declined) is kept on the message as the $MDNSent keyword (RFC 3503), which
// Thunderbird and other apps read too, so nobody is asked twice.
import { randomUUID } from "node:crypto";
import MimeNode from "nodemailer/lib/mime-node";
import type { AddressObject, ParsedMail } from "mailparser";

/** The account answering: its address, and the name it sends as. */
type Sender = { address: string; name?: string };

export const RECEIPT_KEYWORD = "$MDNSent";

/** Where the sender wants the receipt, if the message asks for one. */
export function receiptAddress(parsed: ParsedMail): string | undefined {
  const value = parsed.headers.get("disposition-notification-to") as AddressObject | string | undefined;
  if (!value) return undefined;
  if (typeof value === "string") return value.match(/[^\s<>,;"]+@[^\s<>,;"]+/)?.[0];
  return value.value?.find((a) => a.address)?.address || undefined;
}

/** The receipt for `original`, from `account` to `to`, as it goes out (MIME). */
export async function buildReadReceipt(account: Sender, original: ParsedMail, to: string): Promise<{ raw: Buffer; envelope: { from: string; to: string } }> {
  const subject = original.subject ?? "";
  const shownAt = new Date();
  const domain = account.address.split("@")[1] ?? "localhost";

  const root = new MimeNode("multipart/report; report-type=disposition-notification");
  root.setHeader({
    From: account.name ? `"${account.name.replace(/["\\]/g, "")}" <${account.address}>` : account.address,
    To: to,
    Subject: `Read: ${subject}`.trim(),
    Date: shownAt.toUTCString().replace("GMT", "+0000"),
    "Message-ID": `<${randomUUID()}@${domain}>`,
    "Auto-Submitted": "auto-replied",
  });
  if (original.messageId) {
    root.setHeader("In-Reply-To", original.messageId);
    root.setHeader("References", original.messageId);
  }

  root
    .createChild("text/plain; charset=utf-8")
    .setContent(
      `This is a read receipt for the message you sent to ${account.address}` +
        (subject ? ` with the subject "${subject}"` : "") +
        `.\r\n\r\nIt was displayed on ${shownAt.toUTCString()}. This only means the message was shown on the recipient's screen; it doesn't mean it was read or understood.\r\n`,
    );

  const report = [
    "Reporting-UA: OpenMail",
    `Final-Recipient: rfc822;${account.address}`,
    original.messageId ? `Original-Message-ID: ${original.messageId}` : null,
    "Disposition: manual-action/MDN-sent-manually; displayed",
  ]
    .filter(Boolean)
    .join("\r\n");
  root.createChild("message/disposition-notification").setHeader("Content-Transfer-Encoding", "7bit").setContent(`${report}\r\n`);

  return { raw: await root.build(), envelope: { from: account.address, to } };
}
