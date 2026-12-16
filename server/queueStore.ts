import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Campaign, Contact, Draft, Outcome, Result, RunState } from '../src/types.ts'
import { audienceData } from '../src/utils/audience.ts'
import { getContacts } from './contacts.ts'
import { CampaignError, prepareSubmission, type CloudConfig } from './cloud.ts'

const MAX_CONTACTS = 20000
const now = () => new Date().toISOString()
const hash = (input: unknown) => createHash('sha256').update(JSON.stringify(input)).digest('hex')
const conflict = (message: string): never => { throw new CampaignError(message, 409) }

export function readDraft(body: unknown): Draft {
  if (!body || typeof body !== 'object') throw new CampaignError('Provide a campaign draft.')
  const d = body as Draft
  if (typeof d.name !== 'string' || !d.name.trim() || d.name.length > 160)
    throw new CampaignError('Enter a campaign name of up to 160 characters.')
  if (d.id !== undefined && (typeof d.id !== 'string' || !d.id)) throw new CampaignError('Invalid draft ID.')
  if (typeof d.body !== 'string' || d.body.length > 4096) throw new CampaignError('Body must be at most 4096 characters.')
  if (!Array.isArray(d.contactIds) || d.contactIds.length > MAX_CONTACTS ||
      d.contactIds.some(id => typeof id !== 'string' || !id || id.length > 160))
    throw new CampaignError('Select up to 20,000 contacts per campaign.')
  if (new Set(d.contactIds).size !== d.contactIds.length) throw new CampaignError('Remove duplicate recipients.')
  if (!d.bindings || typeof d.bindings !== 'object' || Array.isArray(d.bindings) ||
      Object.entries(d.bindings).some(([k, v]) => !k || k.length > 100 || typeof v !== 'string' || v.length > 4096))
    throw new CampaignError('Invalid template bindings.')
  if (d.template != null && (typeof d.template.name !== 'string' || typeof d.template.language !== 'string' ||
      typeof d.template.body !== 'string' || !Array.isArray(d.template.params) ||
      d.template.params.some(k => typeof k !== 'string') ||
      (d.template.header != null && !['image', 'document', 'video'].includes(d.template.header)) ||
      (d.template.headerText != null && typeof d.template.headerText !== 'string') ||
      (d.template.footer != null && typeof d.template.footer !== 'string') ||
      (d.template.buttons != null && (!Array.isArray(d.template.buttons) || d.template.buttons.some(b => typeof b !== 'string')))))
    throw new CampaignError('Invalid template. Reload approved templates.')
  if (d.mediaUrl != null && (typeof d.mediaUrl !== 'string' || d.mediaUrl.length > 4096))
    throw new CampaignError('Invalid media URL.')
  let scheduledAt = null
  if (d.scheduledAt != null && d.scheduledAt !== '') {
    if (typeof d.scheduledAt !== 'string' || !Number.isFinite(Date.parse(d.scheduledAt)) ||
        !/(Z|[+-]\d{2}:\d{2})$/.test(d.scheduledAt)) throw new CampaignError('Choose a valid scheduled date and time.')
    scheduledAt = new Date(d.scheduledAt).toISOString()
  }
  return {
    id: d.id, revision: d.revision, name: d.name.trim(), body: d.body, contactIds: d.contactIds,
    template: d.template ?? undefined, bindings: d.bindings, mediaUrl: d.mediaUrl || '', scheduledAt,
  }
}

export function eligible(c: Contact | undefined): c is Contact {
  return !!c && !!c.consent && !!c.consentSource?.trim() && !!c.consentAt && !c.optedOut
}

export type Target = Result & { campaignId: string; contactId: string; payload: string; consentAt: string }
export type WorkerRun = { id: string; sender: string; state: RunState; test: number }
export function senderKey(c: CloudConfig) { return c.wabaId + '/' + c.phoneId }

