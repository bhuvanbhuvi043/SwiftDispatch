import assert from 'node:assert/strict'
import test from 'node:test'
import type { CloudTemplate, Contact, Draft } from '../types'
import { blankDraft } from '../types'
import {
  allowedRecipients, asApprovedTemplate, contactFields, demoContact,
  inspectAudience, localTimestamp, publicMedia, recipientIssue, scheduleTime,
} from './composer'
import { renderDraft } from './render'

const person: Contact = {
  id: 'c1', name: 'Alex', phone: '12025550145', group: 'Members', tags: ['renewal'],
  consent: true, consentSource: 'Written permission', consentAt: '2026-01-01T00:00:00Z', optedOut: false,
  fields: { invoice_no: 'A-500', link: 'https://example.org/document.pdf' },
}
const template: CloudTemplate = {
  name: 'invoice', language: 'en', header: 'document', params: ['1', '2'],
  body: 'Hello {{1}}, please check {{2}}.',
}
const draft: Draft = {
  ...blankDraft(), template, body: template.body, bindings: { 1: '{{name}}', 2: '{{invoice_no}}' },
  contactIds: [person.id], mediaUrl: '{{link}}',
}

test('demo records, undocumented permissions and opted-out phone numbers cannot enter an audience', () => {
  assert.deepEqual(allowedRecipients([demoContact, { ...person, consentAt: null },
    { ...person, consent: false }, { ...person, consentSource: ' ' }]), [])
  assert.deepEqual(allowedRecipients([person, { ...person, id: 'other', optedOut: true }]), [])
  assert.deepEqual(allowedRecipients([person, { ...person, id: 'duplicate' }]), [person])
})

test('rehearsal resolves mapped fields without mutating drafts, recipients or approval text', () => {
  const before = structuredClone({ draft, person })
  assert.equal(renderDraft(draft, person), 'Hello Alex, please check A-500.')
  assert.deepEqual(inspectAudience(draft, [person]), { count: 0, first: undefined })
  assert.deepEqual({ draft, person }, before)
})

test('approved templates keep the provider text and require an explicit value for positional parameters', () => {
  const fields = contactFields([person, { ...person, fields: { INVOICE_NO: 'B-200' } }])
  assert.deepEqual(fields, ['name', 'phone', 'group', 'invoice_no', 'link'])
  const chosen = asApprovedTemplate({ ...template, body: '{{name}} {{1}} {{invoice_no}}', params: ['name', '1', 'invoice_no'] }, fields)
  assert.deepEqual(chosen.bindings, { name: '{{name}}', 1: '', invoice_no: '{{invoice_no}}' })
  assert.equal(chosen.body, chosen.template.body)
  assert.match(recipientIssue({ ...draft, ...chosen }, person), /Missing value/)
})

test('validation checks every recipient, including required HTTPS media and missing custom fields', () => {
  const missing = { ...person, id: 'missing', fields: { link: person.fields.link } }
  const invalid = { ...person, id: 'invalid', fields: { ...person.fields, link: 'http://example.org/doc' } }
  const report = inspectAudience(draft, [person, missing, invalid])
  assert.equal(report.count, 2)
  assert.equal(report.first?.contact.id, 'missing')
  assert.match(report.first!.issue, /\{\{2\}\}/)
  assert.match(recipientIssue(draft, invalid), /HTTPS/)
  assert.equal(publicMedia('https://abc:xyz@example.org'), false)
  assert.equal(publicMedia('https://example.org/{{file}}'), false)
  assert.equal(publicMedia('https://example.org/image.jpg'), true)
  assert.match(recipientIssue({ ...draft, bindings: { 1: 'a'.repeat(1025), 2: 'X' } }, person), /1,024/)
  assert.match(recipientIssue({ ...draft, bindings: { 1: 'Alex    Smith', 2: 'X' } }, person), /spacing/)
})

test('local scheduling round-trips UTC and rejects impossible dates', () => {
  const local = '2027-02-15T20:15'
  assert.equal(localTimestamp(new Date(scheduleTime(local)!)), local)
  assert.equal(scheduleTime('2027-02-31T08:00'), null)
  assert.equal(scheduleTime(''), null)
  assert.equal(scheduleTime('invalid'), null)
})
