import type { CloudTemplate, Contact, Draft } from '../types'
import { renderDraft, resolveParam } from './render'

export function allowedRecipients(contacts: Contact[]): Contact[] {
  const seen = new Set<string>()
  const blocked = new Set(contacts.filter(c => c.optedOut).map(c => c.phone))
  return contacts.filter(c => {
    if (!c.consent || !c.consentAt || !c.consentSource?.trim() || blocked.has(c.phone) || seen.has(c.phone) ||
        !/^[1-9]\d{6,14}$/.test(c.phone)) return false
    seen.add(c.phone)
    return true
  })
}

export function contactFields(contacts: Contact[]): string[] {
  const fields = new Map(['name', 'phone', 'group'].map(key => [key, key]))
  for (const { fields: attrs } of contacts) {
    for (const key of Object.keys(attrs)) {
      const normalized = key.trim().toLowerCase()
      if (normalized && normalized !== 'number' && !fields.has(normalized)) fields.set(normalized, key)
    }
  }
  return [...fields.values()]
}

export const templateKey = (t: CloudTemplate) => JSON.stringify([t.name, t.language])
export const fieldToken = (key: string) => '{{' + key + '}}'
export function asApprovedTemplate(template: CloudTemplate, fields: string[]) {
  const bindings = Object.fromEntries(template.params.map(param => {
    const field = fields.find(f => f.toLowerCase() === param.toLowerCase())
    return [param, field ? fieldToken(field) : '']
  }))
  return { template, body: template.body, bindings, mediaUrl: '' }
}

export function localTimestamp(date: Date) {
  const localTime = new Date(date.getTime() - date.getTimezoneOffset() * 60000)
  return localTime.toISOString().slice(0, 16)
}

export function scheduleTime(value: string) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime()) || localTimestamp(date) !== value) return null
  return date.toISOString()
}

export function publicMedia(url: string) {
  try {
    const parsed = new URL(url)
    return url.trim().length <= 4096 && parsed.protocol === 'https:' && !parsed.username && !parsed.password && !/[{}]/.test(url)
  } catch {
    return false
  }
}

const incomplete = (text: string) => !text.trim() || /\{\{|\}\}/.test(text)

export function recipientIssue(draft: Draft, contact: Contact) {
  const template = draft.template
  if (template) {
    for (const param of template.params) {
      const value = resolveParam(draft.bindings[param] || '', contact)
      if (incomplete(value)) return 'Missing value for ' + fieldToken(param)
      if (value.length > 1024) return 'Value exceeds 1,024 characters in ' + fieldToken(param)
      if (/[\r\n\t]| {4}/.test(value)) return 'Check spacing in ' + fieldToken(param)
    }
    if (template.header && !publicMedia(resolveParam(draft.mediaUrl || '', contact))) return 'Missing or invalid HTTPS media link'
  }
  const text = renderDraft(draft, contact)
  if (incomplete(text)) return 'Missing message or contact field'
  if (text.length > 4096) return 'Message exceeds 4,096 characters'
  return ''
}

export function inspectAudience(draft: Draft, contacts: Contact[]) {
  let count = 0
  let first: { contact: Contact; issue: string } | undefined
  for (const contact of contacts) {
    const issue = recipientIssue(draft, contact)
    if (issue) {
      count++
      first ??= { contact, issue }
    }
  }
  return { count, first }
}

export const contactLabel = (contact: Contact) => [contact.name, '+' + contact.phone].filter(Boolean).join(' · ')
export const demoContact: Contact = {
  id: 'preview-only', phone: '•• ••• ••• ••••', name: 'Asha', group: 'Customers', tags: [], fields: {},
  consent: false, consentAt: null, consentSource: '', optedOut: false,
}
