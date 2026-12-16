import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SavedTemplate, User, Contact } from '../src/types.ts';
import { createApp } from '../server.ts';

// Every fixture uses its own empty SQLite database, synthetic account values and loopback port.
// No production configuration is loaded and no campaigns or provider requests are started.
const admin = { name: 'Admin', password: 'Workspace example 74' };
const operator = { name: 'Operator', role: 'operator', password: 'Training account 18' };
const viewer = { name: 'Viewer', role: 'viewer', password: 'Read-only example 24' };
const config = {
  token: 'offline-token-value', appSecret: 'offline-app-secret', verifyToken: 'offline-webhook-key',
  phoneId: '50000000001', wabaId: '40000000002', version: 'v25.0', testPhone: '+1 202 555 0100',
};
type Session = { user: User | null; setup: boolean };
type Settings = { configured: boolean; webhookReady: boolean; testPhone: string; phoneId?: string; wabaId?: string; hasToken?: boolean; hasAppSecret?: boolean; hasVerifyToken?: boolean; phoneLabel: string; version: string };

async function start(dir: string) {
  const instance = await createApp(dir, false, {});
  const server = instance.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  return {
    instance,
    origin,
    close: async () => {
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
      await instance.close();
    },
  };
}

async function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'swiftdispatch-workspace-test-'));
  let service = await start(dir);
  t.after(async () => {
    await service.close();
    // Only remove files created in this fixture. Never recurse into another workspace.
    for (const name of readdirSync(dir)) {
      if (/^(?:swift\.sqlite(?:-shm|-wal|-journal)?|connection\.json(?:\.tmp)?)$/.test(name)) unlinkSync(join(dir, name));
    }
    rmdirSync(dir);
  });
  function browser() {
    let cookie = '';
    let setCookie = '';
    const request = async <T = unknown>(path: string, method = 'GET', body?: unknown, expected = 200): Promise<T> => {
      const res = await fetch(service.origin + '/api' + path, {
        method,
        headers: {
          'X-SwiftDispatch': 'workspace', Origin: service.origin, 'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      assert.equal(res.status, expected, method + ' ' + path);
      assert.match(res.headers.get('cache-control') ?? '', /no-store/);
      setCookie = res.headers.get('set-cookie') ?? '';
      if (setCookie) cookie = setCookie.split(';')[0];
      const text = await res.text();
      for (const secret of [admin.password, operator.password, viewer.password, config.token, config.appSecret, config.verifyToken]) {
        assert.ok(!text.includes(secret), 'API responses must omit passwords and provider secrets.');
      }
      return JSON.parse(text) as T;
    };
    return { request, cookieHeader: () => setCookie };
  }
  return {
    browser,
    db: () => service.instance.db,
    restart: async () => {
      await service.close();
      service = await start(dir);
    },
  };
}

test('first-run administrator, protected routes, session flags and logout are enforced by the real app', async (t) => {
  const { browser, db } = await fixture(t);
  const client = browser();
  const { request } = client;
  assert.deepEqual(await request('/auth/session'), { user: null, setup: true });
  await request('/contacts', 'GET', undefined, 401);
  await request('/settings', 'GET', undefined, 401);
  await request('/auth/setup', 'POST', { name: admin.name, password: 'short' }, 400);
  const session = await request<Session>('/auth/setup', 'POST', admin);
  assert.equal(session.user?.role, 'admin');
  assert.equal(session.setup, false);
  assert.match(client.cookieHeader(), /HttpOnly/i);
  assert.match(client.cookieHeader(), /SameSite=Strict/i);
  assert.notEqual(db().prepare('SELECT password FROM users').get()?.password, admin.password);
  assert.deepEqual(await request('/auth/session'), session);
  await request('/auth/setup', 'POST', admin, 409);
  await request('/users/' + session.user?.id, 'DELETE', undefined, 400);
  await request('/auth/logout', 'POST');
  assert.deepEqual(await request('/auth/session'), { user: null, setup: false });
  assert.equal(db().prepare('SELECT COUNT(*) AS total FROM sessions').get()?.total, 0);
  await request('/contacts', 'GET', undefined, 401);
  assert.deepEqual(await request('/auth/login', 'POST', admin), session);
});

test('changing a password rotates the active session and invalidates other sessions', async (t) => {
  const { browser } = await fixture(t);
  const first = browser();
  const second = browser();
  await first.request('/auth/setup', 'POST', admin);
  await second.request('/auth/login', 'POST', admin);
  const next = { current: admin.password, password: 'Updated workspace example 75' };
  await first.request('/auth/password', 'POST', { ...next, current: 'incorrect' }, 400);
  const updated = await first.request<Session>('/auth/password', 'POST', next);
  assert.equal(updated.user?.name, admin.name);
  assert.match(first.cookieHeader(), /swift_session=/);
  assert.deepEqual(await first.request('/auth/session'), updated);
  await second.request('/users', 'GET', undefined, 401);
  await second.request('/auth/login', 'POST', admin, 401);
  await second.request('/auth/login', 'POST', { name: admin.name, password: next.password });
});

test('operators can manage contacts and templates while viewers can read only. Removing a user revokes access', async (t) => {
  const { browser } = await fixture(t);
  const owner = browser();
  const editor = browser();
  const reader = browser();
  await owner.request('/auth/setup', 'POST', admin);
  const op = await owner.request<User>('/users', 'POST', operator);
  const view = await owner.request<User>('/users', 'POST', viewer);
  await owner.request('/users', 'POST', { ...viewer, name: 'VIEWER' }, 400);
  const users = await owner.request<User[]>('/users');
  assert.equal(users.length, 3);
  assert.ok(users.every((user) => !('password' in user)));
  await editor.request('/auth/login', 'POST', operator);
  await reader.request('/auth/login', 'POST', viewer);
  for (const account of [editor, reader]) {
    await account.request('/settings', 'POST', config, 403);
    await account.request('/users', 'GET', undefined, 403);
    await account.request('/activity', 'GET', undefined, 403);
    await account.request('/users/' + op.id, 'DELETE', undefined, 403);
  }
  const template = await editor.request<SavedTemplate>('/templates', 'POST', { name: 'Welcome', body: 'Hello {{name}}' });
  const contact = await editor.request<Contact>('/contacts', 'POST', { name: 'Example', phone: '12025550100' });
  assert.deepEqual(await reader.request('/templates'), [template]);
  assert.deepEqual(await reader.request('/contacts'), [contact]);
  await reader.request('/templates', 'POST', template, 403);
  await reader.request('/templates/' + template.id, 'DELETE', undefined, 403);
  await reader.request('/contacts/opt-out', 'POST', { phone: contact.phone }, 403);
  await reader.request('/campaigns', 'POST', { name: 'Example draft' }, 403);
  await owner.request('/users/' + view.id, 'DELETE');
  await reader.request('/contacts', 'GET', undefined, 401);
  const activity = await owner.request<Array<{actor: string; action: string}>>('/activity');
  assert.ok(activity.some((a) => a.actor === op.name && a.action === 'POST /templates'));
});

test('settings validate, redact secrets for all roles, preserve blank secret fields and disconnect persistently', async (t) => {
  const { browser, restart } = await fixture(t);
  const owner = browser();
  const editor = browser();
  await owner.request('/auth/setup', 'POST', admin);
  await owner.request('/users', 'POST', operator);
  await editor.request('/auth/login', 'POST', operator);
  assert.equal((await owner.request<Settings>('/settings')).configured, false);
  await owner.request('/settings', 'POST', { ...config, phoneId: '' }, 400);
  await owner.request('/settings', 'POST', { ...config, testPhone: '123' }, 400);
  const saved = await owner.request<Settings>('/settings', 'POST', config);
  assert.ok(saved.configured && saved.webhookReady && saved.hasAppSecret && saved.hasToken && saved.hasVerifyToken);
  assert.equal(saved.testPhone, '12025550100');
  assert.equal(saved.phoneId, config.phoneId);
  const partial = await owner.request<Settings>('/settings', 'POST', { token: '', appSecret: ' ', verifyToken: '', version: 'v26.0' });
  assert.ok(partial.configured);
  const limited = await editor.request<Settings>('/settings');
  assert.equal(limited.phoneId, undefined);
  assert.equal(limited.wabaId, undefined);
  assert.equal(limited.hasToken, undefined);
  assert.ok(limited.phoneLabel.endsWith(config.phoneId.slice(-4)));
  await restart();
  assert.deepEqual(await owner.request('/settings'), partial);
  await owner.request('/activity');
  const cleared = await owner.request<Settings>('/settings', 'POST', { disconnect: true });
  assert.ok(!cleared.configured && !cleared.webhookReady && !cleared.hasToken && !cleared.hasAppSecret && !cleared.hasVerifyToken);
  await restart();
  assert.deepEqual(await owner.request('/settings'), cleared);
});

test('template changes and consent records persist across restarts without live messages', async (t) => {
  const { browser, restart } = await fixture(t);
  const { request } = browser();
  await request('/auth/setup', 'POST', admin);
  await request('/templates', 'POST', { name: 'Blank', body: ' ' }, 400);
  await request('/templates', 'POST', { name: 'Long', body: 'a'.repeat(4097) }, 400);
  const draft = await request<SavedTemplate>('/templates', 'POST', { name: 'Update', body: 'Hello {{name}}' });
  const revision = await request<SavedTemplate>('/templates', 'POST', { ...draft, body: 'Hi {{name}}' });
  assert.equal(draft.id, revision.id);
  const contact = await request<Contact>('/contacts', 'POST', { name: 'Example', phone: '12025550100', consent: true, consentSource: 'Enrollment form #18' });
  await restart();
  assert.deepEqual(await request('/templates'), [revision]);
  assert.deepEqual(await request('/contacts'), [contact]);
  await request('/templates/' + draft.id, 'DELETE');
  await request('/contacts/opt-out', 'POST', { phone: contact.phone });
  await restart();
  assert.deepEqual(await request('/templates'), []);
  assert.deepEqual(await request('/contacts/summary'), { total: 1, eligible: 0, optedOut: 1 });
  assert.deepEqual(await request('/campaigns'), []);
});

