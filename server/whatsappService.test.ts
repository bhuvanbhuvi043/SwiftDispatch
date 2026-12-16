import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import test, { type TestContext } from 'node:test'
import express from 'express'
import { createContactsRouter, getContactByPhone, getContacts, optOutPhone } from './contacts.ts'
import { audienceHash } from '../src/utils/audience.ts'
import { createCampaignService } from './whatsappService.ts'
import { fromMeta, prepareSubmission } from './cloud.ts'
import type { Campaign, Draft } from '../src/types.ts'

const meta = {
  name: 'appointment', language: 'en_US', status: 'APPROVED',
  components: [
    { type: 'BODY', text: 'Hi {{first_name}}, see you on {{date}}.' },
    { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Details', url: 'https://example.org/day' }] },
  ],
}
const template = fromMeta(meta)!
const base: Draft = {
  name: 'Visits', contactIds: ['a', 'b'], body: template.body, template, bindings: { first_name: '{{name}}', date: '{{day}}' },
}
const testPhone = '12025550100'
const secondPhone = '12025550101'

async function setup(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  const config = { wabaId: '123', phoneId: '456', version: 'v25.0', token: 'offline', testPhone,
    appSecret: 'offline-secret', verifyToken: 'local-verification' }
  const contacts = createContactsRouter(db)
  for (const [id, phone, name] of [['a', testPhone, 'Ana'], ['b', secondPhone, 'Ben']]) {
    db.prepare(`INSERT INTO contacts(id,phone,name,group_name,tags_json,fields_json,consent_source,consent_at)
      VALUES(?,?,?,'','[]','{"day":"Monday"}','Signed form','2026-01-01')`).run(id, phone, name)
  }
  const mocked = {
    approved: true,
    posted: [] as { to: string; biz_opaque_callback_data: string; template: { components: { parameters: object[] }[] } }[],
    post: async (): Promise<Response> => Response.json({ messages: [{ id: 'wamid.' + mocked.posted.length }] }),
    list: async (): Promise<Response> => Response.json({ data: mocked.approved ? [meta] : [] }),
  }
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://graph.facebook.com')
    if (init?.method === 'POST') {
      assert.equal(url.pathname, '/v25.0/456/messages')
      mocked.posted.push(JSON.parse(String(init.body)))
      return mocked.post()
    }
    assert.equal(url.pathname, '/v25.0/123/message_templates')
    return mocked.list()
  }
  const service = createCampaignService(db, config, { fetcher, autoStart: false })
  const app = express()
  app.use('/hook', service.webhook)
  app.use(express.json(), contacts, service.router)
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const origin = 'http://127.0.0.1:' + address.port
  t.after(() => {
    service.close()
    server.closeAllConnections()
    server.close()
    db.close()
  })
  async function request(path: string, body?: unknown, expected = 200, headers: Record<string, string> = {}, method?: string) {
    const res = await fetch(origin + path, { method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    const text = await res.text()
    assert.equal(res.status, expected, path + ' → ' + text)
    return res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text
  }
  async function launch(extra: Partial<Draft> & { test?: boolean } = {}, expected = 200, key = ''): Promise<Campaign> {
    const reviewed = await audienceHash(getContacts(db, extra.contactIds ?? base.contactIds))
    return request('/campaigns/launch', { ...base, ...extra, confirmed: true, audienceHash: reviewed }, expected,
      key ? { 'x-idempotency-key': key } : {})
  }
  async function webhook(value: object, valid = true, phoneId = config.phoneId) {
    const body = { object: 'whatsapp_business_account', entry: [{ id: config.wabaId, changes: [
      { field: 'messages', value: { metadata: { phone_number_id: phoneId }, ...value } },
    ] }] }
    const sig = createHmac('sha256', valid ? config.appSecret : 'wrong').update(JSON.stringify(body)).digest('hex')
    await request('/hook', body, valid ? 200 : 403, { 'x-hub-signature-256': 'sha256=' + sig })
  }
  const byId = async (id: string): Promise<Campaign> => (await request('/campaigns')).find((c: Campaign) => c.id === id)
  const results = (id: string) => request('/campaigns/' + id + '/results')
  return { db, config, fetcher, mocked, service, request, launch, webhook, byId, results }
}

test('draft revisions, immutable runs, idempotent launches and a separate authorized test', async t => {
  const { launch, request, service, mocked, byId, results } = await setup(t)
  const first = await request('/campaigns', base)
  const draft = await request('/campaigns/' + first.id)
  const saved = await request('/campaigns', { ...draft, name: 'Updated' })
  assert.equal(saved.revision, 2)
  await request('/campaigns', draft, 409)
  await launch({ ...draft }, 409)
  await launch({ test: true, contactIds: ['b'] }, 400)
  await launch({ test: true }, 400)
  const trial = await launch({ ...draft, test: true, contactIds: ['a'] })
  assert.notEqual(trial.id, first.id)
  assert.equal(trial.total, 1)
  assert.equal((await byId(first.id)).state, 'draft')
  await service.runOnce()
  assert.deepEqual(mocked.posted.map(m => m.to), [testPhone])
  assert.deepEqual(mocked.posted[0].template.components[0].parameters, [
    { type: 'text', parameter_name: 'first_name', text: 'Ana' }, { type: 'text', parameter_name: 'date', text: 'Monday' },
  ])
  assert.equal((await results(trial.id)).rows[0].status, 'submitted')
  const current = await request('/campaigns/' + first.id)
  const run = await launch(current, 200, 'same-key')
  assert.equal((await launch(current, 200, 'same-key')).id, run.id)
  await launch({}, 409)
  await request('/campaigns', current, 409)
  assert.equal((await request('/campaigns/' + run.id + '/duplicate', {})).state, 'draft')
  assert.equal((await byId(run.id)).total, 2)
})

test('a six-contact free-text draft stays idle until an approved template is confirmed on the same draft', async t => {
  const { db, request, service, mocked, byId, results } = await setup(t)
  const contactIds = [...base.contactIds]
  for (const [index, name] of ['Cara', 'Dev', 'Eli', 'Fran'].entries()) {
    const contact = await request('/contacts', {
      name, phone: '1202555010' + (index + 2), fields: { day: 'Monday' },
      consent: true, consentSource: 'Synthetic event signup',
    })
    contactIds.push(contact.id)
  }
  const contacts = getContacts(db, contactIds)
  assert.equal(contacts.length, 6)
  assert.ok(contacts.every(c => c.consent && !c.optedOut))
  const local: Draft = { name: 'Six appointments', body: 'Hello {{name}}, your appointment is coming up.', contactIds, bindings: {} }
  const saved = await request('/campaigns', local)
  const reopened: Draft = await request('/campaigns/' + saved.id)
  assert.equal(reopened.body, local.body)
  assert.equal(reopened.template, undefined)
  assert.deepEqual(reopened.contactIds, contactIds)
  await service.runOnce()
  assert.equal(service.hasActive(), false)
  assert.equal((await results(saved.id)).total, 0)
  assert.equal(mocked.posted.length, 0)

  // Bypass the launch helper's default approved template to submit free text as-is.
  const reviewed = { ...reopened, confirmed: true, audienceHash: await audienceHash(contacts) }
  const rejected = await request('/campaigns/launch', reviewed, 400)
  assert.match(rejected.error, /approved template/i)
  await service.runOnce()
  assert.equal((await byId(saved.id)).state, 'draft')
  assert.equal((await results(saved.id)).total, 0)
  assert.equal(mocked.posted.length, 0)

  const [approved] = await request('/cloud/templates')
  const run = await request('/campaigns/launch', {
    ...reviewed, template: approved, body: approved.body, bindings: base.bindings,
  })
  assert.equal(run.id, saved.id)
  assert.deepEqual(run.counts, { pending: 6 })
  for (let i = 0; i < 7; i++) await service.runOnce() // one extra tick must stay idle
  assert.deepEqual(mocked.posted.map(m => m.to), contacts.map(c => c.phone))
  assert.equal(new Set(mocked.posted.map(m => m.to)).size, 6)
  assert.equal(new Set(mocked.posted.map(m => m.biz_opaque_callback_data)).size, 6)
  assert.equal((await request('/campaigns')).length, 1)
  const completed = await byId(saved.id)
  assert.equal(completed.state, 'completed')
  assert.deepEqual(completed.counts, { submitted: 6 })
})

test('launch rechecks Meta approval, binding coverage, explicit confirmation and consent atomically', async t => {
  const { launch, request, db, mocked } = await setup(t)
  await request('/campaigns/launch', base, 400)
  await launch({ body: 'Forged', template: { ...template, body: 'Forged' } }, 409)
  await launch({ bindings: { first_name: '{{name}}' } }, 400)
  await launch({ bindings: { first_name: '{{unknown}}', date: 'Today' } }, 400)
  await launch({ contactIds: ['a', 'a'] }, 400)
  await launch({ contactIds: ['a', 'missing'] }, 409)
  mocked.approved = false
  await launch({}, 409)
  mocked.approved = true
  optOutPhone(db, secondPhone)
  await launch({}, 409)
  assert.deepEqual(await request('/campaigns'), [])
  assert.equal(mocked.posted.length, 0)
})

test('pausing or stopping during an approval check prevents submission', async t => {
  const { launch, request, service, mocked, byId } = await setup(t)
  const run = await launch()
  await request('/campaigns/' + run.id + '/pause', {})
  await service.runOnce()
  await request('/campaigns/' + run.id + '/resume', {})
  let release!: () => void
  mocked.list = () => new Promise(resolve => { release = () => resolve(Response.json({ data: [meta] })) })
  const worker = service.runOnce()
  await request('/campaigns/' + run.id + '/stop', {})
  release()
  await worker
  assert.equal(mocked.posted.length, 0)
  assert.equal((await byId(run.id)).state, 'stopped')
  assert.deepEqual((await byId(run.id)).counts, { skipped: 2 })
})

test('stop while a POST is in flight never leaks its results into the next campaign', async t => {
  const { launch, request, service, mocked, byId, results } = await setup(t)
  let release!: () => void
  mocked.post = () => new Promise(resolve => { release = () => resolve(Response.json({ messages: [{ id: 'wamid.old' }] })) })
  const run = await launch()
  const worker = service.runOnce()
  assert.equal((await request('/campaigns/' + run.id + '/stop', {})).state, 'stopping')
  const next = await launch({ contactIds: ['b'] })
  await service.runOnce()
  assert.equal(mocked.posted.length, 1)
  release()
  await worker
  mocked.post = async () => Response.json({ messages: [{ id: 'wamid.new' }] })
  await service.runOnce()
  assert.deepEqual(mocked.posted.map(x => x.to), [testPhone, secondPhone])
  assert.equal((await byId(run.id)).state, 'stopped')
  assert.deepEqual((await byId(run.id)).counts, { submitted: 1, skipped: 1 })
  assert.deepEqual((await byId(next.id)).counts, { submitted: 1 })
  assert.equal((await results(next.id)).rows[0].providerId, 'wamid.new')
})

test('scheduled runs keep immutable message snapshots and recheck consent and approval at dispatch', async t => {
  const { db, mocked, service, launch, byId, results, request } = await setup(t)
  const scheduledAt = new Date(Date.now() + 86400000).toISOString()
  const run = await launch({ scheduledAt })
  assert.equal(run.state, 'scheduled')
  assert.equal(service.hasActive(), true)
  await service.runOnce()
  assert.equal(mocked.posted.length, 0)
  db.prepare("UPDATE contacts SET name='Changed' WHERE id='a'").run()
  db.prepare("UPDATE queue_runs SET scheduledAt='2020-01-01' WHERE id=?").run(run.id)
  mocked.approved = false
  await service.runOnce()
  assert.equal((await byId(run.id)).state, 'paused')
  mocked.approved = true
  await request('/campaigns/' + run.id + '/resume', {})
  optOutPhone(db, secondPhone)
  await service.runOnce()
  await service.runOnce()
  assert.deepEqual((await byId(run.id)).counts, { submitted: 1, opted_out: 1 })
  assert.equal((await results(run.id)).rows[0].message, 'Hi Ana, see you on Monday.')
  assert.equal(service.hasActive(), false)
})

test('signed, account-scoped webhooks deduplicate inbound STOP and prevent receipt regression', async t => {
  const { launch, request, db, service, webhook, mocked, byId } = await setup(t)
  assert.equal(await request('/hook?hub.mode=subscribe&hub.verify_token=local-verification&hub.challenge=321'), '321')
  await request('/hook?hub.mode=subscribe&hub.verify_token=invalid&hub.challenge=321', undefined, 403)
  const run = await launch()
  await service.runOnce()
  const reply = { messages: [{ id: 'msg.1', from: secondPhone, text: { body: ' STOP ' } }] }
  await webhook(reply, false)
  await webhook(reply, true, 'wrong')
  assert.deepEqual(await request('/inbox'), [])
  await webhook(reply)
  await webhook(reply)
  assert.equal((await request('/inbox')).length, 1)
  assert.equal(getContactByPhone(db, secondPhone)?.optedOut, true)
  for (const status of ['delivered', 'sent', 'read', 'read', 'failed'])
    await webhook({ statuses: [{ id: 'wamid.1', recipient_id: testPhone, status }] })
  assert.deepEqual((await byId(run.id)).counts, { read: 1, opted_out: 1 })
  const timeline = (await request('/campaigns/' + run.id + '/results')).rows[0].events
  for (const state of ['submitted','sent','delivered','read']) assert.ok(Number.isFinite(Date.parse(timeline[state])))
  await service.runOnce()
  assert.equal(mocked.posted.length, 1)
  assert.equal(db.prepare("SELECT count(*) n FROM queue_events WHERE status='read'").get()?.n, 1)
})

test('restart pauses pending work, isolates ambiguous submissions, and retries only confirmed failures', async t => {
  const { launch, service, request, db, config, mocked, fetcher, webhook, byId } = await setup(t)
  const run = await launch()
  let release!: () => void
  mocked.post = () => new Promise(resolve => { release = () => resolve(Response.json({ messages: [{ id: 'old' }] })) })
  const inFlight = service.runOnce()
  service.close()
  release()
  await inFlight
  const next = createCampaignService(db, config, { fetcher, autoStart: false })
  t.after(() => next.close())
  assert.equal((await byId(run.id)).state, 'paused')
  assert.deepEqual((await byId(run.id)).counts, { uncertain: 1, pending: 1 })
  await request('/campaigns/' + run.id + '/resume', {})
  mocked.post = async () => Response.json({ error: { code: 131026 } }, { status: 400 })
  await next.runOnce()
  assert.deepEqual(mocked.posted.map(x => x.to), [testPhone, secondPhone])
  assert.deepEqual((await byId(run.id)).counts, { uncertain: 1, failed: 1 })
  const retry = await request('/campaigns/' + run.id + '/retry', {})
  assert.equal(retry.state, 'draft')
  assert.deepEqual((await request('/campaigns/' + retry.id)).contactIds, ['b'])
  await webhook({ statuses: [{ id: 'old', recipient_id: testPhone, status: 'delivered',
    biz_opaque_callback_data: mocked.posted[0].biz_opaque_callback_data }] })
  assert.deepEqual((await byId(run.id)).counts, { delivered: 1, failed: 1 })
})

test('media requires HTTPS and dynamic buttons are excluded from supported templates', async t => {
  const { db } = await setup(t)
  const contact = getContactByPhone(db, testPhone)!
  assert.equal(fromMeta({ ...meta, components: [...meta.components.slice(0, 1),
    { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Details', url: 'https://example.org/{{1}}' }] }] }), null)
  for (const format of ['IMAGE', 'DOCUMENT', 'VIDEO']) {
    const withMedia = fromMeta({ ...meta, components: [...meta.components, { type: 'HEADER', format }] })!
    const draft = { ...base, template: withMedia, mediaUrl: 'https://example.org/media' }
    const payload = JSON.parse(prepareSubmission(draft, contact, 'recipient').payload)
    assert.equal(payload.template.components[0].parameters[0][format.toLowerCase()].link, draft.mediaUrl)
    assert.throws(() => prepareSubmission({ ...draft, mediaUrl: 'http://example.org' }, contact, 'recipient'), /HTTPS/)
  }
})


test('a second worker cannot disturb a running workspace or its in-flight recipient', async t => {
  const { db, config, fetcher, service, launch, byId, mocked } = await setup(t)
  const run = await launch()
  let release!: () => void
  mocked.post = () => new Promise(resolve => { release = () => resolve(Response.json({ messages: [{ id: 'wamid.pending' }] })) })
  const pending = service.runOnce()
  assert.throws(() => createCampaignService(db, config, { fetcher, autoStart: false }), /already running/)
  assert.equal((await byId(run.id)).state, 'running')
  assert.deepEqual((await byId(run.id)).counts, { sending: 1, pending: 1 })
  release()
  await pending
  assert.deepEqual((await byId(run.id)).counts, { submitted: 1, pending: 1 })
  service.close()
  const replacement = createCampaignService(db, config, { fetcher, autoStart: false })
  assert.equal((await byId(run.id)).state, 'paused')
  replacement.close()
})

test('a changed contact after review blocks the whole launch, even when its ID and phone still match', async t => {
  const { db, request, mocked } = await setup(t)
  const digest = await audienceHash(getContacts(db, base.contactIds))
  db.prepare("UPDATE contacts SET fields_json=? WHERE id='b'").run(JSON.stringify({ day: 'Tuesday' }))
  await request('/campaigns/launch', { ...base, confirmed: true }, 400)
  const result = await request('/campaigns/launch', { ...base, confirmed: true, audienceHash: digest }, 409)
  assert.match(result.error, /changed after review/)
  assert.deepEqual(await request('/campaigns'), [])
  assert.equal(mocked.posted.length, 0)
})

test('provider timeouts pause the queue, return uncertain, and can be resolved by a signed receipt', async t => {
  const { launch, service, mocked, byId, webhook, request } = await setup(t)
  mocked.post = async () => { throw new Error('Network timeout') }
  const run = await launch()
  await service.runOnce()
  await service.runOnce()
  assert.equal(mocked.posted.length, 1)
  assert.equal((await byId(run.id)).state, 'paused')
  assert.deepEqual((await byId(run.id)).counts, { uncertain: 1, pending: 1 })
  await webhook({ statuses: [{ id: 'arrived-later', status: 'delivered', recipient_id: testPhone,
    biz_opaque_callback_data: mocked.posted[0].biz_opaque_callback_data }] })
  assert.deepEqual((await byId(run.id)).counts, { delivered: 1, pending: 1 })
  await request('/campaigns/' + run.id + '/stop', {})
  await request('/campaigns/' + run.id + '/retry', {}, 409)
})

test('API distinguishes missing records, invalid actions, provider failures and draft-only deletion', async t => {
  const { request, config, mocked, launch } = await setup(t)
  await request('/campaigns/missing', undefined, 404)
  await request('/campaigns/missing/results', undefined, 404)
  await request('/campaigns/missing/pause', {}, 404)
  const draft = await request('/campaigns', base)
  await request('/campaigns/' + draft.id + '/stop', {}, 409)
  await request('/campaigns/' + draft.id, undefined, 200, {}, 'DELETE')
  await request('/campaigns/' + draft.id, undefined, 404, {}, 'DELETE')
  const active = await launch()
  await request('/campaigns/' + active.id, undefined, 409, {}, 'DELETE')
  await request('/campaigns/launch', { ...base, confirmed: false }, 400)
  const templates = await request('/cloud/templates')
  assert.deepEqual(templates, [template])
  mocked.list = async () => Response.json({ error: 'private' }, { status: 401 })
  const unavailable = await request('/cloud/templates', undefined, 502)
  assert.doesNotMatch(unavailable.error, /private/)
  config.token = ''
  await request('/cloud/templates', undefined, 409)
  await launch({}, 409)
})


test('scheduled cancellation prevents provider submission even after the original due date', async t => {
  const { service, launch, request, mocked, db, byId } = await setup(t)
  const run = await launch({ scheduledAt: new Date(Date.now() + 3600000).toISOString() })
  await request('/campaigns/' + run.id + '/stop', {})
  db.prepare("UPDATE queue_runs SET scheduledAt='2020-01-01' WHERE id=?").run(run.id)
  await service.runOnce()
  assert.equal((await byId(run.id)).state, 'stopped')
  assert.deepEqual((await byId(run.id)).counts, { skipped: 2 })
  assert.equal(mocked.posted.length, 0)
})

test('receipt arriving before submit response wins and cannot be attached to another phone', async t => {
  const { service, launch, webhook, mocked, byId } = await setup(t)
  const run = await launch({ contactIds: ['a'] })
  let release!: () => void
  mocked.post = () => new Promise(resolve => { release = () => resolve(Response.json({ messages: [{ id: 'wamid.early' }] })) })
  const pending = service.runOnce()
  const receipt = { id: 'wamid.early', status: 'read', biz_opaque_callback_data: mocked.posted[0].biz_opaque_callback_data }
  await webhook({ statuses: [{ ...receipt, recipient_id: secondPhone }] })
  assert.deepEqual((await byId(run.id)).counts, { sending: 1 })
  await webhook({ statuses: [{ ...receipt, recipient_id: testPhone }] })
  release()
  await pending
  assert.equal((await byId(run.id)).state, 'completed')
  assert.deepEqual((await byId(run.id)).counts, { read: 1 })
})

