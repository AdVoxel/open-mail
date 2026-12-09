// Keyless web search: asks several engines' HTML result pages and picks out the
// titles, links and snippets. Every engine is tried on its own and failures are
// ignored, so a bot check on one engine doesn't empty the whole search. Which
// engines answer depends on where the server runs; Bing is the most dependable.
import type { ContactHit } from "./types.js";

const UA = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";
const TIMEOUT_MS = 12_000;
/** Results kept from one search at most, in engine order. */
const MAX_HITS = 30;

export interface WebSearchResult {
  hits: ContactHit[];
  /** Engines that contributed at least one hit, in the order they were asked. */
  sources: string[];
}

interface Engine {
  name: string;
  search: (query: string) => Promise<ContactHit[]>;
}

/** Runs every engine in parallel and joins the results, first engine first. */
export async function webSearch(query: string, maxHits = MAX_HITS): Promise<WebSearchResult> {
  const settled = await Promise.allSettled(ENGINES.map(async (engine) => ({ name: engine.name, hits: await engine.search(query) })));
  const hits: ContactHit[] = [];
  const sources: string[] = [];
  const seen = new Set<string>();
  for (const result of settled) {
    if (result.status !== "fulfilled") continue;
    let contributed = false;
    for (const hit of result.value.hits) {
      if (!/^https?:\/\//i.test(hit.url)) continue;
      const key = normalizeUrl(hit.url);
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({ ...hit, url: hit.url });
      contributed = true;
      if (hits.length >= maxHits) break;
    }
    if (contributed) sources.push(result.value.name);
    if (hits.length >= maxHits) break;
  }
  return { hits, sources };
}

async function fetchHtml(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": UA,
        "Accept-Language": "en-US,en;q=0.9",
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

const ENGINES: Engine[] = [
  { name: "Bing", search: bing },
  { name: "DuckDuckGo", search: duckDuckGo },
  { name: "DuckDuckGo Lite", search: duckDuckGoLite },
  { name: "Mojeek", search: mojeek },
];

// --------------------------------------------------------------------- Bing

async function bing(query: string): Promise<ContactHit[]> {
  const html = await fetchHtml(`https://www.bing.com/search?q=${encodeURIComponent(query)}&count=20&setlang=en-US`);
  const hits: ContactHit[] = [];
  for (const block of html.match(/<li class="b_algo"[\s\S]*?<\/li>/gi) ?? []) {
    const title = /<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!title) continue;
    const url = bingTarget(title[1]!);
    if (!url) continue;
    const snippet = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block);
    hits.push({ title: clean(title[2]!) || url, url, snippet: snippet ? clean(snippet[1]!) : "" });
  }
  return hits;
}

/** Bing wraps results in a /ck/a redirect; the real address is the base64url `u` parameter. */
function bingTarget(href: string): string {
  // The href in the page is HTML-escaped (&amp; instead of &).
  const decoded = href.replace(/&amp;/g, "&");
  try {
    const url = new URL(decoded);
    const u = url.searchParams.get("u");
    if (u) {
      const b64 = u.replace(/^a1/, "").replace(/-/g, "+").replace(/_/g, "/");
      const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
      const target = Buffer.from(padded, "base64").toString("utf8");
      if (/^https?:\/\//i.test(target)) return target;
    }
  } catch {
    // fall through
  }
  return /^https?:\/\//i.test(decoded) ? decoded : "";
}

// --------------------------------------------------------------- DuckDuckGo

async function duckDuckGo(query: string): Promise<ContactHit[]> {
  const html = await fetchHtml(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`);
  const links = [...html.matchAll(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippets = [...html.matchAll(/<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi)];
  return links.slice(0, 20).map((link, i) => {
    const url = ddgTarget(link[1]!);
    return url
      ? { title: clean(link[2]!) || url, url, snippet: snippets[i] ? clean(snippets[i]![1]!) : "" }
      : null;
  }).filter((h): h is ContactHit => h !== null);
}

async function duckDuckGoLite(query: string): Promise<ContactHit[]> {
  const html = await fetchHtml(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`);
  const links = [...html.matchAll(/<a[^>]*rel="nofollow"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippets = [...html.matchAll(/<td[^>]*class="[^"]*result-snippet[^"]*"[^>]*>([\s\S]*?)<\/td>/gi)];
  return links.slice(0, 20).map((link, i) => {
    const url = link[1]!.startsWith("//") ? `https:${link[1]!}` : link[1]!;
    if (!/^https?:\/\//i.test(url)) return null;
    const title = clean(link[2]!);
    return title ? { title, url, snippet: snippets[i] ? clean(snippets[i]![1]!) : "" } : null;
  }).filter((h): h is ContactHit => h !== null);
}

/** DuckDuckGo HTML wraps results in //duckduckgo.com/l/?uddg=<real url>. */
function ddgTarget(href: string): string {
  const absolute = href.startsWith("//") ? `https:${href}` : href;
  try {
    const uddg = new URL(absolute).searchParams.get("uddg");
    if (uddg && /^https?:\/\//i.test(uddg)) return uddg;
  } catch {
    // fall through
  }
  return /^https?:\/\//i.test(href) ? href : "";
}

// ------------------------------------------------------------------- Mojeek

async function mojeek(query: string): Promise<ContactHit[]> {
  const html = await fetchHtml(`https://www.mojeek.com/search?q=${encodeURIComponent(query)}`);
  const links = [...html.matchAll(/<a[^>]*class="[^"]*title[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippets = [...html.matchAll(/<p[^>]*class="[^"]*\bs\b[^"]*"[^>]*>([\s\S]*?)<\/p>/gi)];
  return links.slice(0, 20).map((link, i) => {
    const url = link[1]!;
    if (!/^https?:\/\//i.test(url)) return null;
    const title = clean(link[2]!);
    return title ? { title, url, snippet: snippets[i] ? clean(snippets[i]![1]!) : "" } : null;
  }).filter((h): h is ContactHit => h !== null);
}

// ------------------------------------------------------------------- helpers

const TRACKING = new Set(["fbclid", "gclid", "msclkid", "igshid", "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"]);

/** One key per page, ignoring tracking parameters, fragments and a trailing slash. */
function normalizeUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (TRACKING.has(key.toLowerCase())) url.searchParams.delete(key);
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    return `${url.protocol}//${url.hostname.toLowerCase()}${url.pathname}${url.search}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  hellip: "…", mdash: "—", ndash: "–", ldquo: '"', rdquo: '"', lsquo: "'", rsquo: "'",
  laquo: "«", raquo: "»", middot: "·", bull: "•", copy: "©", reg: "®", trade: "™",
  deg: "°", plusmn: "±", times: "×", divide: "÷", euro: "€", pound: "£", yen: "¥", cent: "¢",
};

/** Strips tags, decodes entities and collapses whitespace. */
function clean(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z]+);/gi, (m, name: string) => NAMED[name.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}
