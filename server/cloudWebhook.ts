import { createHmac, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import express from 'express'
import type { CloudConfig } from './cloud.ts'
import { getContactByPhone, optOutPhone } from './contacts.ts'
import { senderKey, type QueueStore } from './queueStore.ts'

interface Message {
  from: string
  id: string
  timestamp?: string
  type?: string
  text?: { body?: string }
  button?: { text?: string; payload?: string }
  interactive?: { button_reply?: { title?: string; id?: string }; list_reply?: { title?: string; id?: string } }
}
interface Receipt {
  id: string
  status: 'sent' | 'delivered' | 'read' | 'failed'
  recipient_id?: string
  timestamp?: string
  biz_opaque_callback_data?: string
  errors?: { code?: number }[]
}
interface Change {
  field: string
  value: { metadata?: { phone_number_id?: string }; statuses?: Receipt[]; messages?: Message[] }
}
interface WebhookEvent {
  object: string
  entry?: { id: string; changes?: Change[] }[]
}

function eventTime(timestamp?: string) {
  const millis = Number(timestamp) * 1000
  return new Date(Number.isFinite(millis) && millis > 0 && millis < 8.64e15 ? millis : Date.now()).toISOString()
}

export function createWebhook(db: DatabaseSync, config: CloudConfig, store: QueueStore) {
  function inbound(m: Message) {
    if (typeof m?.from !== 'string' || !/^[1-9]\d{6,14}$/.test(m.from) || typeof m.id !== 'string' || !m.id) return
    const reply = m.interactive?.button_reply ?? m.interactive?.list_reply
    const text = (m.text?.body ?? m.button?.text ?? reply?.title ?? '[' + (m.type || 'message') + ']').slice(0, 8192)
    const contact = getContactByPhone(db, m.from)
    const insert = db.prepare('INSERT OR IGNORE INTO queue_inbox(id,phone,name,text,at) VALUES(?,?,?,?,?)')
      .run(m.id, m.from, contact?.name || '', text, eventTime(m.timestamp))
    if (!insert.changes) return
    const requested = [text, m.button?.payload, reply?.id].some(s =>
      typeof s === 'string' && /^(stop(?:\s+all)?|unsubscribe|opt[ _-]?out|end|quit|cancel)[.!\s]*$/i.test(s.trim()))
    if (!requested) return
    optOutPhone(db, m.from)
    const rows = db.prepare("SELECT id,campaignId FROM queue_targets WHERE phone=? AND status='pending'").all(m.from)
    for (const row of rows) {
      store.record(String(row.id), 'opted_out', 'Opted out via WhatsApp before submission.')
      store.settle(String(row.campaignId))
    }
  }

  function receipt(r: Receipt) {
    if (typeof r?.id !== 'string' || !r.id || !['sent', 'delivered', 'read', 'failed'].includes(r.status)) return
    const opaque = typeof r.biz_opaque_callback_data === 'string' ? r.biz_opaque_callback_data : ''
    const target = db.prepare(`SELECT t.id,t.campaignId,t.phone FROM queue_targets t JOIN queue_runs q ON q.id=t.campaignId
      WHERE q.sender=? AND (t.providerId=? OR (t.providerId IS NULL AND t.id=? AND t.status IN ('sending','uncertain')))
      ORDER BY t.providerId IS NULL LIMIT 1`).get(senderKey(config), r.id, opaque)
    if (!target || (r.recipient_id && target.phone !== r.recipient_id)) return
    const code = r.errors?.[0]?.code
    const note = r.status === 'failed'
      ? 'Delivery failed' + (Number.isInteger(code) ? ' (Meta code ' + code + ')' : '') + '.'
      : 'WhatsApp confirmed ' + r.status + '.'
    store.record(String(target.id), r.status, note, r.id, eventTime(r.timestamp))
    store.settle(String(target.campaignId))
  }

  const router = express.Router()
  router.get('/', (req, res) => {
    const token = req.query['hub.verify_token']
    const challenge = req.query['hub.challenge']
    if (req.query['hub.mode'] !== 'subscribe' || !config.verifyToken || typeof token !== 'string' ||
        typeof challenge !== 'string' || Buffer.byteLength(token) !== Buffer.byteLength(config.verifyToken) ||
        !timingSafeEqual(Buffer.from(token), Buffer.from(config.verifyToken))) {
      res.sendStatus(403)
      return
    }
    res.type('text/plain').send(challenge)
  })

  router.post('/', express.raw({ type: 'application/json', limit: '3mb', inflate: false }), (req, res) => {
    if (!config.appSecret || !config.wabaId || !config.phoneId) { res.sendStatus(503); return }
    const signature = req.get('x-hub-signature-256') || ''
    if (!Buffer.isBuffer(req.body) || !/^sha256=[a-f0-9]{64}$/i.test(signature)) { res.sendStatus(403); return }
    const expected = createHmac('sha256', config.appSecret).update(req.body).digest()
    if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'))) { res.sendStatus(403); return }
    let payload: WebhookEvent
    try { payload = JSON.parse(req.body.toString('utf8')) } catch { res.sendStatus(400); return }
    try {
      if (payload?.object === 'whatsapp_business_account' && Array.isArray(payload.entry)) {
        store.atomic(() => {
          for (const entry of payload.entry!) {
            if (entry?.id !== config.wabaId || !Array.isArray(entry.changes)) continue
            for (const change of entry.changes) {
              const value = change?.value
              if (change?.field !== 'messages' || value?.metadata?.phone_number_id !== config.phoneId) continue
              if (Array.isArray(value.messages)) value.messages.forEach(inbound)
              if (Array.isArray(value.statuses)) value.statuses.forEach(receipt)
            }
          }
        })
      }
      res.sendStatus(200)
    } catch {
      // Do not acknowledge a failed transaction. Meta may redeliver the event.
      res.sendStatus(500)
    }
  })
  return router
}

