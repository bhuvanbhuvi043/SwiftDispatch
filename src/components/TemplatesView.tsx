import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowUpRight, Bold, CheckCircle2, Cloud, FileText, Italic, Pencil,
  Plus, RefreshCw, Search, Strikethrough, Trash2,
} from 'lucide-react'
import { blankDraft, type CloudTemplate, type SavedTemplate, type TemplateProps } from '../types'
import { api } from '../utils/api'
import { asApprovedTemplate, fieldToken, templateKey } from '../utils/composer'
import { ComposerDialog, WhatsAppPreviewCard } from './WhatsAppPreviewCard'
import '../composer.css'

export const errorText = (err: unknown) => err instanceof Error ? err.message : 'Request failed. Please try again.'
export const cloudLabel = (template: CloudTemplate) => template.name + ' · ' + template.language

export function useTemplateLibrary(configured: boolean) {
  const [saved, setSaved] = useState<SavedTemplate[]>([])
  const [approved, setApproved] = useState<CloudTemplate[]>([])
  const [savedError, setSavedError] = useState('')
  const [cloudError, setCloudError] = useState('')
  const [loading, setLoading] = useState(false)
  const generation = useRef(0)
  const reload = useCallback(() => {
    const request = ++generation.current
    setLoading(true)
    setSavedError('')
    setCloudError('')
    const current = () => generation.current === request
    const local = api<SavedTemplate[]>('/templates')
      .then(data => { if (current()) setSaved(data) })
      .catch(err => { if (current()) setSavedError(errorText(err)) })
    const remote = configured ? api<CloudTemplate[]>('/cloud/templates')
      .then(data => { if (current()) setApproved(data) })
      .catch(err => { if (current()) { setApproved([]); setCloudError(errorText(err)) } }) : undefined
    if (!configured) setApproved([])
    void Promise.all([local, remote]).then(() => { if (current()) setLoading(false) })
  }, [configured])
  useEffect(() => {
    reload()
    return () => { ++generation.current }
  }, [reload])
  return { saved, approved, savedError, cloudError, loading, reload, setSaved }
}

interface BodyEditorProps {
  text: string
  fields?: string[]
  onChange: (text: string) => void
}
export function BodyEditor({ text, fields = ['name', 'phone', 'group'], onChange }: BodyEditorProps) {
  const input = useRef<HTMLTextAreaElement>(null)
  const insert = (prefix: string, fallback?: string) => {
    const el = input.current
    if (!el) return
    const { selectionStart: start, selectionEnd: end } = el
    const selection = fallback ? (text.slice(start, end) || fallback) : ''
    const result = text.slice(0, start) + prefix + selection + (fallback ? prefix : '') + text.slice(end)
    if (result.length > 4096) return
    onChange(result)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + prefix.length, start + prefix.length + selection.length)
    })
  }
  return <div className="sd-body-editor">
    <div className="sd-editor-tools">
      <button type="button" className="icon-btn" aria-label="Bold" onClick={() => insert('*', 'bold text')}><Bold size={16} /></button>
      <button type="button" className="icon-btn" aria-label="Italic" onClick={() => insert('_', 'italic text')}><Italic size={16} /></button>
      <button type="button" className="icon-btn" aria-label="Strikethrough" onClick={() => insert('~', 'text')}><Strikethrough size={16} /></button>
      <select aria-label="Insert contact field" value="" onChange={e => { if (e.target.value) insert(fieldToken(e.target.value)) }}>
        <option value="">+ Insert field</option>
        {fields.map(key => <option key={key} value={key}>{key}</option>)}
      </select>
    </div>
    <textarea ref={input} rows={6} maxLength={4096} value={text} aria-label="Message body"
      placeholder="Write your message here…" onChange={e => onChange(e.target.value)} />
    <div className="sd-editor-foot">
      <span>Use {fieldToken('name')} to personalize a greeting.</span>
      <span>{text.length.toLocaleString()} / 4,096</span>
    </div>
  </div>
}

