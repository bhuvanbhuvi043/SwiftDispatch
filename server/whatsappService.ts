import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import express, { type Request, type Response } from 'express'
import { getContactByPhone, isSuppressed } from './contacts.ts'
import { assertConfigured, CampaignError, listTemplates, submit, verifyTemplate, type CloudConfig } from './cloud.ts'
import { createWebhook } from './cloudWebhook.ts'
import { createQueueStore, eligible, readDraft, senderKey, type Target, type WorkerRun } from './queueStore.ts'

type Options = { fetcher?: typeof fetch; autoStart?: boolean; intervalMs?: number }
type Handler = (req: Request, res: Response) => unknown
function endpoint(handler: Handler) {
  return async (req: Request, res: Response) => {
    try {
      await handler(req, res)
    } catch (error) {
      if (error instanceof CampaignError) res.status(error.status).json({ error: error.message })
      else res.status(500).json({ error: 'Could not complete the campaign operation. Check server storage and try again.' })
    }
  }
}

export function createCampaignService(db: DatabaseSync, config: CloudConfig, options: Options = {}) {
  const store = createQueueStore(db)
  const router = express.Router()
  const webhook = createWebhook(db, config, store)
  const fetcher = options.fetcher ?? fetch
  const verifiedAt = new Map<string, number>()
  let closed = false
  let busy = false
  let lastRun = ''

  const hasActive = () => !!db.prepare("SELECT 1 FROM queue_runs WHERE state IN ('running','paused','scheduled','stopping') LIMIT 1").get()
  const active = (id: string) => db.prepare("SELECT 1 FROM queue_runs WHERE id=? AND state='running'").get(id)

  // A single worker owns the pending -> sending transition. Every post-await write is scoped
  // to the immutable recipient ID, even if a user has since stopped or launched another run.
  async function runOnce() {
    if (closed || busy) return
    busy = true
    let run: WorkerRun | undefined
    try {
      run = db.prepare(`SELECT id,sender,state,test FROM queue_runs
        WHERE state='running' OR (state='scheduled' AND scheduledAt<=?)
        ORDER BY id<=?,id LIMIT 1`).get(new Date().toISOString(), lastRun) as unknown as WorkerRun | undefined
      if (!run) return
      const { id, sender } = run
      lastRun = id
      if (run.state === 'scheduled') store.transition(id, 'running')
      const settings = { ...config }
      assertConfigured(settings)
      if (sender !== senderKey(settings)) throw new CampaignError('Reconnect the original WhatsApp account before resuming.')
      if (Date.now() - (verifiedAt.get(id) ?? 0) > 300000) {
        await verifyTemplate(settings, fetcher, store.draft(id))
        if (closed || !active(id)) return
        if (!isDeepStrictEqual(settings, config)) throw new CampaignError('WhatsApp settings changed. Review before resuming.')
        verifiedAt.set(id, Date.now())
      }

      // No asynchronous work between the final consent/stop check and issuing the POST.
      const target = store.atomic(() => {
        if (!active(id)) return
        const t = db.prepare(`SELECT id,campaignId,contactId,phone,payload,consentAt FROM queue_targets
          WHERE campaignId=? AND status='pending' ORDER BY ordinal LIMIT 1`).get(id) as unknown as Target | undefined
        if (!t) { store.settle(id); return }
        const live = getContactByPhone(db, t.phone)
        if (!eligible(live) || live.id !== t.contactId || live.consentAt !== t.consentAt ||
            (run!.test && t.phone !== settings.testPhone)) {
          const optedOut = isSuppressed(db, t.phone)
          store.record(t.id, optedOut ? 'opted_out' : 'skipped', optedOut ? 'Opted out before submission.'
            : 'Contact, consent or test-number authorization changed before submission.')
          store.settle(id)
          return
        }
        store.record(t.id, 'sending', 'Submitting to Meta.')
        return t
      })
      if (!target) return
      const response = await submit(settings, fetcher, target.payload)
      if (closed) return
      store.atomic(() => {
        store.record(target.id, response.status, response.note, response.providerId)
        store.settle(id)
        if (response.pause && active(id)) store.transition(id, 'paused', response.note)
      })
      if (!active(id)) verifiedAt.delete(id)
    } catch (err) {
      if (closed || !run) return
      const id = run.id
      const reason = err instanceof CampaignError ? err.message : 'Queue operation interrupted. Review before resuming.'
      store.atomic(() => {
        for (const t of db.prepare("SELECT id FROM queue_targets WHERE campaignId=? AND status='sending'").all(id))
          store.record(String(t.id), 'uncertain', 'Submission interrupted. Check receipts before resending.')
        store.settle(id)
        if (active(id)) store.transition(id, 'paused', reason)
      })
      verifiedAt.delete(id)
    } finally {
      busy = false
    }
  }

  router.get('/cloud/templates', endpoint(async (_req, res) => {
    res.json(await listTemplates({ ...config }, fetcher))
  }))
  router.get('/campaigns', endpoint((_req, res) => res.json(store.summaries())))
  router.get('/campaigns/:id', endpoint((req, res) => res.json(store.draft(req.params.id))))
  router.get('/campaigns/:id/results', endpoint((req, res) => res.json(store.results(req.params.id, req.query))))
  router.get('/inbox', endpoint((_req, res) => {
    res.json(db.prepare('SELECT id,phone,name,text,at FROM queue_inbox ORDER BY at DESC,rowid DESC').all())
  }))
  router.post('/campaigns', endpoint((req, res) => {
    res.json(store.atomic(() => store.save(readDraft(req.body))))
  }))
  router.post('/campaigns/launch', endpoint(async (req, res) => {
    if (req.body?.confirmed !== true) throw new CampaignError('Review the audience and confirm before sending.')
    if (req.body?.test !== undefined && typeof req.body.test !== 'boolean') throw new CampaignError('Invalid test selection.')
    const test = req.body.test === true
    const d = readDraft(req.body)
    const reviewedHash = req.body.audienceHash
    if (typeof reviewedHash !== 'string' || !/^[0-9a-f]{64}$/.test(reviewedHash))
      throw new CampaignError('Refresh contacts and review the audience before sending.')
    const settings = { ...config }
    d.template = await verifyTemplate(settings, fetcher, d)
    if (closed || !isDeepStrictEqual(settings, config)) throw new CampaignError('WhatsApp settings changed. Review and try again.', 409)
    const result = store.atomic(() => store.launch(d, settings, test, reviewedHash, req.get('x-idempotency-key')))
    if (result.state === 'running') verifiedAt.set(result.id, Date.now())
    res.json(result)
  }))
  router.post('/campaigns/:id/:action', endpoint((req, res) => {
    const { id, action } = req.params
    if (action === 'resume') {
      assertConfigured(config)
      if (db.prepare('SELECT sender FROM queue_runs WHERE id=?').get(id)?.sender !== senderKey(config))
        throw new CampaignError('Restore the original WhatsApp account before resuming.', 409)
    }
    const result = store.atomic(() => store.action(id, action))
    if (['resume', 'stop', 'pause'].includes(action)) verifiedAt.delete(id)
    res.json(result)
  }))
  router.delete('/campaigns/:id', endpoint((req, res) => {
    if (store.summary(req.params.id).state !== 'draft') throw new CampaignError('Only drafts can be deleted.', 409)
    const removed = db.prepare("DELETE FROM queue_runs WHERE id=? AND state='draft'").run(req.params.id)
    if (!removed.changes) throw new CampaignError('Only existing drafts can be deleted.', 409)
    res.json({ ok: true })
  }))

  const timer = options.autoStart === false ? null : setInterval(() => {
    void runOnce().catch(() => { console.error('Campaign worker could not update storage. Check database availability.') })
  }, options.intervalMs ?? 350)
  timer?.unref()
  return {
    router, webhook, hasActive, runOnce,
    close() {
      closed = true
      if (timer) clearInterval(timer)
      store.release()
    },
  }
}

