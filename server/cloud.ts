import { isDeepStrictEqual } from 'node:util'
import type { CloudTemplate, Contact, Draft, HeaderKind } from '../src/types.ts'
import { renderDraft, resolveParam } from '../src/utils/render.ts'

export interface CloudConfig {
  token: string
  phoneId: string
  wabaId: string
  version: string
  appSecret: string
  verifyToken: string
  testPhone: string
}

export class CampaignError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

export function assertConfigured(config: CloudConfig, sending = true) {
  if (!config.token || !/^\d+$/.test(config.wabaId) || !/^v\d+\.\d+$/.test(config.version) ||
      (sending && (!/^\d+$/.test(config.phoneId) || !config.appSecret || !config.verifyToken))) {
    throw new CampaignError(sending
      ? 'Complete WhatsApp Cloud and webhook settings before sending.'
      : 'Set the WhatsApp Business Account ID, Graph API version and access token first.', 409)
  }
}

type MetaButton = { type: string; text?: string; url?: string }
type MetaPart = { type: string; text?: string; format?: string; buttons?: MetaButton[] }
type MetaTemplate = { name: string; language: string; status: string; components: MetaPart[] }
const unresolved = /\{\{|\}\}/

// Only advertise formats this client can faithfully render and submit.
export function fromMeta(t: MetaTemplate): CloudTemplate | null {
  if (t?.status !== 'APPROVED' || !t.name || !t.language || !Array.isArray(t.components)) return null
  const out: CloudTemplate = { name: t.name, language: t.language, body: '', params: [] }
  const seen = new Set<string>()
  for (const p of t.components) {
    if (seen.has(p.type)) return null
    seen.add(p.type)
    if (p.type === 'BODY' && typeof p.text === 'string') {
      out.body = p.text
      const keys = new Set<string>()
      const rest = p.text.replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*|[1-9]\d*)\s*\}\}/g, (_, key) => {
        keys.add(key)
        return ''
      })
      if (unresolved.test(rest)) return null
      out.params = [...keys]
      if (out.params.some(k => /^\d+$/.test(k))) {
        out.params.sort((a, b) => Number(a) - Number(b))
        if (out.params.some((key, i) => key !== String(i + 1))) return null
      }
    } else if (p.type === 'HEADER' && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(p.format || '')) {
      out.header = p.format!.toLowerCase() as HeaderKind
    } else if (p.type === 'HEADER' && p.format === 'TEXT' && p.text && !unresolved.test(p.text)) {
      out.headerText = p.text
    } else if (p.type === 'FOOTER' && p.text && !unresolved.test(p.text)) {
      out.footer = p.text
    } else if (p.type === 'BUTTONS' && Array.isArray(p.buttons)) {
      if (p.buttons.some(b => !['QUICK_REPLY', 'URL', 'PHONE_NUMBER'].includes(b.type) ||
          !b.text || unresolved.test(b.text) || (b.type === 'URL' && (!b.url || unresolved.test(b.url))))) return null
      out.buttons = p.buttons.map(b => b.text!)
    } else return null
  }
  return out.body.trim() ? out : null
}

const auth = (c: CloudConfig) => ({ Authorization: 'Bearer ' + c.token, 'Content-Type': 'application/json' })
const graph = 'https://graph.facebook.com/'

export async function listTemplates(config: CloudConfig, fetcher: typeof fetch, name?: string) {
  assertConfigured(config, false)
  const url = new URL(graph + config.version + '/' + config.wabaId + '/message_templates')
  url.searchParams.set('fields', 'name,language,status,components')
  url.searchParams.set('limit', '100')
  if (name) url.searchParams.set('name', name)
  const items: CloudTemplate[] = []
  const signal = AbortSignal.timeout(20000)
  // Rebuild pagination with a cursor so credentials never follow a provider-supplied link.
  for (let page = 0; page < 100; page++) {
    try {
      const response = await fetcher(url.href, { headers: auth(config), redirect: 'error', signal })
      if (!response.ok) throw new CampaignError('Meta could not list approved templates (HTTP ' +
        response.status + '). Check the account ID and template management permission.', 502)
      const payload = await response.json() as {
        data: MetaTemplate[]; paging?: { next?: string; cursors?: { after?: string } }
      }
      if (!Array.isArray(payload.data)) throw new Error('Unexpected response')
      for (const meta of payload.data) {
        const t = fromMeta(meta)
        if (t) items.push(t)
      }
      if (!payload.paging?.next) return items
      const after = payload.paging.cursors?.after
      if (!after || url.searchParams.get('after') === after) throw new Error('Invalid cursor')
      url.searchParams.set('after', after)
    } catch (error) {
      if (error instanceof CampaignError) throw error
      throw new CampaignError('Could not verify approved templates with Meta. Check your connection and try again.', 502)
    }
  }
  throw new CampaignError('The template list is too large to verify safely.', 502)
}