export function createQueueStore(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS queue_runs(
      id TEXT PRIMARY KEY, name TEXT NOT NULL, state TEXT NOT NULL, total INTEGER NOT NULL, draft TEXT NOT NULL,
      revision INTEGER NOT NULL, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, scheduledAt TEXT, finishedAt TEXT,
      reason TEXT, test INTEGER NOT NULL, sender TEXT, fingerprint TEXT, launchedAt TEXT, requestKey TEXT UNIQUE
    );
    CREATE INDEX IF NOT EXISTS queue_state ON queue_runs(state,scheduledAt);
    CREATE INDEX IF NOT EXISTS queue_fingerprint ON queue_runs(fingerprint,launchedAt);
    CREATE TABLE IF NOT EXISTS queue_targets(
      id TEXT PRIMARY KEY, campaignId TEXT NOT NULL REFERENCES queue_runs(id), ordinal INTEGER NOT NULL,
      contactId TEXT NOT NULL, phone TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL,
      note TEXT NOT NULL, updatedAt TEXT NOT NULL, message TEXT NOT NULL, providerId TEXT UNIQUE, payload TEXT NOT NULL,
      consentSource TEXT NOT NULL, consentAt TEXT NOT NULL, UNIQUE(campaignId, phone)
    );
    CREATE INDEX IF NOT EXISTS queue_pending ON queue_targets(campaignId,status,ordinal);
    CREATE INDEX IF NOT EXISTS queue_order ON queue_targets(campaignId,ordinal);
    CREATE INDEX IF NOT EXISTS queue_phones ON queue_targets(phone,status);
    CREATE TABLE IF NOT EXISTS queue_events(
      targetId TEXT NOT NULL REFERENCES queue_targets(id), status TEXT NOT NULL, at TEXT NOT NULL, note TEXT NOT NULL,
      PRIMARY KEY(targetId,status)
    );
    CREATE TABLE IF NOT EXISTS queue_inbox(
      id TEXT PRIMARY KEY, phone TEXT NOT NULL, name TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS queue_inbox_time ON queue_inbox(at);
    CREATE TABLE IF NOT EXISTS queue_owner(singleton INTEGER PRIMARY KEY CHECK(singleton=1), pid INTEGER NOT NULL, owner TEXT NOT NULL);
  `)

  function atomic<T>(fn: () => T): T {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }

  function summaries(id?: string) {
    const rows = db.prepare(`SELECT id,name,state,total,revision,createdAt,updatedAt,scheduledAt,finishedAt,reason,test
      FROM queue_runs ${id ? 'WHERE id=?' : ''} ORDER BY createdAt DESC,rowid DESC`).all(...(id ? [id] : []))
    const counts = db.prepare('SELECT status,count(*) AS n FROM queue_targets WHERE campaignId=? GROUP BY status')
    return rows.map(row => ({
      ...row, test: !!row.test, counts: Object.fromEntries(counts.all(row.id!).map(c => [c.status, c.n])),
    } as unknown as Campaign))
  }

  function summary(id: string) {
    const row = summaries(id)[0]
    if (!row) throw new CampaignError('Campaign not found.', 404)
    return row
  }

  function draft(id: string): Draft {
    const row = db.prepare('SELECT draft,revision FROM queue_runs WHERE id=?').get(id)
    if (!row) throw new CampaignError('Campaign not found.', 404)
    return { ...JSON.parse(String(row.draft)), id, revision: Number(row.revision) }
  }

  function checkDraft(d: Draft) {
    if (!d.id) return
    const existing = summary(d.id)
    if (existing.state !== 'draft') conflict('Launched campaigns are immutable. Duplicate it to create a draft.')
    if (existing.revision !== d.revision) conflict('This draft changed elsewhere. Reopen it before continuing.')
  }

  function save(d: Draft) {
    checkDraft(d)
    const id = d.id || randomUUID()
    const at = now()
    if (d.id) {
      db.prepare(`UPDATE queue_runs SET name=?,draft=?,total=?,revision=revision+1,updatedAt=?,scheduledAt=?
        WHERE id=? AND state='draft'`).run(d.name, JSON.stringify(d), d.contactIds.length, at, d.scheduledAt ?? null, id)
    } else {
      db.prepare(`INSERT INTO queue_runs(id,name,state,total,draft,revision,createdAt,updatedAt,scheduledAt,test)
        VALUES(?,?,'draft',?,?,1,?,?,?,0)`).run(id, d.name, d.contactIds.length, JSON.stringify(d), at, at, d.scheduledAt ?? null)
    }
    return summary(id)
  }

  function launch(input: Draft, config: CloudConfig, test: boolean, reviewedHash: string, requestKey?: string) {
    const d = { ...input }
    if (!d.contactIds.length) throw new CampaignError('Select at least one opted-in contact.')
    if (test) {
      if (!config.testPhone || d.contactIds.length !== 1) throw new CampaignError('Select the configured test contact only.')
      d.id = undefined
      d.revision = undefined
      d.scheduledAt = null
    }
    if (d.scheduledAt && Date.parse(d.scheduledAt) <= Date.now()) throw new CampaignError('Choose a future time or send now.')
    if (requestKey && requestKey.length > 160) throw new CampaignError('Invalid request key.')
    const sender = senderKey(config)
    const fingerprint = hash([sender, test, [...d.contactIds].sort(), d.template?.name, d.template?.language,
      d.body, Object.entries(d.bindings).sort(), d.mediaUrl, d.scheduledAt])
    if (requestKey) {
      const existing = db.prepare('SELECT id,fingerprint FROM queue_runs WHERE requestKey=?').get(requestKey)
      if (existing) {
        if (existing.fingerprint !== fingerprint) conflict('That request key was used for another campaign.')
        return summary(String(existing.id))
      }
    }
    checkDraft(d)
    if (db.prepare('SELECT 1 FROM queue_runs WHERE fingerprint=? AND launchedAt>=?').get(
      fingerprint, new Date(Date.now() - 30000).toISOString())) {
      conflict('A matching campaign was just launched. Check campaign history before trying again.')
    }
    const contacts = getContacts(db, d.contactIds)
    if (contacts.length !== d.contactIds.length) conflict('Some selected contacts no longer exist. Review the audience.')
    if (test && contacts[0]?.phone !== config.testPhone) throw new CampaignError('Use the configured test number only.')
    if (createHash('sha256').update(audienceData(contacts)).digest('hex') !== reviewedHash)
      conflict('The selected contacts changed after review. Refresh contacts and review the audience again.')
    const id = save(d).id
    const at = now()
    const insert = db.prepare(`INSERT INTO queue_targets(id,campaignId,ordinal,contactId,phone,name,status,note,
      updatedAt,message,payload,consentSource,consentAt) VALUES(?,?,?,?,?,?,'pending','',?,?,?,?,?)`)
    const phones = new Set<string>()
    for (const [ordinal, c] of contacts.entries()) {
      if (!eligible(c)) conflict('Each recipient needs documented consent and must not have opted out.')
      if (phones.has(c.phone)) conflict('Duplicate numbers found. Review the audience.')
      phones.add(c.phone)
      const targetId = randomUUID()
      const { message, payload } = prepareSubmission(d, c, targetId)
      insert.run(targetId, id, ordinal, c.id, c.phone, c.name, at, message, payload, c.consentSource, c.consentAt!)
    }
    db.prepare(`UPDATE queue_runs SET state=?,test=?,sender=?,fingerprint=?,launchedAt=?,requestKey=?,updatedAt=?
      WHERE id=?`).run(d.scheduledAt ? 'scheduled' : 'running', test ? 1 : 0, sender, fingerprint, at, requestKey || null, at, id)
    return summary(id)
  }

  function record(id: string, status: Outcome, note: string, providerId?: string, at = now()) {
    const target = db.prepare('SELECT campaignId,status,providerId FROM queue_targets WHERE id=?').get(id)
    if (!target || (target.providerId && providerId && target.providerId !== providerId)) return
    if (!db.prepare('INSERT OR IGNORE INTO queue_events(targetId,status,at,note) VALUES(?,?,?,?)').run(id, status, at, note).changes) return
    // A receipt can beat the original POST response, or arrive out of chronological order.
    const rank: Record<Outcome, number> = {
      pending: 0, sending: 1, uncertain: 2, submitted: 3, sent: 4, failed: 5, delivered: 6, read: 7, skipped: 8, opted_out: 8,
    }
    if (rank[status] <= rank[target.status as Outcome]) return
    const updatedAt = now()
    db.prepare('UPDATE queue_targets SET status=?,note=?,updatedAt=?,providerId=coalesce(providerId,?) WHERE id=?')
      .run(status, note, updatedAt, providerId ?? null, id)
    db.prepare('UPDATE queue_runs SET updatedAt=? WHERE id=?').run(updatedAt, target.campaignId!)
  }

  function transition(id: string, state: RunState, reason: string | null = null) {
    const at = now()
    db.prepare('UPDATE queue_runs SET state=?,updatedAt=?,finishedAt=?,reason=? WHERE id=?')
      .run(state, at, state === 'completed' || state === 'stopped' ? at : null, reason, id)
  }

  function settle(id: string) {
    const state = db.prepare('SELECT state FROM queue_runs WHERE id=?').get(id)?.state
    if (!state || ['draft', 'stopped', 'completed'].includes(String(state))) return
    if (!db.prepare("SELECT 1 FROM queue_targets WHERE campaignId=? AND status IN ('pending','sending') LIMIT 1").get(id))
      transition(id, state === 'stopping' ? 'stopped' : 'completed')
  }

  function action(id: string, verb: string) {
    const { state } = summary(id)
    if (verb === 'retry' || verb === 'duplicate') {
      const d = draft(id)
      if (verb === 'retry') {
        if (state !== 'completed' && state !== 'stopped') conflict('Finish the campaign before creating a retry draft.')
        const failed = db.prepare("SELECT contactId FROM queue_targets WHERE campaignId=? AND status='failed' ORDER BY ordinal")
          .all(id).map(r => String(r.contactId))
        if (!failed.length) conflict('No confirmed failures to retry. Uncertain submissions are excluded.')
        d.contactIds = failed
      }
      return save({ ...d, id: undefined, revision: undefined, scheduledAt: null,
        name: ((verb === 'retry' ? 'Retry · ' : 'Copy · ') + d.name).slice(0, 160) })
    }
    if (verb === 'pause' && state === 'running') transition(id, 'paused', 'Paused by operator.')
    else if (verb === 'resume' && state === 'paused') transition(id, 'running')
    else if (verb === 'stop' && ['paused', 'running', 'scheduled'].includes(state)) {
      transition(id, 'stopping', 'Waiting for any in-flight request to finish.')
      const at = now()
      db.prepare(`INSERT INTO queue_events(targetId,status,at,note)
        SELECT id,'skipped',?,'Stopped before submission.' FROM queue_targets WHERE campaignId=? AND status='pending'`).run(at, id)
      db.prepare(`UPDATE queue_targets SET status='skipped',updatedAt=?,note='Stopped before submission.'
        WHERE campaignId=? AND status='pending'`).run(at, id)
      settle(id)
    } else conflict('That action is not available for a ' + state + ' campaign.')
    return summary(id)
  }

  function results(id: string, query: Record<string, unknown>) {
    if (!db.prepare('SELECT 1 FROM queue_runs WHERE id=?').get(id)) throw new CampaignError('Campaign not found.', 404)
    const limit = Math.max(1, Math.min(MAX_CONTACTS, Math.floor(Number(query.size)) || 50))
    const offset = (Math.max(1, Math.min(MAX_CONTACTS, Math.floor(Number(query.page)) || 1)) - 1) * limit
    const search = String(query.q || '').trim().slice(0, 200).toLowerCase()
    let where = 'campaignId=?'
    const params = [id]
    if (query.status && query.status !== 'all') { where += ' AND status=?'; params.push(String(query.status)) }
    if (search) {
      where += ' AND (instr(lower(name),?)>0 OR instr(phone,?)>0 OR instr(lower(note),?)>0)'
      params.push(search, search.replace(/^\+/, ''), search)
    }
    const total = Number(db.prepare('SELECT count(*) AS n FROM queue_targets WHERE ' + where).get(...params)?.n)
    const rows = db.prepare(`SELECT id,phone,name,status,note,updatedAt,message,providerId,
      (SELECT json_group_object(e.status,e.at) FROM queue_events e WHERE e.targetId=queue_targets.id) AS events
      FROM queue_targets WHERE ${where} ORDER BY ordinal LIMIT ? OFFSET ?`).all(...params, limit, offset)
      .map(r => ({...r, events:JSON.parse(String(r.events??'{}'))}))
    return { rows, total }
  }

  // This local workspace has exactly one worker. A second process must not mistake
  // an active request for a crash just because it opened the same SQLite file.
  const owner = randomUUID()
  atomic(() => {
    const previous = db.prepare('SELECT pid FROM queue_owner WHERE singleton=1').get()
    if (previous) {
      let running = true
      try { process.kill(Number(previous.pid), 0) }
      catch (err) { running = (err as NodeJS.ErrnoException).code !== 'ESRCH' }
      if (running) throw new Error('SwiftDispatch is already running for this workspace. Open the existing window.')
    }
    db.prepare('INSERT OR REPLACE INTO queue_owner(singleton,pid,owner) VALUES(1,?,?)').run(process.pid, owner)
    // A process failure with an in-flight request is ambiguous. Never replay it automatically.
    for (const row of db.prepare("SELECT id FROM queue_targets WHERE status='sending'").all())
      record(String(row.id), 'uncertain', 'Interrupted during submission. Check delivery receipts before resending.')
    for (const row of db.prepare("SELECT id,state FROM queue_runs WHERE state IN ('running','paused','stopping')").all()) {
      const id = String(row.id)
      if (row.state === 'running') transition(id, 'paused', 'Server restarted. Review results before resuming.')
      settle(id)
    }
  })

  function release() {
    if (db.isOpen) db.prepare('DELETE FROM queue_owner WHERE owner=?').run(owner)
  }

  return { atomic, summary, summaries, draft, save, launch, record, transition, settle, action, results, release }
}

export type QueueStore = ReturnType<typeof createQueueStore>

