import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import express, { type Request, type Response } from 'express';
import type { Contact } from '../src/types.ts';
import { normalizePhoneNumber } from '../src/utils/phoneParser.ts';

type SqlRow = Record<string, unknown>;
type ContactInput = Omit<Contact, 'id' | 'consentAt' | 'optedOut'>;
type Payload = Record<string, unknown>;

const SELECT = `SELECT c.*, o.phone IS NOT NULL AS opted_out
  FROM contacts c LEFT JOIN contact_suppressions o ON o.phone = c.phone`;

function mapContact(row: SqlRow): Contact {
  const optedOut = Boolean(row.opted_out);
  return {
    id: String(row.id), phone: String(row.phone), name: String(row.name), group: String(row.group_name),
    tags: JSON.parse(String(row.tags_json)), fields: JSON.parse(String(row.fields_json)),
    consent: !!row.consent_at && !optedOut, consentSource: String(row.consent_source),
    consentAt: row.consent_at ? String(row.consent_at) : null, optedOut,
  };
}

function digits(phone: string) {
  return phone.replace(/^\+/, '');
}

export function getContacts(db: DatabaseSync, ids: string[]): Contact[] {
  if (!ids.length) return [];
  const rows = db.prepare(SELECT + ' WHERE c.id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids));
  const byId = new Map(rows.map((row) => [String(row.id), mapContact(row)]));
  return [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
}

export function getContactByPhone(db: DatabaseSync, phone: string): Contact | undefined {
  const row = db.prepare(SELECT + ' WHERE c.phone = ?').get(digits(phone));
  return row ? mapContact(row) : undefined;
}

export function isSuppressed(db: DatabaseSync, phone: string): boolean {
  return !!db.prepare('SELECT 1 FROM contact_suppressions WHERE phone = ?').get(digits(phone));
}

function consentEvent(db: DatabaseSync, phone: string, action: string, source: string, at: string) {
  db.prepare('INSERT INTO contact_consent_events(phone, action, source, recorded_at) VALUES (?, ?, ?, ?)').run(phone, action, source, at);
}

// Callers that also persist inbound messages should include this in their transaction.
export function optOutPhone(db: DatabaseSync, phone: string, source = 'WhatsApp reply'): void {
  const value = digits(phone);
  if (!/^[1-9]\d{6,14}$/.test(value)) throw new Error('An international number is required.');
  const at = new Date().toISOString();
  const result = db.prepare('INSERT OR IGNORE INTO contact_suppressions(phone, opted_out_at, source) VALUES (?, ?, ?)').run(value, at, source);
  db.prepare("UPDATE contacts SET consent_at = NULL, consent_source = '' WHERE phone = ?").run(value);
  if (result.changes) consentEvent(db, value, 'opt_out', source, at);
}

class InputError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function record(value: unknown): Payload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InputError('Expected a contact record.');
  return value as Payload;
}

function limited(value: unknown, label: string, max: number) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.trim().length > max) throw new InputError(`${label} must be text up to ${max} characters.`);
  return value.trim();
}

function phoneFrom(value: unknown): string {
  const parsed = normalizePhoneNumber(limited(value, 'Phone', 50), '');
  if (!parsed.valid) throw new InputError('Enter a valid number with the country calling code.');
  return parsed.normalized;
}

function parseTags(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) throw new InputError('Use at most 20 tags.');
  return [...new Set(value.map((tag) => limited(tag, 'Tag', 40)).filter(Boolean))];
}

function parseInput(body: Payload): ContactInput {
  const consent = body.consent === true;
  const consentSource = consent ? limited(body.consentSource, 'Consent evidence', 500) : '';
  if (consent && !consentSource) throw new InputError('Record where and when this person gave permission.');
  const fields = Object.entries(record(body.fields ?? {}));
  if (fields.length > 30) throw new InputError('Use up to 30 custom fields.');
  const parsedFields = fields.map(([key, value]) => {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(key) || ['name', 'number', 'group', 'row', 'phone', 'constructor', 'prototype'].includes(key)) {
      throw new InputError('Use unique field names with lowercase letters, digits and underscores.');
    }
    return [key, limited(value, 'Field value', 500)];
  });
  return {
    phone: phoneFrom(body.phone), name: limited(body.name, 'Name', 120),
    group: limited(body.group, 'Group', 80), tags: parseTags(body.tags),
    fields: Object.fromEntries(parsedFields), consent, consentSource,
  };
}

