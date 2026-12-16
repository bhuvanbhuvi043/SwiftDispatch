import type { Contact } from '../types.ts'

// Digest the exact contact data reviewed by the operator. This is a concurrency
// check only. The server always verifies current consent independently.
export function audienceData(contacts: Contact[]): string {
  return JSON.stringify(contacts.map(c => [
    c.id, c.phone, c.name, c.group, [...c.tags].sort(),
    Object.keys(c.fields).sort().map(k => [k, c.fields[k]]),
    c.consent, c.consentSource, c.consentAt, c.optedOut,
  ]))
}

export async function audienceHash(contacts: Contact[]): Promise<string> {
  const bytes = new TextEncoder().encode(audienceData(contacts))
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}