export function SaveTemplateDialog({ initial, onClose, onSave, fields }: {
  initial: { id?: string; name: string; body: string }
  onClose: () => void
  onSave: (template: SavedTemplate) => void
  fields?: string[]
}) {
  const [name, setName] = useState(initial.name.slice(0, 64))
  const [body, setBody] = useState(initial.body)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !body.trim() || !name.trim()) return
    setBusy(true)
    setError('')
    try {
      const saved = await api<SavedTemplate>('/templates', 'POST', { id: initial.id, name: name.trim(), body })
      onSave(saved)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }
  return <ComposerDialog title={initial.id ? 'Edit local template' : 'Save local template'} onClose={onClose} busy={busy}>
    <form className="stack" onSubmit={submit}>
      <label className="field">Template name
        <input required autoFocus maxLength={64} value={name} onChange={e => setName(e.target.value)} placeholder="Appointment reminder" />
      </label>
      <BodyEditor text={body} fields={fields} onChange={setBody} />
      <p className="sd-caption">Local templates are reusable drafts. Live campaigns use templates approved in WhatsApp Manager.</p>
      {error && <div className="notice error" role="alert">{error}</div>}
      <div className="sd-actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy || !name.trim() || !body.trim()}>{busy ? 'Saving…' : 'Save template'}</button>
      </div>
    </form>
  </ComposerDialog>
}

type Template = CloudTemplate | SavedTemplate
const isCloud = (item: Template): item is CloudTemplate => 'language' in item