function insertContact(db: DatabaseSync, input: ContactInput): string {
  const id = randomUUID();
  const at = input.consent ? new Date().toISOString() : null;
  db.prepare(`INSERT INTO contacts(id,phone,name,group_name,tags_json,fields_json,consent_source,consent_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(id, input.phone, input.name, input.group, JSON.stringify(input.tags),
    JSON.stringify(input.fields), input.consentSource, at);
  if (at) consentEvent(db, input.phone, 'opt_in', input.consentSource, at);
  return id;
}

function atomic<T>(db: DatabaseSync, action: () => T) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function route(handler: (req: Request, res: Response) => unknown) {
  return (req: Request, res: Response) => {
    try {
      if (req.method !== 'GET' && res.locals.user?.role === 'viewer') throw new InputError('This account has read-only access.', 403);
      res.json(handler(req, res));
    } catch (error) {
      if (error instanceof InputError) res.status(error.status).json({ error: error.message });
      else {
        console.error('Contact operation failed', error instanceof Error ? error.name : 'Unknown error');
        res.status(500).json({ error: 'The contact operation could not be completed.' });
      }
    }
  };
}

export function createContactsRouter(db: DatabaseSync): express.Router {
  db.exec(`
    CREATE TABLE IF NOT EXISTS contacts(
      id TEXT PRIMARY KEY, phone TEXT NOT NULL UNIQUE, name TEXT NOT NULL, group_name TEXT NOT NULL,
      tags_json TEXT NOT NULL, fields_json TEXT NOT NULL, consent_source TEXT NOT NULL, consent_at TEXT
    );
    CREATE TABLE IF NOT EXISTS contact_suppressions(
      phone TEXT PRIMARY KEY, opted_out_at TEXT NOT NULL, source TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contact_consent_events(
      id INTEGER PRIMARY KEY, phone TEXT NOT NULL, action TEXT NOT NULL, source TEXT NOT NULL, recorded_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS consent_by_phone ON contact_consent_events(phone, id);
  `);
  const router = express.Router();
  router.get('/contacts', route(() => db.prepare(SELECT + ' ORDER BY c.name COLLATE NOCASE, c.phone').all().map(mapContact)));
  router.get('/contacts/summary', route(() =>
    db.prepare(`SELECT COUNT(*) AS total,
       COUNT(CASE WHEN c.consent_at IS NOT NULL AND o.phone IS NULL THEN 1 END) AS eligible,
       (SELECT COUNT(*) FROM contact_suppressions) AS optedOut
       FROM contacts c LEFT JOIN contact_suppressions o ON o.phone = c.phone`).get()));
  router.get('/contacts/opt-outs', route(() =>
    db.prepare('SELECT phone, opted_out_at AS at, source FROM contact_suppressions ORDER BY opted_out_at DESC').all()));

  router.post('/contacts', route((req) => atomic(db, () => {
    const input = parseInput(record(req.body));
    if (isSuppressed(db, input.phone)) throw new InputError('This number opted out. Record fresh permission in Opt-outs first.', 409);
    if (getContactByPhone(db, input.phone)) throw new InputError('This number is already in your contacts.', 409);
    return getContacts(db, [insertContact(db, input)])[0];
  })));

  router.post('/contacts/import', route((req) => {
    const body = record(req.body);
    const rows = body.contacts;
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 20_000) throw new InputError('Choose between 1 and 20,000 contacts.');
    const parsed = rows.map((row) => parseInput({
      ...record(row), consent: body.consent, consentSource: body.consentSource, group: body.group, tags: body.tags,
    }));
    return atomic(db, () => {
      const excluded = new Set(db.prepare('SELECT phone FROM contacts UNION SELECT phone FROM contact_suppressions').all().map((r) => String(r.phone)));
      let imported = 0;
      for (const input of parsed) {
        if (excluded.has(input.phone)) continue;
        insertContact(db, input);
        excluded.add(input.phone);
        imported++;
      }
      return { imported, skipped: parsed.length - imported };
    });
  }));

  router.post('/contacts/opt-out', route((req) => atomic(db, () => {
    optOutPhone(db, phoneFrom(record(req.body).phone), 'Recorded manually');
    return { ok: true };
  })));

  router.post('/contacts/reinstate', route((req) => atomic(db, () => {
    const body = record(req.body);
    if (body.consent !== true || body.confirm !== true) throw new InputError('Confirm new permission explicitly.');
    const input = parseInput(body);
    if (!isSuppressed(db, input.phone)) throw new InputError('This number is not on the opt-out list.', 409);
    const existing = getContactByPhone(db, input.phone);
    db.prepare('DELETE FROM contact_suppressions WHERE phone = ?').run(input.phone);
    if (existing) {
      const at = new Date().toISOString();
      db.prepare('UPDATE contacts SET consent_at = ?, consent_source = ? WHERE id = ?').run(at, input.consentSource, existing.id);
      consentEvent(db, input.phone, 'opt_in', input.consentSource, at);
    } else {
      insertContact(db, input);
    }
    return getContactByPhone(db, input.phone);
  })));

  router.patch('/contacts/:id', route((req) => atomic(db, () => {
    const [existing] = getContacts(db, [String(req.params.id)]);
    if (!existing) throw new InputError('Contact no longer exists.', 404);
    const body = record(req.body);
    const input = parseInput({ ...existing, ...body });
    if (input.phone !== existing.phone) throw new InputError('Add a new contact to change a phone number.');
    if (input.consent && existing.optedOut) throw new InputError('Record new permission in Opt-outs before messaging this number.', 409);
    if (!input.consent && existing.consent) throw new InputError('Use Opt out to withdraw consent.');
    const at = existing.consentAt || (input.consent ? new Date().toISOString() : null);
    const source = existing.consent ? existing.consentSource : input.consentSource;
    db.prepare(`UPDATE contacts SET name=?, group_name=?, tags_json=?, fields_json=?, consent_source=?, consent_at=? WHERE id=?`)
      .run(input.name, input.group, JSON.stringify(input.tags), JSON.stringify(input.fields), source, at, existing.id);
    if (at && !existing.consent) consentEvent(db, existing.phone, 'opt_in', source, at);
    return getContacts(db, [existing.id])[0];
  })));

  router.post('/contacts/organize', route((req) => atomic(db, () => {
    const body = record(req.body);
    const ids = body.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 20_000 || !ids.every((id) => typeof id === 'string')) throw new InputError('Select up to 20,000 contacts.');
    const contacts = getContacts(db, ids);
    if (contacts.length !== new Set(ids).size) throw new InputError('Some contacts changed. Reload and try again.', 409);
    if (body.action === 'delete') {
      if (body.confirm !== true) throw new InputError('Confirm contact deletion.');
      db.prepare('DELETE FROM contacts WHERE id IN (SELECT value FROM json_each(?))').run(JSON.stringify(ids));
    } else if (body.action === 'label') {
      const tags = parseTags(body.tags);
      const group = limited(body.group, 'Group', 80);
      if (!tags.length && !group) throw new InputError('Choose a group or enter tags.');
      const update = db.prepare('UPDATE contacts SET group_name=?, tags_json=? WHERE id=?');
      for (const c of contacts) {
        const merged = parseTags([...new Set([...c.tags, ...tags])]);
        update.run(group || c.group, JSON.stringify(merged), c.id);
      }
    } else throw new InputError('Choose a valid action.');
    return { changed: contacts.length };
  })));
  return router;
}

