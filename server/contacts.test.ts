import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import express from 'express';
import type { Contact } from '../src/types.ts';
import { createContactsRouter, getContactByPhone, getContacts, isSuppressed, optOutPhone } from './contacts.ts';

async function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:');
  const app = express();
  app.use(express.json(), (req, res, next) => { res.locals.user = { role: req.get('Role') || 'operator' }; next(); }, createContactsRouter(db));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); db.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port + '/contacts';
  async function request<T = unknown>(path = '', method = 'GET', body?: unknown, status = 200, role = 'operator'): Promise<T> {
    const response = await fetch(origin + path, {
      method, headers: { 'Content-Type': 'application/json', Role: role },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data as T;
  }
  return { db, request };
}

const one = { phone: '+1 (202) 555-0100', name: 'Maya', group: 'A', tags: ['trial'], fields: { city: 'Boston' } };
const two = { phone: '12025550101', name: 'Lee' };
const permission = { consent: true, consentSource: 'Enrollment form, record 123' };

test('contact IDs are stable, ordered and independent of spreadsheet row numbers', async (t) => {
  const { db, request } = await fixture(t);
  const a = await request<Contact>('', 'POST', { ...one, ...permission });
  const b = await request<Contact>('', 'POST', two);
  assert.equal(a.phone, '12025550100');
  assert.ok(a.consentAt);
  assert.equal(b.consent, false);
  assert.deepEqual(getContacts(db, [b.id, 'missing', a.id, a.id]), [b, a]);
  assert.equal(getContactByPhone(db, '+' + a.phone)?.fields.city, 'Boston');
  assert.deepEqual(await request('/summary'), { total: 2, eligible: 1, optedOut: 0 });
  await request('', 'POST', one, 409);
  await request('/' + a.id, 'PATCH', { phone: b.phone }, 400);
  const changed = await request<Contact>('/' + a.id, 'PATCH', { name: 'Maya R' });
  assert.equal(changed.name, 'Maya R');
  assert.equal(changed.id, a.id);
  assert.equal(changed.consentAt, a.consentAt);
  await request('/organize', 'POST', { action: 'label', ids: [a.id, b.id], group: 'New group', tags: ['trial', 'renewal'] });
  const updated = getContacts(db, [a.id, b.id]);
  assert.deepEqual(updated[0].tags, ['trial', 'renewal']);
  assert.equal(updated[1].group, 'New group');
});

test('import skips existing and suppressed contacts, refuses invalid batches and never adds implicit consent', async (t) => {
  const { db, request } = await fixture(t);
  await request('', 'POST', { ...one, consent: true }, 400);
  await request('/import', 'POST', { contacts: [one, { phone: '123456' }] }, 400);
  assert.deepEqual(await request(), []);
  optOutPhone(db, two.phone);
  const imported = await request('/import', 'POST', { contacts: [{ ...one, ...permission }, one, two] });
  assert.deepEqual(imported, { imported: 1, skipped: 2 });
  await request('/import', 'POST', { contacts: [{ ...one, name: 'Replacement' }, two], ...permission });
  const [original] = await request<Contact[]>();
  assert.equal(original.name, 'Maya');
  assert.equal(original.consent, false);
  assert.equal(getContactByPhone(db, two.phone), undefined);
  assert.equal(isSuppressed(db, two.phone), true);
  assert.deepEqual(await request('/summary'), { total: 1, eligible: 0, optedOut: 1 });
});

test('deleting contacts never clears opt-outs and restoration requires explicit new evidence', async (t) => {
  const { db, request } = await fixture(t);
  const c = await request<Contact>('', 'POST', { ...one, ...permission });
  await request('/opt-out', 'POST', { phone: c.phone });
  assert.equal(getContacts(db, [c.id])[0].consent, false);
  await request('/' + c.id, 'PATCH', permission, 409);
  await request('/organize', 'POST', { action: 'delete', ids: [c.id] }, 400);
  await request('/organize', 'POST', { action: 'delete', ids: [c.id], confirm: true });
  assert.equal(getContacts(db, [c.id]).length, 0);
  await request('', 'POST', { ...one, ...permission }, 409);
  assert.deepEqual(await request('/import', 'POST', { contacts: [one], ...permission }), { imported: 0, skipped: 1 });
  await request('/reinstate', 'POST', { ...one, ...permission }, 400);
  await request('/reinstate', 'POST', { ...one, consent: true, confirm: true }, 400);
  assert.equal(isSuppressed(db, c.phone), true);
  const restored = await request<Contact>('/reinstate', 'POST', { ...one, consent: true, confirm: true, consentSource: 'Fresh consent #345' });
  assert.notEqual(restored.id, c.id);
  assert.ok(restored.consent);
  assert.equal(restored.optedOut, false);
  assert.deepEqual(await request('/opt-outs'), []);
  assert.deepEqual(db.prepare('SELECT action FROM contact_consent_events ORDER BY id').all().map((r) => r.action), ['opt_in', 'opt_out', 'opt_in']);
});

test('viewers cannot mutate contacts or opt-outs', async (t) => {
  const { request } = await fixture(t);
  await request('', 'POST', one, 403, 'viewer');
  await request('/opt-out', 'POST', one, 403, 'viewer');
  assert.deepEqual(await request('/summary'), { total: 0, eligible: 0, optedOut: 0 });
});

