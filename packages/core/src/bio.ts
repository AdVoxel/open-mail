// The web results the apps asked for with "Track", kept on disk so a contact's
// Bio survives restarts. The search itself lives in search.ts.
import { existsSync, readFileSync } from "node:fs";
import { writeJsonAtomic } from "./config.js";
import { webSearch } from "./search.js";
import type { Contact, ContactBio } from "./types.js";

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

  /** Searches the web for everything known about the contact and keeps the result. */
  async track(contact: Contact): Promise<ContactBio> {
    const query = searchQuery(contact);
    let bio: ContactBio;
    try {
      const { hits, sources } = await webSearch(query);
      bio = { contactId: contact.id, query, searchedAt: new Date().toISOString(), hits, sources };
    } catch (err) {
      bio = {
        contactId: contact.id,
        query,
        searchedAt: new Date().toISOString(),
        hits: [],
        sources: [],
        error: err instanceof Error ? err.message : String(err),
      };
    }
    this.data.contacts[contact.id] = bio;
    writeJsonAtomic(this.path, this.data);
    return bio;
  }

  /** The last tracked result for a contact, if there is one. */
  get(contactId: string): ContactBio | undefined {
    return this.data.contacts[contactId];
  }
}

/** The terms to search: the name first, then email, company and phone — everything we have. */
function searchQuery(contact: Contact): string {
  const terms = [contact.name, ...contact.emails, contact.organization, ...contact.phones]
    .map((t) => t.trim())
    .filter((t, i, all) => t && all.indexOf(t) === i);
  return terms.map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(" ");
}
