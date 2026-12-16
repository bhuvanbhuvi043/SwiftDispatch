import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, FileSpreadsheet, LockKeyhole, Upload, UsersRound, X } from 'lucide-react'
import { readContactWorkbook, readPastedNumbers, type ContactWorkbook } from '../src/utils/excelBridge'
import { COUNTRY_OPTIONS, getColumns, previewRows, suggestMapping, type ColumnMapping } from '../src/utils/phoneParser'
import './import.css'

type Contact = { name: string; phone: string; fields: Record<string, string> }
type Props = { onClose: () => void; onImport: (contacts: Contact[]) => void }
type Source = { label: string; book: ContactWorkbook; sheet: string; rows: string[][] }
const size = 5
const format = (n: number) => n.toLocaleString()
const message = (error: unknown) => error instanceof Error ? error.message : 'Could not read this list. Check the file and try again.'

export function ImportContacts({ onClose, onImport }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const stepTitle = useRef<HTMLHeadingElement>(null)
  const title = useId()
  const [source, setSource] = useState<Source | null>(null)
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const [mapping, setMapping] = useState<ColumnMapping>({ header: false, phone: -1, name: -1 })
  const [country, setCountry] = useState('IN')
  const [fields, setFields] = useState(true)
  const [consent, setConsent] = useState(false)
  const [issuesOnly, setIssuesOnly] = useState(false)
  const [page, setPage] = useState(0)

  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const reviewing = !!source
  useEffect(() => {
    if (content.current) content.current.scrollTop = 0
    stepTitle.current?.focus({ preventScroll: true })
  }, [reviewing])

  function resetReview() {
    setPage(0)
    setIssuesOnly(false)
    setConsent(false)
    setError('')
  }

  function chooseSheet(book: ContactWorkbook, label: string, sheet: string) {
    resetReview()
    setFields(true)
    try {
      const { rows } = book.select(sheet)
      setSource({ label, book, sheet, rows })
      setMapping(suggestMapping(rows))
      if (!rows.length) setError('This sheet is empty. Choose another sheet or go back and select a different file.')
    } catch (err) {
      setSource({ label, book, sheet, rows: [] })
      setError(message(err))
    }
  }

  async function load(file?: File) {
    if (busy || source || (!file && !paste.trim())) return
    setError('')
    setBusy(true)
    try {
      const book = file ? await readContactWorkbook(file) : await readPastedNumbers(paste)
      chooseSheet(book, file?.name ?? 'Pasted contacts', book.names[0])
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  const columns = useMemo(() => source ? getColumns(source.rows, mapping) : [], [source, mapping])
  const extra = columns.filter((col) => col.index !== mapping.phone && col.index !== mapping.name)
  const preview = useMemo(() => {
    const rows = source ? previewRows(source.rows, mapping, country, undefined, undefined, fields) : []
    const ready = rows.filter((r) => r.status === 'ready')
    const excluded = rows.filter((r) => r.status !== 'ready')
    const invalid = excluded.filter((r) => r.status === 'invalid').length
    return { rows, ready, excluded, invalid, duplicates: excluded.length - invalid }
  }, [source, mapping, country, fields])

  const visible = issuesOnly ? preview.excluded : preview.rows
  const total = preview.ready.length
  const mappingError = !source?.rows.length ? '' : mapping.phone < 0 ? 'Choose the column that contains phone numbers.'
    : mapping.phone === mapping.name ? 'Select different columns for the phone number and name.'
    : !preview.rows.length ? 'No contact rows found. Check the header setting and selected sheet.'
    : preview.rows.length > 20_000 ? 'Split the list into batches of up to 20,000 contacts.' : ''
  const options = columns.map(({ index, label }) => {
    const example = source?.rows[mapping.header ? 1 : 0]?.[index]?.trim()
    return <option key={index} value={index}>{label.slice(0, 60)}{example ? ' · ' + example.slice(0, 32) : ''}</option>
  })
  const canImport = !!source && !busy && consent && !mappingError && total > 0

  function submit() {
    if (!source) { void load(); return }
    if (!canImport) return
    try {
      onImport(preview.ready.map(({ name, normalized, fields }) => ({ name, phone: normalized, fields })))
    } catch (err) { setError(message(err)) }
  }

  return <dialog className={'sdi' + (source ? ' sdi-review' : '')} ref={dialog} aria-labelledby={title}
    onCancel={(e) => { e.preventDefault(); onClose() }}>
    <form className="sdi-form" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); submit() }}>
      <div className="sdi-head">
        <span className="sdi-icon"><UsersRound size={21}/></span>
        <div className="sdi-title">
          <h2 id={title} ref={stepTitle} tabIndex={-1}>{source ? 'Review contacts' : 'Import contacts'}</h2>
          <p>{source ? source.label : 'Use a spreadsheet or paste one or more numbers.'}</p>
        </div>
        <button type="button" className="sdi-icon-button" aria-label="Close import" onClick={onClose}><X size={20}/></button>
      </div>
      <div className="sdi-content" ref={content} aria-busy={busy}>
        {!source ? <>
          <input ref={input} type="file" hidden accept=".xlsx,.xls,.csv" aria-label="Choose a contact file" disabled={busy}
            onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (file) void load(file) }}/>
          <button type="button" disabled={busy} className={'sdi-drop' + (dragging ? ' sdi-drag' : '')}
            onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              if (e.dataTransfer.files.length !== 1) setError('Choose one file at a time.')
              else void load(e.dataTransfer.files[0])
            }} onClick={() => input.current?.click()}>
            <FileSpreadsheet size={31} strokeWidth={1.7}/>
            <strong>{busy ? 'Reading contacts…' : 'Drop a spreadsheet here'}</strong>
            <span>Excel or CSV · Up to 10 MB</span>
            <span className="sdi-pick"><Upload size={15}/>Choose file</span>
          </button>
          <div className="sdi-divider">or</div>
          <label className="sdi-label">Paste numbers or a table
            <textarea disabled={busy} rows={4} autoComplete="off" spellCheck={false} value={paste}
              onChange={(e) => { setPaste(e.target.value); setError('') }}
              placeholder={'One number per line, or paste rows from Excel.\nInclude the country code for international numbers.'}/>
          </label>
          <p className="sdi-hint"><LockKeyhole size={14}/>Your list stays in this browser tab. Importing sends no messages.</p>
        </> : <>
          <div className="sdi-grid">
            {source.book.names.length > 1 && <label className="sdi-label">Worksheet
              <select value={source.sheet} onChange={(e) => chooseSheet(source.book, source.label, e.target.value)}>
                {source.book.names.map((name) => <option key={name}>{name}</option>)}
              </select>
            </label>}
            <label className="sdi-label">Default country
              <select value={country} onChange={(e) => { setCountry(e.target.value); resetReview() }}>
                {COUNTRY_OPTIONS.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
              </select>
            </label>
            <label className="sdi-label">Phone column
              <select value={mapping.phone} onChange={(e) => { setMapping({ ...mapping, phone: Number(e.target.value) }); resetReview() }}>
                <option value={-1}>Choose a column</option>{options}
              </select>
            </label>
            <label className="sdi-label">Name column
              <select value={mapping.name} onChange={(e) => { setMapping({ ...mapping, name: Number(e.target.value) }); resetReview() }}>
                <option value={-1}>No name column</option>{options}
              </select>
            </label>
          </div>
          <div className="sdi-options">
            <label className="sdi-check">
              <input type="checkbox" checked={mapping.header} onChange={(e) => { setMapping({ ...mapping, header: e.target.checked }); resetReview() }}/>
              First row contains headers
            </label>
            {extra.length > 0 && <label className="sdi-check">
              <input type="checkbox" checked={fields} onChange={(e) => { setFields(e.target.checked); resetReview() }}/>
              Keep extra columns for personalization
            </label>}
          </div>
          {fields && extra.length > 0 && !mappingError && <p className="sdi-fields">
            {extra.map(({ key }) => <code key={key}>{'{{' + key + '}}'}</code>)}
          </p>}
          {mappingError && <p className="sdi-warning" role="status">{mappingError}</p>}
          {!!preview.rows.length && <>
            <div className="sdi-summary">
              <div aria-live="polite"><strong>{format(total)} ready</strong>
                <span>{format(preview.invalid)} invalid</span>
                <span>{format(preview.duplicates)} {preview.duplicates === 1 ? 'duplicate' : 'duplicates'}</span>
              </div>
              {!!preview.excluded.length && <button type="button" className="sdi-link" aria-pressed={issuesOnly}
                onClick={() => { setIssuesOnly(!issuesOnly); setPage(0) }}>{issuesOnly ? 'Show all rows' : 'Review excluded rows'}</button>}
            </div>
            <div className="sdi-list">
              <div className="sdi-table">
                <table aria-label="Contact import preview">
                  <thead><tr><th>Row</th><th>Name<span className="sdi-original"> and original</span></th><th>Original</th><th>Number to import</th></tr></thead>
                  <tbody>{visible.slice(page * size, page * size + size).map((r) => <tr key={r.rowNumber}>
                    <td>{r.rowNumber}</td><td>{r.name || '—'}<small className="sdi-original">{r.rawPhone || 'Missing number'}</small></td><td>{r.rawPhone || '—'}</td>
                    <td>{r.status === 'ready' ? <span className="sdi-valid"><Check size={14}/>{r.display}</span> :
                      <span className="sdi-reason">{r.reason}</span>}</td>
                  </tr>)}</tbody>
                </table>
              </div>
              {visible.length > size && <div className="sdi-pagination">
                <span>{format(page * size + 1)}–{format(Math.min((page + 1) * size, visible.length))} of {format(visible.length)}</span>
                <button type="button" className="sdi-icon-button" aria-label="Previous rows" disabled={!page} onClick={() => setPage(page - 1)}><ChevronLeft size={16}/></button>
                <button type="button" className="sdi-icon-button" aria-label="Next rows" disabled={(page + 1) * size >= visible.length} onClick={() => setPage(page + 1)}><ChevronRight size={16}/></button>
              </div>}
            </div>
            {total > 0 && !mappingError ? <label className="sdi-check sdi-consent">
              <input type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)}/>
              I checked the phone numbers and have permission to message everyone being imported on WhatsApp.
            </label> : !total && <p className="sdi-warning">No valid numbers to import. Check the phone column and default country.</p>}
          </>}
        </>}
        {error && <p role="alert" className="sdi-warning">{error}</p>}
      </div>
      <div className="sdi-footer">
        <button className="sdi-btn" type="button" onClick={() => {
          if (!source) { onClose(); return }
          resetReview()
          setSource(null)
        }}>{source ? <><ArrowLeft size={16}/>Back</> : 'Cancel'}</button>
        <button className="sdi-btn sdi-primary" type="submit" disabled={source ? !canImport : busy || !paste.trim()}>
          {source ? 'Import ' + format(total) + (total === 1 ? ' contact' : ' contacts') : 'Review contacts'}<ArrowRight size={16}/>
        </button>
      </div>
    </form>
  </dialog>
}
