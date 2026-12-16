import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft, ArrowRight, BookmarkPlus, CalendarClock, Check, ChevronLeft, ChevronRight,
  CircleAlert, Clock, Copy, Eye, FlaskConical, MessageCircle, RefreshCw, Search, Send, ShieldCheck, Users, Cloud,
} from 'lucide-react'
import type { Campaign, CloudTemplate, ComposerProps, Contact, Draft } from '../types'
import { api } from '../utils/api'
import { openWhatsApp } from '../utils/desktop'
import { audienceHash } from '../utils/audience.ts'
import { renderDraft, resolveParam } from '../utils/render'
import {
  allowedRecipients, asApprovedTemplate, contactFields, contactLabel, demoContact, fieldToken,
  inspectAudience, localTimestamp, recipientIssue, scheduleTime, templateKey,
} from '../utils/composer'
import { BodyEditor, cloudLabel, errorText, SaveTemplateDialog, useTemplateLibrary } from './TemplatesView'
import { ComposerDialog, WhatsAppPreviewCard } from './WhatsAppPreviewCard'
import '../composer.css'

const count = (value: number) => value.toLocaleString()
const audienceLabel = (size: number) => count(size) + (size === 1 ? ' recipient' : ' recipients')
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
const describeTime = (iso: string) => new Date(iso).toLocaleString(undefined, {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
})

function AudiencePicker({ contacts, selected, onChange, excluded }: {
  contacts: Contact[]
  selected: Set<string>
  onChange: (ids: string[]) => void
  excluded: number
}) {
  const [group, setGroup] = useState('')
  const [tag, setTag] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [onlySelected, setOnlySelected] = useState(false)
  const groups = useMemo(() => Array.from(new Set(contacts.map(c => c.group).filter(Boolean))).sort(), [contacts])
  const tags = useMemo(() => Array.from(new Set(contacts.flatMap(c => c.tags))).sort(), [contacts])
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    return contacts.filter(c => (!group || c.group === group) && (!tag || c.tags.includes(tag)) &&
      (!onlySelected || selected.has(c.id)) && (!q || (c.name + ' +' + c.phone).toLowerCase().includes(q)))
  }, [contacts, group, tag, onlySelected, selected, query])
  const pageSize = 6
  const last = Math.max(0, Math.ceil(matches.length / pageSize) - 1)
  const current = Math.min(page, last)
  const visible = matches.slice(current * pageSize, (current + 1) * pageSize)
  const allChecked = matches.length > 0 && matches.every(c => selected.has(c.id))
  const toggle = (items: Contact[], add: boolean) => {
    const next = new Set(selected)
    for (const c of items) {
      if (add) next.add(c.id)
      else next.delete(c.id)
    }
    onChange([...next])
  }
  return <div className="sd-audience">
    <div className="between">
      <span className="sd-label">Audience <span className="badge green">{count(selected.size)} selected</span></span>
      {selected.size > 0 && <button type="button" className="sd-text-action" onClick={() => { onChange([]); setOnlySelected(false) }}>Clear selection</button>}
    </div>
    {contacts.length > 0 ? <>
      <div className="sd-audience-filters">
        <label className="sd-search"><Search size={15} /><input type="search" aria-label="Search contacts" placeholder="Name or phone" value={query} onChange={e => { setQuery(e.target.value); setPage(0) }} /></label>
        <select aria-label="Filter by group" value={group} onChange={e => { setGroup(e.target.value); setPage(0) }}>
          <option value="">All groups</option>{groups.map(g => <option key={g}>{g}</option>)}
        </select>
        <select aria-label="Filter by tag" value={tag} onChange={e => { setTag(e.target.value); setPage(0) }}>
          <option value="">All tags</option>{tags.map(t => <option key={t}>{t}</option>)}
        </select>
      </div>
      <div className="sd-pick-list">
        <div className="between sd-pick-title">
          <label className="sd-check">
            <input type="checkbox" checked={allChecked} disabled={!matches.length} onChange={e => toggle(matches, e.target.checked)} />
            {allChecked ? 'Deselect' : 'Select'} all {count(matches.length)} matching
          </label>
          <button type="button" className="sd-text-action" aria-pressed={onlySelected} onClick={() => { setOnlySelected(!onlySelected); setPage(0) }}>
            {onlySelected ? 'Show everyone' : 'Show selected'}
          </button>
        </div>
        {visible.length === 0 && <p className="sd-no-match">No contacts match this view.</p>}
        {visible.map(contact => <label key={contact.id} className="sd-pick-row">
          <input type="checkbox" checked={selected.has(contact.id)} onChange={e => toggle([contact], e.target.checked)} />
          <span className="sd-pick-name">{contact.name || '+' + contact.phone}</span>
          {contact.name && <span className="sd-pick-number">+{contact.phone}</span>}
          {contact.group && <span className="badge">{contact.group}</span>}
        </label>)}
        {last > 0 && <div className="between sd-pick-pages">
          <span>{count(current * pageSize + 1)}–{count(current * pageSize + visible.length)} of {count(matches.length)}</span>
          <div className="row">
            <button className="icon-btn" aria-label="Previous contacts" disabled={current === 0} onClick={() => setPage(current - 1)}><ChevronLeft size={16} /></button>
            <button className="icon-btn" aria-label="Next contacts" disabled={current === last} onClick={() => setPage(current + 1)}><ChevronRight size={16} /></button>
          </div>
        </div>}
      </div>
    </> : <div className="sd-editor-empty"><Users size={21} /><p>No eligible contacts yet. Save this draft and add contacts with recorded permission in Contacts.</p></div>}
    <p className="sd-caption sd-consent"><ShieldCheck size={15} />Only opted-in contacts are available.{excluded > 0 ? ' ' + count(excluded) + ' excluded.' : ''}</p>
  </div>
}

