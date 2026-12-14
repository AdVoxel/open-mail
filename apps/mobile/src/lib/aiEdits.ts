// Puts an AI result into the email itself: only the words change, the HTML
// (formatting, links, quoted message) stays. Changed words are marked until
// you keep or undo them, right there in the text (see RichEditor.web).
import { draftToHtml, stripQuote, type AiTextError } from "@mail-app/api-client";

/**
 * Marks a change in the editor; removed again before anything is saved or sent.
 * Its value is "fix" (a correction: data-ai-was holds the words it replaced,
 * data-ai-reason why) or "rewrite" (improved or translated words).
 */
export const AI_MARK = "data-ai-change";
const MARK = AI_MARK;

export interface Body {
  html: string | null;
  text: string;
}

/** The body split into what you wrote and what follows it (the quoted message). */
function split(body: Body) {
  const own = stripQuote(body.html, body.text);
  const quoteAt = body.html?.indexOf('<div class="quoted"') ?? -1;
  return {
    own,
    textTail: body.text.slice(own.text.length),
    htmlTail: body.html && quoteAt !== -1 ? `<div><br></div>${body.html.slice(quoteAt)}` : "",
  };
}

/** What you wrote, without the quoted message: what's sent to the AI. */
export function ownText(body: Body): string {
  return stripQuote(body.html, body.text).text;
}

function container(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
}

function textNodes(root: Node): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
  return nodes;
}

function mark(value: string, fix?: AiTextError): HTMLElement {
  const span = document.createElement("span");
  span.setAttribute(MARK, fix ? "fix" : "rewrite");
  if (fix) {
    span.setAttribute("data-ai-was", fix.original);
    if (fix.reason) span.setAttribute("data-ai-reason", fix.reason);
  }
  span.textContent = value;
  return span;
}

/**
 * Corrections, each put in place of the mistake inside the text it's in, in
 * order. Returns the new body and how many could be applied (a mistake that
 * spans two formats, e.g. half in bold, is left as it is).
 */
export function applyFixes(body: Body, errors: AiTextError[]): { body: Body; applied: number } {
  const { own, textTail, htmlTail } = split(body);
  let applied = 0;

  // Plain text (phones; also the text part on web).
  let text = own.text;
  let at = 0;
  for (const e of errors) {
    const found = text.indexOf(e.original, at);
    if (found === -1) continue;
    text = text.slice(0, found) + e.correction + text.slice(found + e.original.length);
    at = found + e.correction.length;
    if (body.html === null) applied++;
  }
  if (body.html === null) return { body: { html: null, text: text + textTail }, applied };

  const root = container(own.html ?? "");
  let nodes = textNodes(root);
  let nodeIndex = 0;
  let offset = 0;
  for (const e of errors) {
    if (!e.original) continue;
    for (let i = nodeIndex; i < nodes.length; i++) {
      const node = nodes[i]!;
      const found = node.data.indexOf(e.original, i === nodeIndex ? offset : 0);
      if (found === -1) continue;
      const after = node.splitText(found);
      const rest = after.splitText(e.original.length);
      after.replaceWith(mark(e.correction, e));
      applied++;
      // Carry on in what follows the correction.
      nodes = textNodes(root);
      nodeIndex = nodes.indexOf(rest);
      offset = 0;
      break;
    }
  }
  return { body: { html: root.innerHTML + htmlTail, text: text + textTail }, applied };
}

/**
 * A rewritten text (improved or translated). On web/desktop each paragraph's
 * words are replaced inside its own element, keeping its formatting, when the
 * paragraphs line up; otherwise it becomes plain paragraphs.
 */
export function applyRewrite(body: Body, next: string): Body {
  const { own, textTail, htmlTail } = split(body);
  const nextText = next.replace(/\r\n/g, "\n").trim();
  if (body.html === null) return { html: null, text: nextText + textTail };

  const root = container(own.html ?? "");
  const blocks = [...root.querySelectorAll<HTMLElement>("div, p, li, h1, h2, h3, h4, h5, h6, blockquote")].filter(
    // Innermost blocks with words in them: one per paragraph.
    (el) => el.textContent!.trim() && !el.querySelector("div, p, li, h1, h2, h3, h4, h5, h6, blockquote"),
  );
  const lines = nextText.split("\n").filter((l) => l.trim());
  const loose = textNodes(root).some((n) => n.data.trim() && !blocks.some((b) => b.contains(n)));

  if (!blocks.length || loose || blocks.length !== lines.length) {
    const fresh = container(draftToHtml(nextText));
    for (const node of textNodes(fresh)) if (node.data.trim()) node.replaceWith(mark(node.data));
    return { html: fresh.innerHTML + htmlTail, text: nextText + textTail };
  }
  blocks.forEach((block, i) => {
    const words = textNodes(block).filter((n) => n.data.trim());
    // The first piece of text takes the new words (keeping its bold, link…); the others empty out.
    words.forEach((n, j) => (j === 0 ? n.replaceWith(mark(lines[i]!.trim())) : n.remove()));
    // Bold, links… left with no words in them.
    [...block.querySelectorAll("*")]
      .reverse()
      .forEach((el) => !el.textContent && !el.matches("br, img") && !el.querySelector("br, img") && el.remove());
  });
  return { html: root.innerHTML + htmlTail, text: nextText + textTail };
}

/** The body without the change marks (what's kept, saved and sent). */
export function unmark(html: string | null): string | null {
  if (!html || !html.includes(MARK)) return html;
  const root = container(html);
  root.querySelectorAll(`[${MARK}]`).forEach((el) => el.replaceWith(...el.childNodes));
  root.normalize();
  return root.innerHTML;
}

// ---- Deciding in the editor (web/desktop, see AiInText.web)

/** The AI changes in `root`, in document order (only the corrections with `onlyFixes`). */
export function aiMarks(root: HTMLElement, onlyFixes = false): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(onlyFixes ? `[${MARK}="fix"]` : `[${MARK}]`)];
}

/** Keeps a change: its words stay, the highlight goes. */
export function keepMark(mark: HTMLElement) {
  mark.replaceWith(...mark.childNodes);
}

/** Undoes a correction: the words it replaced come back. */
export function undoFix(mark: HTMLElement) {
  mark.replaceWith(mark.getAttribute("data-ai-was") ?? "");
}

/**
 * Keeps every change in `root` without moving the cursor (moving a text node
 * out of its mark would otherwise reset a selection inside it).
 */
export function keepAll(root: HTMLElement) {
  const selection = window.getSelection();
  const saved =
    selection && selection.rangeCount && root.contains(selection.anchorNode)
      ? [selection.anchorNode!, selection.anchorOffset, selection.focusNode!, selection.focusOffset] as const
      : null;
  aiMarks(root).forEach(keepMark);
  if (saved && root.contains(saved[0]) && root.contains(saved[2])) selection!.setBaseAndExtent(...saved);
}
