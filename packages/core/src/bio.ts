// The web results the apps asked for with "Track", kept on disk so a contact's
// Bio survives restarts. The search itself lives in search.ts.
import { existsSync, readFileSync } from "node:fs";
import { writeJsonAtomic } from "./config.js";
import { webSearch } from "./search.js";
import type { Contact, ContactBio, ContactHit } from "./types.js";

interface BioFile {
  contacts: Record<string, ContactBio>;
}

export class ContactBioService {
  private data: BioFile;

  constructor(private path: string) {
    let data: BioFile = { contacts: {} };
    try {
      if (existsSync(path)) data = JSON.parse(readFileSync(path, "utf8")) as BioFile;
    } catch (err) {
      console.warn(`[bio] couldn't read ${path}, starting fresh: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.data = { contacts: data.contacts ?? {} };
  }

  /**
   * Searches the web for the contact's exact email addresses and phone numbers (and its
   * full name with its company), and keeps only results that show one of them: a common
   * first name alone never counts as a match.
   */
  async track(contact: Contact): Promise<ContactBio> {
    const targets = matchTargets(contact);
    const queries = searchQueries(contact, targets);
    const searchedAt = new Date().toISOString();
    if (!queries.length) {
      const bio: ContactBio = { contactId: contact.id, query: "", searchedAt, hits: [], sources: [], error: "This contact has no email, phone or company to search for." };
      return this.keep(bio);
    }
    // One search at a time: engines block bursts of requests.
    const hits: ContactHit[] = [];
    const sources = new Set<string>();
    const seen = new Set<string>();
    const errors: string[] = [];
    for (const query of queries) {
      try {
        const result = await webSearch(query);
        result.sources.forEach((s) => sources.add(s));
        for (const hit of result.hits) {
          if (seen.has(hit.url)) continue;
          const matched = matches(hit, targets);
          if (!matched.length) continue;
          seen.add(hit.url);
          hits.push({ ...hit, matched });
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
    // Email and phone matches first, then name with company.
    const rank = (h: ContactHit) => (h.matched!.includes("email") ? 0 : h.matched!.includes("phone") ? 1 : 2);
    hits.sort((a, b) => rank(a) - rank(b));
    return this.keep({
      contactId: contact.id,
      query: queries.join(" · "),
      searchedAt,
      hits: hits.slice(0, MAX_RESULTS),
      sources: [...sources],
      error: errors.length === queries.length ? errors[0] : undefined,
    });
  }

  private keep(bio: ContactBio): ContactBio {
    this.data.contacts[bio.contactId] = bio;
    writeJsonAtomic(this.path, this.data);
    return bio;
  }

  /** Forgets a contact's Bio. */
  remove(contactId: string): void {
    if (!(contactId in this.data.contacts)) return;
    delete this.data.contacts[contactId];
    writeJsonAtomic(this.path, this.data);
  }

  /** The last tracked result for a contact, if there is one. */
  get(contactId: string): ContactBio | undefined {
    return this.data.contacts[contactId];
  }
}

/** Results kept in a Bio. */
const MAX_RESULTS = 20;
/** Searches per Track at most (each email, each phone, name with company). */
const MAX_QUERIES = 5;

interface Targets {
  emails: string[];
  /** Each phone's significant digits (the last 9: no country code or spacing). */
  phones: string[];
  name: string;
  organization: string;
}

function matchTargets(contact: Contact): Targets {
  const name = contact.name.trim();
  return {
    emails: unique(contact.emails.map((e) => e.trim().toLowerCase()).filter((e) => e.includes("@"))),
    phones: unique(contact.phones.map(phoneKey).filter((p) => p.length >= 7)),
    // A full name only (two words or more); a single first name matches too much.
    name: /\S\s+\S/.test(name) ? name.toLowerCase() : "",
    organization: contact.organization.trim().toLowerCase(),
  };
}

/** Exact-phrase searches: each email, each phone (as it's commonly written), the full name with the company. */
function searchQueries(contact: Contact, targets: Targets): string[] {
  const queries = targets.emails.map((e) => `"${e}"`);
  for (const phone of contact.phones) {
    const key = phoneKey(phone);
    if (key.length < 7 || !targets.phones.includes(key)) continue;
    const spaced = key.length === 9 ? `${key.slice(0, 3)} ${key.slice(3, 6)} ${key.slice(6)}` : key;
    queries.push(unique([`"${phone.trim()}"`, `"${key}"`, `"${spaced}"`]).join(" OR "));
  }
  if (targets.name && targets.organization) queries.push(`"${contact.name.trim()}" "${contact.organization.trim()}"`);
  return unique(queries).slice(0, MAX_QUERIES);
}

/** What of the contact a result shows, in its title, address or snippet. */
function matches(hit: ContactHit, targets: Targets): NonNullable<ContactHit["matched"]> {
  const text = `${hit.title} ${hit.snippet} ${safeDecode(hit.url)}`.toLowerCase();
  const found: NonNullable<ContactHit["matched"]> = [];
  if (targets.emails.some((e) => text.includes(e))) found.push("email");
  // Numbers in the text, however they're spaced: "+351 912 345 678", "912-345-678", "(912) 345678".
  const numbers = (text.match(/\+?\d[\d\s().-]{5,}\d/g) ?? []).map(phoneKey);
  if (targets.phones.some((p) => numbers.some((n) => n.endsWith(p)))) found.push("phone");
  if (targets.name && targets.organization && text.includes(targets.name) && text.includes(targets.organization)) found.push("name");
  return found;
}

/** The digits that identify a phone number: the last 9 (drops the country code and formatting). */
function phoneKey(phone: string): string {
  return phone.replace(/\D/g, "").slice(-9);
}

function safeDecode(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

function unique<T>(list: T[]): T[] {
  return [...new Set(list)];
}