function BindingField({ label, value, fields, onChange, media = false }: {
  label: string
  value: string
  fields: string[]
  onChange: (text: string) => void
  media?: boolean
}) {
  const current = fields.find(key => value === fieldToken(key))
  return <div className="sd-binding">
    <span className="sd-label">{label}</span>
    <div className="sd-binding-inputs">
      <input aria-label={label + ' value'} value={value} placeholder={media ? 'https://…' : 'Fixed text or field'} onChange={e => onChange(e.target.value)} />
      <select aria-label={'Choose field for ' + label} value={current || ''} onChange={e => onChange(e.target.value ? fieldToken(e.target.value) : '')}>
        <option value="">Use field…</option>
        {fields.map(key => <option key={key} value={key}>{key}</option>)}
      </select>
    </div>
  </div>
}

function ContactPreview({ draft, contact, compact }: { draft: Draft; contact: Contact; compact?: boolean }) {
  return <WhatsAppPreviewCard recipientPhone={contact.phone ? '+' + contact.phone : ''} recipientLabel={contact.name || undefined}
    messageText={renderDraft(draft, contact)} template={draft.template} compact={compact}
    mediaUrl={draft.mediaUrl ? resolveParam(draft.mediaUrl, contact) : undefined} />
}

function ManualMessage({ draft, contact, loading, next }: { draft: Draft; contact: Contact; loading: boolean; next?: () => void }) {
  const text = [draft.template?.headerText, renderDraft(draft, contact), draft.template?.footer].filter(Boolean).join('\n')
  const [copy, setCopy] = useState<'ready' | 'copied' | 'select'>('ready')
  const fallback = useRef<HTMLTextAreaElement>(null)
  const needsContact = contact.id === demoContact.id
  const blocked = loading || !text.trim() || needsContact || Boolean(recipientIssue(draft, contact))
  useEffect(() => { setCopy('ready') }, [contact.id, text])
  useEffect(() => {
    if (copy === 'select') {
      fallback.current?.focus()
      fallback.current?.select()
    }
  }, [copy])
  async function copyText(andOpen: boolean) {
    if (blocked) return
    try {
      await navigator.clipboard.writeText(text)
      setCopy('copied')
      if (andOpen) openWhatsApp()
    } catch {
      setCopy('select')
    }
  }
  return <div className="stack sd-manual">
    <div className="sd-manual-actions">
      {copy === 'select'
        ? <button className="btn primary" type="button" disabled={blocked} onClick={openWhatsApp}><MessageCircle size={16}/>Open WhatsApp Web</button>
        : <button className="btn primary" type="button" onClick={() => copyText(true)} disabled={blocked}><MessageCircle size={16}/>Copy &amp; open WhatsApp</button>}
      <div className="between">
        <button className="sd-text-action" type="button" onClick={() => copyText(false)} disabled={blocked}>
          {copy === 'copied' ? <Check size={15}/> : <Copy size={15}/>}
          {copy === 'copied' ? 'Text copied' : 'Copy text only'}
        </button>
        {next && <button type="button" className="sd-text-action" onClick={next}>Next recipient <ArrowRight size={15}/></button>}
      </div>
    </div>
    {copy === 'select' && !blocked && <label className="field">Select and copy this message manually
      <textarea ref={fallback} rows={4} readOnly value={text} onFocus={e => e.target.select()} />
    </label>}
    <p className="sd-caption" role="status">{needsContact ? 'Select a recipient to start.' :
      'Choose the chat for +' + contact.phone + ', paste the text and press Send yourself. Manual sends are not tracked.'}</p>
  </div>
}