export async function verifyTemplate(config: CloudConfig, fetcher: typeof fetch, draft: Draft) {
  assertConfigured(config)
  const t = draft.template
  if (!t || !t.name || !t.language || t.body !== draft.body) {
    throw new CampaignError('Select an approved template with its exact approved body before sending.')
  }
  const approved = (await listTemplates(config, fetcher, t.name)).find(x => x.name === t.name && x.language === t.language)
  if (!approved || !isDeepStrictEqual(approved, t)) {
    throw new CampaignError('This template is unavailable or has changed. Reload approved templates and review it again.', 409)
  }
  if (approved.params.some(k => !Object.hasOwn(draft.bindings, k) || !draft.bindings[k]?.trim()) ||
      Object.keys(draft.bindings).some(k => !approved.params.includes(k))) {
    throw new CampaignError('Map each approved template parameter exactly once.')
  }
  return approved
}

export function prepareSubmission(draft: Draft, c: Contact, targetId: string) {
  const t = draft.template!
  const components: object[] = []
  if (t.header) {
    const link = resolveParam(draft.mediaUrl || '', c).trim()
    const url = URL.canParse(link) ? new URL(link) : null
    if (/[{}]/.test(link) || !url || url.protocol !== 'https:' || url.username || url.password || link.length > 4096) {
      throw new CampaignError('Provide a valid HTTPS media URL for every recipient. Check +' + c.phone + '.')
    }
    components.push({ type: 'header', parameters: [{ type: t.header, [t.header]: { link } }] })
  }
  if (t.params.length) {
    components.push({ type: 'body', parameters: t.params.map(key => {
      const text = resolveParam(draft.bindings[key], c)
      if (!text.trim() || unresolved.test(text) || /[\r\n\t]| {4}/.test(text) || text.length > 1024) {
        throw new CampaignError('Missing or invalid value for {{' + key + '}} on +' + c.phone + '. Check the field mapping.')
      }
      return { type: 'text', text, ...(/^\d+$/.test(key) ? {} : { parameter_name: key }) }
    }) })
  }
  const message = renderDraft(draft, c)
  if (!message.trim() || unresolved.test(message) || message.length > 4096) {
    throw new CampaignError('Check the rendered message for +' + c.phone + '. It is blank, incomplete or too long.')
  }
  return {
    message,
    payload: JSON.stringify({
      messaging_product: 'whatsapp', to: c.phone, type: 'template', biz_opaque_callback_data: targetId,
      template: { name: t.name, language: { code: t.language }, ...(components.length ? { components } : {}) },
    }),
  }
}

interface Submission {
  status: 'submitted' | 'uncertain' | 'failed'
  note: string
  providerId?: string
  pause?: boolean
}

export async function submit(config: CloudConfig, fetcher: typeof fetch, payload: string): Promise<Submission> {
  const uncertain: Submission = {
    status: 'uncertain', note: 'No definitive response from Meta. Check receipts before resending.', pause: true,
  }
  try {
    const response = await fetcher(graph + config.version + '/' + config.phoneId + '/messages', {
      method: 'POST', headers: auth(config), body: payload, redirect: 'error', signal: AbortSignal.timeout(25000),
    })
    if (response.status >= 500 || response.status === 408) return uncertain
    const data = await response.json().catch(() => null) as {
      messages?: { id?: string }[]; error?: { code?: number }
    } | null
    if (!response.ok) {
      const code = data?.error?.code
      const note = 'Meta rejected the request (HTTP ' + response.status +
        (Number.isInteger(code) ? ', code ' + code : '') + ').'
      // Only recipient-specific failures should let the rest of the run continue.
      return { status: 'failed', note, pause: ![131026, 131049, 131050].includes(code ?? 0) }
    }
    const id = data?.messages?.[0]?.id
    if (typeof id !== 'string' || !id) return uncertain
    return { status: 'submitted', providerId: id, note: 'Accepted by Meta. Awaiting delivery receipts.' }
  } catch {
    return uncertain
  }
}