export function TemplatesView({ configured, onUse, notify, readOnly }: TemplateProps) {
  const { saved, setSaved, approved, savedError, cloudError, loading, reload } = useTemplateLibrary(configured)
  const [tab, setTab] = useState<'cloud'|'local'>(configured ? 'cloud' : 'local')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<{ id?: string; name: string; body: string } | null>(null)
  const [removing, setRemoving] = useState<SavedTemplate | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [preview, setPreview] = useState<Template | null>(null)
  const cloud = tab === 'cloud'
  const error = cloud ? cloudError : savedError
  const list: Template[] = cloud ? approved : saved
  const visible = list.filter(item => [item.name, item.body, isCloud(item) ? item.language : '']
    .join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const useItem = (item: Template) => {
    const data = isCloud(item) ? asApprovedTemplate(item, ['name', 'phone', 'group']) : { body: item.body }
    onUse({ ...blankDraft(), ...data })
  }
  const remove = async () => {
    if (deleting || !removing) return
    setDeleting(true)
    try {
      await api('/templates/' + encodeURIComponent(removing.id), 'DELETE')
      setSaved(previous => previous.filter(item => item.id !== removing.id))
      notify('Template deleted.', 'success')
      setRemoving(null)
    } catch (err) {
      notify(errorText(err), 'error')
      setRemoving(null)
    } finally { setDeleting(false) }
  }
  return <div className="page sd-library">
    <div className="page-head">
      <div>
        <h1>Templates</h1>
        <p>Choose an approved WhatsApp message or save a draft for your team.</p>
      </div>
      <div className="row">
        <button className="btn" disabled={loading} onClick={reload}><RefreshCw size={16} />{loading ? 'Refreshing…' : 'Refresh'}</button>
        {!readOnly && <button className="btn primary" onClick={() => setEditing({ name: '', body: '' })}><Plus size={17} />New local template</button>}
      </div>
    </div>
    <section className="card sd-library-panel">
      <div className="between sd-library-tools">
        <div className="sd-segments">
          <button aria-pressed={cloud} onClick={() => { setTab('cloud'); setQuery('') }}><Cloud size={15} />Approved · {approved.length}</button>
          <button aria-pressed={!cloud} onClick={() => { setTab('local'); setQuery('') }}><FileText size={15} />Local · {saved.length}</button>
        </div>
        <label className="sd-search"><Search size={16} /><input type="search" placeholder="Search templates" aria-label="Search templates" value={query} onChange={e => setQuery(e.target.value)} /></label>
      </div>
      <div className="sd-library-note">{cloud ?
        'Supported approved templates sync from WhatsApp Manager. Make changes there, then refresh here.' :
        'Local templates stay in this workspace. For live sends, select an approved version in the campaign editor.'}</div>
      {error && <div className="notice error" role="alert">{error}</div>}
      {visible.length === 0 && !error && <div className="sd-library-empty">
        {cloud ? <Cloud size={30} /> : <FileText size={30} />}
        <h2>{loading ? 'Loading templates…' : query ? 'No matching templates' : cloud && !configured ? 'Cloud templates are optional' : cloud ? 'No supported approved templates' : 'Save your first message'}</h2>
        {!loading && <p>{query ? 'Try a different name or phrase.' : cloud ? configured ?
          'Create a template in WhatsApp Manager and refresh after approval.' :
          'To sync approved templates, set up the Cloud API in Settings → Advanced. You can use saved drafts with WhatsApp Web.' :
          'Keep commonly used messages here for your next campaign.'}</p>}
        {!loading && query && <button className="btn small" onClick={() => setQuery('')}>Clear search</button>}
        {!loading && !cloud && !query && !readOnly && <button className="btn" onClick={() => setEditing({ name: '', body: '' })}><Plus size={16} />Create template</button>}
      </div>}
      {visible.length > 0 && <div className="sd-template-grid">
        {visible.map(item => <article className="sd-template" key={isCloud(item) ? templateKey(item) : item.id}>
          <div className="between">
            {isCloud(item) ? <span className="badge green"><CheckCircle2 size={13} /> Approved · {item.language}</span> : <span className="badge">Local draft</span>}
            {isCloud(item) && item.header && <span className="badge">{item.header}</span>}
            {!isCloud(item) && !readOnly && <div className="row">
              <button className="icon-btn" aria-label={'Edit ' + item.name} onClick={() => setEditing(item)}><Pencil size={15} /></button>
              <button className="icon-btn" aria-label={'Delete ' + item.name} onClick={() => setRemoving(item)}><Trash2 size={15} /></button>
            </div>}
          </div>
          <h3>{item.name}</h3>
          <p>{item.body}</p>
          <div className="between">
            <button className="btn small" onClick={() => setPreview(item)}>Preview</button>
            {!readOnly && <button className="btn small ghost" onClick={() => useItem(item)}>Use template <ArrowUpRight size={15} /></button>}
          </div>
        </article>)}
      </div>}
    </section>
    {editing && <SaveTemplateDialog initial={editing} onClose={() => setEditing(null)} onSave={next => {
      setSaved(previous => [next, ...previous.filter(item => item.id !== next.id)])
      setEditing(null)
      setTab('local')
      setQuery('')
      notify('Local template saved.', 'success')
    }} />}
    {removing && <ComposerDialog title="Delete local template?" busy={deleting} onClose={() => setRemoving(null)}>
      <div className="stack">
        <p>This removes “{removing.name}” from the library. Existing campaigns keep their messages.</p>
        <div className="sd-actions">
          <button className="btn" disabled={deleting} onClick={() => setRemoving(null)}>Cancel</button>
          <button className="btn danger" disabled={deleting} onClick={remove}>Delete template</button>
        </div>
      </div>
    </ComposerDialog>}
    {preview && <ComposerDialog title={preview.name} onClose={() => setPreview(null)}>
      <div className="stack">
        <WhatsAppPreviewCard recipientPhone="" recipientLabel="Example contact" template={isCloud(preview) ? preview : undefined} messageText={preview.body} />
        <p className="sd-caption">Fields are filled for each recipient in the campaign editor.</p>
        <div className="sd-actions">
          <button className="btn" onClick={() => setPreview(null)}>Close</button>
          {!readOnly && <button className="btn primary" onClick={() => useItem(preview)}>Use template <ArrowUpRight size={16} /></button>}
        </div>
      </div>
    </ComposerDialog>}
  </div>
}