function PreviewControls({ index, size, navigate }: { index: number; size: number; navigate: (index: number) => void }) {
  if (size < 2) return null
  return <div className="sd-preview-controls">
    <button type="button" className="icon-btn" aria-label="Previous recipient" onClick={() => navigate((index + size - 1) % size)}><ChevronLeft size={16} /></button>
    <span>{count(index + 1)} / {count(size)}</span>
    <button type="button" className="icon-btn" aria-label="Next recipient" onClick={() => navigate((index + 1) % size)}><ChevronRight size={16} /></button>
  </div>
}

function approvalMatches(template: CloudTemplate | undefined, catalogue: CloudTemplate[]) {
  if (!template) return false
  const found = catalogue.find(t => templateKey(t) === templateKey(template))
  return !!found && found.body === template.body && found.header === template.header &&
    found.headerText === template.headerText && found.footer === template.footer &&
    JSON.stringify(found.params) === JSON.stringify(template.params) &&
    JSON.stringify(found.buttons || []) === JSON.stringify(template.buttons || [])
}

type Dialog = 'review' | 'test' | 'rehearse' | 'template' | 'discard' | 'setup' | null

export function MessageView({ draft: initial, onClose, onSaved, onStarted, configured, notify, readOnly, automationSettings }: ComposerProps & {
  automationSettings: (back: () => void) => ReactNode
}) {
  const [draft, setDraft] = useState<Draft>(initial)
  const templateSelect = useRef<HTMLSelectElement>(null)
  const localCopy = useRef(initial.template ? '' : initial.body)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [testPhone, setTestPhone] = useState('')
  const [settingsError, setSettingsError] = useState('')
  const [revision, refresh] = useState(0)
  const [schedule, setSchedule] = useState(Boolean(initial.scheduledAt))
  const [when, setWhen] = useState(initial.scheduledAt ? localTimestamp(new Date(initial.scheduledAt)) : '')
  const [index, setIndex] = useState(0)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [dirty, setDirty] = useState(false)
  const [playing, setPlaying] = useState(false)
  const inFlight = useRef(false)
  const launchKeys = useRef<Partial<Record<'test'|'review', string>>>({})
  const library = useTemplateLibrary(configured)
  useEffect(() => {
    let current = true
    setLoadError('')
    setLoading(true)
    void api<Contact[]>('/contacts')
      .then(data => { if (current) setContacts(data) })
      .catch(err => { if (current) setLoadError(errorText(err)) })
      .finally(() => { if (current) setLoading(false) })
    if (configured) {
      setSettingsError('')
      void api<{ testPhone: string }>('/settings')
        .then(data => { if (current) setTestPhone(data.testPhone || '') })
        .catch(err => { if (current) setSettingsError(errorText(err)) })
    }
    return () => { current = false }
  }, [configured, revision])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const eligible = useMemo(() => allowedRecipients(contacts), [contacts])
  const fields = useMemo(() => contactFields(eligible), [eligible])
  const requestedIds = useMemo(() => new Set(draft.contactIds), [draft.contactIds])
  const audience = useMemo(() => eligible.filter(c => requestedIds.has(c.id)), [eligible, requestedIds])
  const selected = useMemo(() => new Set(audience.map(c => c.id)), [audience])
  const testContact = testPhone ? eligible.find(c => c.phone === testPhone) : undefined
  // Large address books should not be re-rendered on every campaign name or date change.
  const content = useMemo(() => ({
    name: '', contactIds: [], template: draft.template, body: draft.body, mediaUrl: draft.mediaUrl, bindings: draft.bindings,
  }), [draft.template, draft.body, draft.mediaUrl, draft.bindings])
  const deferredContent = useDeferredValue(content)
  const checked = useMemo(() => inspectAudience(deferredContent, audience), [deferredContent, audience])
  const tooMany = selected.size > 20_000
  const testIssue = testContact ? recipientIssue(draft, testContact) : ''
  const previewIndex = Math.min(index, Math.max(0, audience.length - 1))
  const contact = audience[previewIndex] ?? demoContact
  const { template } = draft
  const isApproved = approvalMatches(template, library.approved)
  const sendTime = schedule ? scheduleTime(when) : null
  const testBlocker = settingsError || (!testPhone ? 'Set a test number in Settings.' :
    !testContact ? 'The test number must be an opted-in contact.' : testIssue)
  const manual = !configured || !template
  const liveBlocker = !configured ? 'Automated campaigns and schedules use the optional Cloud API.' :
    !template ? 'Select an approved WhatsApp template for live sending.' :
    library.loading ? 'Checking template approval…' :
    !isApproved ? 'Refresh approved templates and select a current version.' :
    loading || loadError ? 'Load your contacts before sending.' : ''
  const reviewBlocker = liveBlocker || (!draft.name.trim() ? 'Give this campaign a name.' :
    !audience.length ? 'Select at least one recipient.' :
    tooMany ? 'Select at most 20,000 recipients per campaign.' :
    deferredContent !== content ? 'Checking personalized fields…' :
    checked.count ? 'Resolve the missing or invalid fields before sending.' :
    schedule && (!sendTime || Date.parse(sendTime) <= Date.now()) ? 'Choose a date and time in the future.' : '')
  const invalidated = requestedIds.size - selected.size
  const noTemplates = configured && !library.loading && !library.cloudError && !library.approved.length
  const exactMatch = !template && draft.body.trim() && library.approved.some(t => t.body === draft.body)

  useEffect(() => {
    if (dialog !== 'rehearse' || !playing) return
    if (previewIndex >= audience.length - 1) { setPlaying(false); return }
    const timer = window.setTimeout(() => setIndex(previewIndex + 1), 1800)
    return () => window.clearTimeout(timer)
  }, [dialog, playing, previewIndex, audience.length])

  const edit = (patch: Partial<Draft>) => {
    setDraft(prev => ({ ...prev, ...patch }))
    setDirty(true)
    setError('')
    launchKeys.current = {}
  }
  const open = (next: Dialog) => {
    setError('')
    setConfirmed(false)
    setPlaying(false)
    setDialog(next)
  }
  const chooseTemplate = (key: string) => {
    const chosen = library.approved.find(item => templateKey(item) === key)
    if (chosen) {
      if (!template) localCopy.current = draft.body
      edit(asApprovedTemplate(chosen, fields))
    } else {
      edit({ template: undefined, bindings: {}, mediaUrl: '', body: localCopy.current })
    }
  }
  const save = async () => {
    if (readOnly || inFlight.current || loading || loadError || tooMany) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const saved = await api<Campaign>('/campaigns', 'POST', {
        ...draft, name: draft.name.trim() || 'Untitled campaign', scheduledAt: sendTime, contactIds: [...selected],
      })
      setDirty(false)
      onSaved(saved)
    } catch (err) { setError(errorText(err)) }
    finally { setBusy(false); inFlight.current = false }
  }
  const launch = async (mode: 'review' | 'test') => {
    const test = mode === 'test'
    if (inFlight.current || readOnly || !confirmed || liveBlocker || (test ? testBlocker || !testContact : reviewBlocker)) return
    if (!test && schedule && (!sendTime || Date.parse(sendTime) <= Date.now())) {
      setError('The scheduled time has passed. Go back and choose a new time.')
      return
    }
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const key = launchKeys.current[mode] ??= crypto.randomUUID()
      const reviewed = test && testContact ? [testContact] : audience
      const run = await api<Campaign>('/campaigns/launch', 'POST', {
        ...draft, name: draft.name.trim() || 'Template test', confirmed: true, test,
        contactIds: reviewed.map(c => c.id), audienceHash: await audienceHash(reviewed),
        scheduledAt: test ? null : sendTime,
      }, { 'X-Idempotency-Key': key })
      delete launchKeys.current[mode]
      if (test) {
        open(null)
        notify('One test message queued. Check Campaigns for its status.', 'success')
      } else {
        setDirty(false)
        onStarted(run)
      }
    } catch (err) { setError(errorText(err)) }
    finally { setBusy(false); inFlight.current = false }
  }

  const navBack = () => dirty ? open('discard') : onClose()
  const returnFromSetup = () => {
    open(null)
    if (configured) { library.reload(); refresh(value => value + 1) }
  }
  const selectApproved = () => {
    templateSelect.current?.focus({ preventScroll: true })
    templateSelect.current?.scrollIntoView({ block: 'center' })
  }
  const previewControls = <PreviewControls index={previewIndex} size={audience.length} navigate={n => { setPlaying(false); setIndex(n) }} />
  const approvalOptions = library.approved.map(item => <option key={templateKey(item)} value={templateKey(item)}>{cloudLabel(item)}{!template && item.body === draft.body ? ' · matches draft text' : ''}</option>)
  const test = dialog === 'test'
  const confirmContact = test && testContact ? testContact : contact

  return <div className="page sd-composer">
    <div className="page-head">
      <div>
        <button type="button" className="sd-text-action sd-back" disabled={busy} onClick={navBack}><ArrowLeft size={15} />Campaigns</button>
        <h1>{draft.id ? 'Edit campaign' : 'New campaign'}</h1>
        <p>Choose who to reach, personalize your message and review it before sending.</p>
      </div>
      {!readOnly && <button className="btn" disabled={busy || loading || !!loadError || tooMany} onClick={save}>{busy && !dialog ? 'Saving…' : 'Save draft'}</button>}
    </div>
    {!dialog && error && <div className="notice error" role="alert">{error}</div>}
    <section className="card sd-automation" aria-label="Campaign automation">
      <div className="sd-automation-summary">
        <span className="tile mint"><Cloud size={19}/></span>
        <div>
          <h2>Campaign automation</h2>
          <p className="sd-caption" role="status">{!configured
            ? 'QR sign-in is for manual chats. To send automatically, connect the WhatsApp Business Cloud API and choose an approved template.'
            : library.loading ? 'Checking approved templates…'
            : library.cloudError ? 'Could not load approved templates. Check your connection settings and try again.'
            : noTemplates ? 'No supported approved templates yet. Create one in WhatsApp Manager, wait for approval, then refresh templates.'
            : !template ? exactMatch ? 'An approved template matches this draft. Select it to review the campaign.' : 'Choose an approved template for automatic sending. This replaces the message text and keeps your selected contacts.'
            : reviewBlocker || (schedule ? 'Ready to review your schedule.' : 'Ready for your review. You will confirm before sending.')}</p>
        </div>
      </div>
      <div className="sd-automation-steps">
        <span>{loading || loadError ? 'Checking contacts' : audienceLabel(selected.size) + ' selected'}</span>
        <span>{configured ? 'Cloud settings saved' : 'Cloud setup needed'}</span>
        <span>{isApproved ? 'Template verified' : 'Approved template needed'}</span>
      </div>
      <div className="row">
        {!configured || library.cloudError
          ? <button type="button" className="btn primary" onClick={() => open('setup')} disabled={busy}>{configured ? 'Check automation settings' : 'Set up automation'} <ArrowRight/></button>
          : noTemplates
            ? <button type="button" className="btn" onClick={library.reload}><RefreshCw/>Refresh templates</button>
            : !isApproved
              ? <button type="button" className="btn primary" onClick={selectApproved} disabled={library.loading}>Choose approved template <ArrowRight/></button>
              : <button type="button" className="btn primary" disabled={busy || !!reviewBlocker} onClick={() => open('review')}>{schedule ? 'Review schedule' : 'Review campaign'} <ArrowRight/></button>}
        {configured && !library.cloudError && <button type="button" className="sd-text-action" onClick={() => open('setup')} disabled={busy}>Automation settings</button>}
      </div>
    </section>
    <div className="sd-compose-layout">
      <div className="sd-compose-main">
        <section className="card pad stack">
          <div className="between">
            <h2 className="sd-step"><span>1</span> Campaign &amp; audience</h2>
            <button className="sd-text-action" disabled={busy || loading} onClick={() => {
              launchKeys.current = {}
              refresh(n => n + 1)
            }}><RefreshCw size={14} />Refresh contacts</button>
          </div>
          <label className="field">Campaign name
            <input maxLength={120} placeholder="e.g. December appointment reminders" value={draft.name} onChange={e => edit({ name: e.target.value })} />
          </label>
          {loadError ? <div className="notice error" role="alert">{loadError} <button className="btn small" onClick={() => refresh(n => n + 1)}>Retry</button></div> :
            loading ? <p className="sd-caption" role="status">Loading contacts…</p> :
            <AudiencePicker contacts={eligible} selected={selected} excluded={contacts.length - eligible.length}
              onChange={contactIds => { setIndex(0); edit({ contactIds }) }} />}
          {!loading && !loadError && invalidated > 0 && <div className="notice">{count(invalidated)} previously selected {invalidated === 1 ? 'contact is' : 'contacts are'} no longer eligible and will be excluded.</div>}
          {tooMany && <div className="notice error">Select up to 20,000 contacts per campaign. Reduce the selection or split this audience into groups.</div>}
        </section>
        <section className="card pad stack">
          <div className="between">
            <h2 className="sd-step"><span>2</span> Message</h2>
            {configured && <button className="sd-text-action" disabled={library.loading} onClick={library.reload}><RefreshCw size={14} />Refresh templates</button>}
          </div>
          {(configured || template) && <label className="field">WhatsApp template
            <select ref={templateSelect} value={template ? templateKey(template) : ''} onChange={e => chooseTemplate(e.target.value)}>
              <option value="">Local draft · manual sending</option>
              {template && !library.approved.some(item => templateKey(item) === templateKey(template)) &&
                <option value={templateKey(template)}>{cloudLabel(template)} · saved copy</option>}
              {approvalOptions}
            </select>
          </label>}
          {library.cloudError && <div className="notice error" role="alert">{library.cloudError}</div>}
          {template ? <>
            <div className="sd-approved-copy">
              <div className="between">
                <span className={'badge ' + (isApproved ? 'green' : 'amber')}>{isApproved ? 'Approved' : 'Approval unverified'}</span>
                <span className="sd-caption">{template.language}</span>
              </div>
              <p>{template.body}</p>
            </div>
            {!isApproved && library.approved.some(item => templateKey(item) === templateKey(template)) &&
              <button className="btn" onClick={() => chooseTemplate(templateKey(template))}>Load current approved version</button>}
            {template.params.length > 0 && <div className="sd-mapping">
              <h3>Personalize fields</h3>
              <p className="sd-caption">Choose a contact field or type the same value for everyone.</p>
              {template.params.map(key => <BindingField key={key} label={fieldToken(key)} fields={fields}
                value={draft.bindings[key] || ''} onChange={value => edit({ bindings: { ...draft.bindings, [key]: value } })} />)}
            </div>}
            {template.header && <div className="sd-mapping">
              <BindingField label={template.header[0].toUpperCase() + template.header.slice(1) + ' header'} media={true}
                fields={fields} value={draft.mediaUrl || ''} onChange={mediaUrl => edit({ mediaUrl })} />
              <p className="sd-caption">Use a public HTTPS link that WhatsApp can fetch, or a contact field containing one.</p>
            </div>}
          </> : <>
            {library.saved.length > 0 && <label className="field">Start from a local template
              <select value="" onChange={e => {
                const item = library.saved.find(t => t.id === e.target.value)
                if (item) edit({ body: item.body })
              }}>
                <option value="">Choose a saved message…</option>
                {library.saved.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
              </select>
            </label>}
            {library.savedError && <div className="notice error" role="alert">{library.savedError}</div>}
            <BodyEditor text={draft.body} fields={fields} onChange={body => edit({ body })} />
            <div className="between">
              <p className="sd-caption">Use the preview to send this custom text manually.</p>
              {!readOnly && <button className="sd-text-action" disabled={!draft.body.trim()} onClick={() => open('template')}><BookmarkPlus size={16} />Save as template</button>}
            </div>
          </>}
          {deferredContent === content && checked.first && (draft.body.trim() || template) && <div className="notice error">
            <strong>{audienceLabel(checked.count)} {checked.count === 1 ? 'needs' : 'need'} attention.</strong> {checked.first.issue} for {contactLabel(checked.first.contact)}.
            {' '}<button className="sd-text-action" onClick={() => { setIndex(audience.indexOf(checked.first!.contact)); open('rehearse') }}>Inspect</button>
          </div>}
        </section>
        {manual ? <section className="card pad stack">
          <h2 className="sd-step"><span>3</span> Send in WhatsApp Web</h2>
          <p>Choose <strong>Copy &amp; open WhatsApp</strong> in the preview. Check the chat, paste the message and press Send. Return here for the next recipient.</p>
          <p className="sd-caption">Saving a draft or playing a rehearsal sends nothing.</p>
          <div className="sd-actions">
            <button className="btn" disabled={busy} onClick={navBack}>Cancel</button>
            {!readOnly && <button className="btn primary" disabled={busy || loading || !!loadError || tooMany} onClick={save}>Save and close</button>}
          </div>
        </section> : <section className="card pad stack">
          <h2 className="sd-step"><span>3</span> Delivery</h2>
          <div className="sd-delivery">
            {[false, true].map(later => <button key={String(later)} aria-pressed={schedule === later}
              onClick={() => { setSchedule(later); edit({ scheduledAt: later ? scheduleTime(when) : null }) }}>
              {later ? <CalendarClock size={18} /> : <Clock size={18} />}{later ? 'Schedule for later' : 'Send after review'}
              {schedule === later && <Check size={16} />}
            </button>)}
          </div>
          {schedule && <label className="field">Local date and time · {timeZone}
            <input type="datetime-local" value={when} min={localTimestamp(new Date())}
              onChange={e => { setWhen(e.target.value); edit({ scheduledAt: scheduleTime(e.target.value) }) }} />
          </label>}
          {schedule && <p className="sd-caption">Keep the SwiftDispatch server running at the scheduled time.</p>}
          {reviewBlocker && <p className="sd-caption sd-consent"><CircleAlert size={15} />{reviewBlocker}</p>}
          <div className="sd-actions">
            <button className="btn" disabled={busy} onClick={navBack}>Cancel</button>
            {!readOnly && <button className="btn primary" disabled={busy || !!reviewBlocker} onClick={() => open('review')}>
              {schedule ? 'Review schedule' : 'Review campaign'} <ArrowRight size={16} />
            </button>}
          </div>
        </section>}
      </div>
      <aside className="sd-compose-preview card pad stack">
        <div className="between"><h2>Message preview</h2>{previewControls}</div>
        <ContactPreview draft={draft} contact={contact} />
        <p className="sd-caption">{audience.length ? 'Showing one of ' + audienceLabel(audience.length) + '.' : 'Using a sample contact. Select recipients to preview their details.'}</p>
        <div className="sd-preview-actions">
          <button className="btn" disabled={!draft.body.trim() || busy} onClick={() => open('rehearse')}><Eye size={16} />Rehearse</button>
          {!readOnly && !manual && <button className="btn" disabled={busy || !!liveBlocker || !!testBlocker} onClick={() => open('test')}><FlaskConical size={16} />Send test</button>}
        </div>
        {!readOnly && (manual ? <ManualMessage draft={draft} contact={contact} loading={busy || loading || !!loadError}
          next={previewIndex + 1 < audience.length ? () => setIndex(previewIndex + 1) : undefined} /> :
          <p className="sd-caption">{liveBlocker || testBlocker || ('Tests go only to +' + testPhone + '.')}</p>)}
      </aside>
    </div>
    {dialog === 'setup' && <ComposerDialog title="Set up campaign automation" wide onClose={returnFromSetup}>
      <p className="sd-caption sd-setup-intro">Your campaign stays open with {audienceLabel(selected.size)} selected. After setup, return here to choose a template and review delivery.</p>
      {automationSettings(returnFromSetup)}
    </ComposerDialog>}
    {dialog === 'template' && <SaveTemplateDialog initial={{ name: draft.name, body: draft.body }} fields={fields}
      onClose={() => open(null)} onSave={item => {
        library.setSaved(previous => [item, ...previous.filter(t => t.id !== item.id)])
        notify('Local template saved.', 'success')
        open(null)
      }} />}
    {dialog === 'discard' && <ComposerDialog title="Leave this campaign?" onClose={() => open(null)}>
      <div className="stack">
        <p>Unsaved edits will be lost. Return to the editor to save a draft.</p>
        <div className="sd-actions">
          <button className="btn" onClick={() => open(null)}>Keep editing</button>
          <button className="btn danger" onClick={onClose}>Discard changes</button>
        </div>
      </div>
    </ComposerDialog>}
    {dialog === 'rehearse' && <ComposerDialog title="Campaign rehearsal" onClose={() => open(null)}>
      <div className="stack">
        <div className="between"><span className="badge green">Preview only · no messages sent</span>{previewControls}</div>
        <ContactPreview draft={draft} contact={contact} />
        {audience.length > 0 ? <>
          <p className="sd-caption">{contactLabel(contact)}</p>
          {recipientIssue(draft, contact) && <p className="notice error">{recipientIssue(draft, contact)}</p>}
        </> : <p className="sd-caption">This sample contact is for preview only.</p>}
        <div className="sd-actions">
          {audience.length > 1 && <button className="btn" onClick={() => {
            if (!playing && previewIndex === audience.length - 1) setIndex(0)
            setPlaying(!playing)
          }}>{playing ? 'Pause rehearsal' : previewIndex === audience.length - 1 ? 'Replay' : 'Play rehearsal'}</button>}
          <button className="btn primary" onClick={() => open(null)}>Done</button>
        </div>
      </div>
    </ComposerDialog>}
    {(dialog === 'review' || dialog === 'test') && <ComposerDialog title={test ? 'Send a real test message?' : schedule ? 'Review scheduled campaign' : 'Review campaign'}
      busy={busy} onClose={() => open(null)}>
      <div className="stack">
        <div className="sd-review-summary">
          <div><span>Campaign</span><strong>{draft.name.trim() || 'Template test'}</strong></div>
          <div><span>Template</span><strong>{template ? cloudLabel(template) : '—'}</strong></div>
          <div><span>Send to</span><strong>{test ? contactLabel(confirmContact) : audienceLabel(audience.length)}</strong></div>
          <div><span>When</span><strong>{!test && sendTime ? describeTime(sendTime) : 'Immediately'}</strong></div>
        </div>
        {!test && <div className="between"><span className="sd-label">Check recipients</span>{previewControls}</div>}
        <ContactPreview draft={draft} contact={confirmContact} compact />
        {test && <p className="sd-caption">Only your configured test contact will receive this message. This will leave your campaign and its schedule unchanged.</p>}
        <label className="sd-check sd-review-check">
          <input type="checkbox" disabled={busy} checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          {test ? 'I confirm this test number and want to send one real WhatsApp message now.' :
            'I reviewed the message, timing and permission for all ' + audienceLabel(audience.length) + '.'}
        </label>
        {error && <div className="notice error" role="alert">{error}</div>}
        <div className="sd-actions">
          <button className="btn" disabled={busy} onClick={() => open(null)}>Go back</button>
          <button className="btn primary" disabled={busy || !confirmed || !!liveBlocker || !!(test ? testBlocker : reviewBlocker)}
            onClick={() => launch(dialog)}>
            <Send size={16} />{busy ? 'Submitting…' : test ? 'Send one test' : schedule ? 'Confirm schedule' : 'Send to ' + count(audience.length)}
          </button>
        </div>
      </div>
    </ComposerDialog>}
  </div>
}
