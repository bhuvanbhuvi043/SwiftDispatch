import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight, Ban, CheckCircle2, ChevronLeft, ChevronRight, Download, FileSpreadsheet,
  FolderInput, Info, Pencil, Plus, RefreshCw, Search, Send, Trash2, Upload, UserPlus, UsersRound, X,
} from 'lucide-react';
import type { Contact, PageProps } from '../types';
import { api, messageOf } from '../utils/api';
import {
  COUNTRY_OPTIONS, getColumns, normalizePhoneNumber, previewRows, suggestMapping,
  type ColumnMapping, type ImportPreviewRow,
} from '../utils/phoneParser';
import {
  downloadSampleExcelTemplate, downloadWorkbook, readContactWorkbook, readPastedNumbers,
  type ContactWorkbook,
} from '../utils/excelBridge';
import '../contacts.css';

type Suppression = { phone: string; at: string; source: string };
type Props = PageProps & { onCompose: (ids: string[]) => void };
type Dialog =
  | { kind: 'edit'; contact?: Contact }
  | { kind: 'import'; sample?: boolean }
  | { kind: 'optOut' | 'reinstate'; phone: string }
  | { kind: 'delete' | 'label'; ids: string[] };

const unique = (values: string[]) => [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b));
const parseTags = (value: string) => unique(value.split(',').map((t) => t.trim()));
const count = (n: number) => n.toLocaleString();
const date = (value: string) => new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const permitted = (c: Contact) => c.consent && !c.optedOut;

function DialogFrame({ title, close, children, large = false, busy = false }: {
  title: string; close: () => void; children: ReactNode; large?: boolean; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-labelledby="cb-dialog-title" className={'cb-dialog' + (large ? ' cb-wide' : '')}
    onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}>
    <div className="between cb-dialog-head">
      <h2 id="cb-dialog-title">{title}</h2>
      <button type="button" className="icon-btn" aria-label="Close dialog" disabled={busy} onClick={close}><X size={19}/></button>
    </div>
    {children}
  </dialog>;
}

function Pagination({ page, size, total, change }: { page: number; size: number; total: number; change: (n: number) => void }) {
  if (!total) return null;
  return <div className="between cb-pages">
    <span className="muted">{count(page * size + 1)}–{count(Math.min((page + 1) * size, total))} of {count(total)}</span>
    <div className="row">
      <button type="button" className="icon-btn" aria-label="Previous page" disabled={page === 0} onClick={() => change(page - 1)}><ChevronLeft size={17}/></button>
      <span>Page {page + 1} of {count(Math.ceil(total / size))}</span>
      <button type="button" className="icon-btn" aria-label="Next page" disabled={(page + 1) * size >= total} onClick={() => change(page + 1)}><ChevronRight size={17}/></button>
    </div>
  </div>;
}

function CountrySelect({ value, change }: { value: string; change: (value: string) => void }) {
  return <label className="field">Default country
    <select value={value} onChange={(e) => change(e.target.value)}>
      {COUNTRY_OPTIONS.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}
    </select>
  </label>;
}

function Consent({ enabled, change, source, setSource, multiple = false, renew = false }: {
  enabled: boolean; change: (v: boolean) => void; source: string; setSource: (v: string) => void; multiple?: boolean; renew?: boolean;
}) {
  return <div className="cb-consent">
    <label className="cb-check">
      <input type="checkbox" checked={enabled} onChange={(e) => change(e.target.checked)} required={renew}/>
      {renew ? 'I have new, explicit permission to send WhatsApp messages to this number.' :
        multiple ? 'Every new recipient agreed to receive WhatsApp messages from us.' :
        'This person agreed to receive WhatsApp messages from us.'}
    </label>
    {enabled ? <label className="field">Consent evidence
      <input maxLength={500} required value={source} placeholder="Where and when permission was given, or a record reference"
        onChange={(e) => setSource(e.target.value)}/>
    </label> : !renew && <small className="muted">Without permission, contacts are saved but excluded from campaigns.</small>}
  </div>;
}

function Labels({ group, tags, setGroup, setTags, groups }: {
  group: string; tags: string; setGroup: (v: string) => void; setTags: (v: string) => void; groups: string[];
}) {
  return <div className="cb-grid">
    <label className="field">Group<input maxLength={80} list="cb-groups" placeholder="Choose or create a group" value={group} onChange={(e) => setGroup(e.target.value)}/></label>
    <datalist id="cb-groups">{groups.map((v) => <option value={v} key={v}/>)}</datalist>
    <label className="field">Tags<input placeholder="Separate tags with commas" value={tags} onChange={(e) => setTags(e.target.value)}/></label>
  </div>;
}

type FormProps = {
  groups: string[]; close: () => void; done: (message: string) => Promise<void>;
};

function ManageContact({ dialog, groups, close, done }: FormProps & { dialog: Exclude<Dialog, {kind:'import'}> }) {
  const prior = dialog.kind === 'edit' ? dialog.contact : undefined;
  const [phone, setPhone] = useState(prior ? '+' + prior.phone : 'phone' in dialog && dialog.phone ? '+' + dialog.phone : '');
  const [name, setName] = useState(prior?.name ?? '');
  const [country, setCountry] = useState('IN');
  const [group, setGroup] = useState(prior?.group ?? '');
  const [tags, setTags] = useState(prior?.tags.join(', ') ?? '');
  const [fields, setFields] = useState(Object.entries(prior?.fields ?? {}));
  const [consent, setConsent] = useState(prior?.consent ?? false);
  const [source, setSource] = useState(prior?.consentSource ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const action = dialog.kind;
  const title = {
    edit: prior ? 'Edit contact' : 'Add contact', optOut: 'Record opt-out', reinstate: 'Record new permission',
    label: 'Organize contacts', delete: 'Remove contacts?',
  }[action];
  const button = { edit: prior ? 'Save changes' : 'Add contact', optOut: 'Block messages', reinstate: 'Record opt-in', label: 'Apply changes', delete: 'Remove contacts' }[action];
  const normalized = normalizePhoneNumber(phone, country);
  const submit = async () => {
    setError('');
    setBusy(true);
    try {
      if ('ids' in dialog) {
        await api('/contacts/organize', 'POST', { action, ids: dialog.ids, group, tags: parseTags(tags), confirm: true });
        await done(action === 'delete' ? 'Contacts removed. Opt-outs are preserved.' : 'Group and tags updated.');
      } else {
        if (!normalized.valid) throw new Error(normalized.reason || 'Enter a valid number.');
        const validFields = fields.map(([key, value]) => [key.trim(), value.trim()]);
        if (new Set(validFields.map(([key]) => key)).size !== validFields.length) throw new Error('Each field needs a different name.');
        const body = { phone: normalized.normalized, name, group, tags: parseTags(tags), fields: Object.fromEntries(validFields), consent, consentSource: source };
        if (action === 'optOut') {
          await api('/contacts/opt-out', 'POST', { phone: normalized.normalized });
          await done('Number added to the opt-out list.');
        } else if (action === 'reinstate') {
          await api('/contacts/reinstate', 'POST', { ...body, confirm: true });
          await done('New consent recorded. This contact is eligible again.');
        } else {
          await api(prior ? '/contacts/' + prior.id : '/contacts', prior ? 'PATCH' : 'POST', body);
          await done(prior ? 'Contact updated.' : 'Contact saved.');
        }
      }
    } catch (err) {
      setError(messageOf(err));
    } finally { setBusy(false); }
  };

  return <DialogFrame title={title} close={close} busy={busy}>
    <form className="stack cb-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {'ids' in dialog ? <>
        <p>{action === 'delete' ? 'Remove ' + count(dialog.ids.length) + ' selected contact(s) from your address book? This cannot be undone. Opt-outs and existing campaign history are preserved.' :
          'Update ' + count(dialog.ids.length) + ' selected contact(s). A new group replaces the current group. Tags are added to existing tags.'}</p>
        {action === 'label' && <Labels {...{ group, tags, setGroup, setTags, groups }}/>}
      </> : <>
        {action === 'edit' && <label className="field">Name<input maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name"/></label>}
        {prior || ('phone' in dialog && dialog.phone)
          ? <div className="cb-fixed"><span className="muted">Phone</span><strong>{normalized.display}</strong></div>
          : <div className="cb-grid">
            <CountrySelect value={country} change={setCountry}/>
            <label className="field">Phone<input required type="tel" placeholder="Mobile number" value={phone} onChange={(e) => setPhone(e.target.value)}/>
              {phone && <small className={normalized.valid ? 'muted' : 'cb-error'}>{normalized.valid ? normalized.display : normalized.reason}</small>}
            </label>
          </div>}
        {action === 'edit' && <>
          <Labels {...{ group, tags, setGroup, setTags, groups }}/>
          <details className="cb-details" open={fields.length > 0 || undefined}>
            <summary>Personalization fields ({fields.length})</summary>
            <div className="stack">
              {fields.map(([key, value], i) => <div className="cb-pair" key={i}>
                <input required aria-label={'Field name ' + (i + 1)} placeholder="invoice_no" pattern="[a-z][a-z0-9_]{0,39}" title="Lowercase letters, digits and underscores. Start with a letter."
                  value={key} onChange={(e) => setFields(fields.map((f, j) => j === i ? [e.target.value, value] : f))}/>
                <input aria-label={'Field value ' + (i + 1)} value={value} maxLength={500} placeholder="Value"
                  onChange={(e) => setFields(fields.map((f, j) => j === i ? [key, e.target.value] : f))}/>
                <button type="button" aria-label={'Remove field ' + (i + 1)} className="icon-btn" onClick={() => setFields(fields.filter((_, j) => j !== i))}><X size={16}/></button>
              </div>)}
              <button type="button" className="btn small" disabled={fields.length >= 30} onClick={() => setFields([...fields, ['', '']])}><Plus size={14}/>Add field</button>
            </div>
          </details>
        </>}
        {action === 'optOut' ? <p className="notice">Future campaigns will exclude this number, even if it is deleted and imported again. Only fresh permission can restore messaging.</p>
          : prior?.optedOut ? <p className="notice">This person opted out. Use the Opt-outs list to record new permission.</p>
          : prior?.consent ? <div className="notice success">Consent recorded {prior.consentAt && date(prior.consentAt)} · {prior.consentSource}</div>
          : <Consent enabled={consent} change={setConsent} source={source} setSource={setSource} renew={action === 'reinstate'}/>}
      </>}
      {error && <p role="alert" className="notice error">{error}</p>}
      <div className="row cb-actions">
        <button type="button" className="btn" onClick={close} disabled={busy}>Cancel</button>
        <button type="submit" className={'btn ' + (['delete', 'optOut'].includes(action) ? 'danger' : 'primary')} disabled={busy}>{busy ? 'Saving…' : button}</button>
      </div>
    </form>
  </DialogFrame>;
}
const demoRows = [
  ['Name', 'Phone', 'City', 'Invoice no.'],
  ['Maya Rao', '+1 202 555 0100', 'Seattle', 'INV-2401'],
  ['Daniel Lee', '+1 202 555 0101', 'Portland', 'INV-2402'],
  ['Maya Rao', '+1 (202) 555-0100', 'Seattle', 'INV-2401'],
  ['Priya Shah', '12345', 'Boston', 'INV-2403'],
  ['Jordan Chen', '+1 202 555 0103', 'Austin', 'INV-2404'],
];

const simpleBook = (rows: string[][], label: string): ContactWorkbook => ({
  names: [label], select: () => ({ rows, name: label }),
});

function getLegacyRows() {
  const data = JSON.parse(window.localStorage.getItem('swiftdispatch_state_v1') || 'null');
  if (!data || !Array.isArray(data.rawRows) || !data.rawRows.length) throw new Error('No previous local contacts found in this browser.');
  if (!data.sourceMeta?.fileName || /sample|demo/i.test(data.sourceMeta.fileName)) throw new Error('The previous sheet is missing its source or contains sample data. Import a verified file instead.');
  return [['Phone', 'Name'], ...data.rawRows.map((r: { rawPhone?: string; name?: string }) => [String(r.rawPhone ?? ''), String(r.name ?? '')])];
}

function ImportContacts({ contacts, suppressed, groups, close, done, sample }: FormProps & {
  contacts: Contact[]; suppressed: Suppression[]; sample: boolean;
}) {
  const [workbook, setWorkbook] = useState<ContactWorkbook | null>(sample ? simpleBook(demoRows, 'Example contacts') : null);
  const [filename, setFilename] = useState(sample ? 'Sample workbook' : '');
  const [sheet, setSheet] = useState(sample ? 'Example contacts' : '');
  const [matrix, setMatrix] = useState<string[][]>(sample ? demoRows : []);
  const [mapping, setMapping] = useState<ColumnMapping>(() => suggestMapping(sample ? demoRows : []));
  const [paste, setPaste] = useState('');
  const [country, setCountry] = useState('IN');
  const [extra, setExtra] = useState(false);
  const [group, setGroup] = useState('');
  const [tags, setTags] = useState('');
  const [consent, setConsent] = useState(false);
  const [source, setSource] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(0);
  const [issues, setIssues] = useState(false);
  const [legacy] = useState(() => {
    try { return Object.keys(window.localStorage).includes('swiftdispatch_state_v1'); } catch { return false; }
  });
  const fileRef = useRef<HTMLInputElement>(null);
  const existing = useMemo(() => new Set(contacts.map((c) => c.phone)), [contacts]);
  const blocked = useMemo(() => new Set(suppressed.map((c) => c.phone)), [suppressed]);
  const rows = useMemo(() => previewRows(matrix, mapping, country, existing, blocked, extra), [matrix, mapping, country, existing, blocked, extra]);
  const columns = useMemo(() => getColumns(matrix, mapping), [matrix, mapping]);
  const extras = columns.filter((c) => c.index !== mapping.phone && c.index !== mapping.name);
  const ready = rows.filter((r) => r.status === 'ready');
  const skipped = rows.filter((r) => r.status !== 'ready');
  const counts = (status: ImportPreviewRow['status']) => rows.filter((r) => r.status === status).length;
  const shown = issues ? skipped : rows;
  const safePage = Math.min(page, Math.max(0, Math.ceil(shown.length / 5) - 1));
  const resetConfirmation = () => { setConfirmed(false); setIssues(false); setPage(0); setError(''); };
  const choose = (book: ContactWorkbook, name: string) => {
    resetConfirmation();
    setSheet(name);
    setExtra(false);
    setMatrix([]);
    setConsent(false);
    setSource('');
    try {
      const { rows: next } = book.select(name);
      setMapping(suggestMapping(next));
      setMatrix(next);
      if (!next.length) setError('This worksheet is empty. Select another sheet or choose a new file.');
    } catch (err) { setError(messageOf(err)); }
  };
  const load = async (label: string, read: () => Promise<ContactWorkbook>) => {
    if (sample || busy) return;
    setBusy(true);
    setError('');
    try {
      const book = await read();
      setWorkbook(book);
      setFilename(label);
      choose(book, book.names[0]);
    } catch (err) { setError(messageOf(err)); }
    finally { setBusy(false); }
  };
  const loadFile = (file?: File) => { if (file) void load(file.name, () => readContactWorkbook(file)); };
  const submit = async () => {
    if (sample || !confirmed || !ready.length || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api<{ imported: number; skipped: number }>('/contacts/import', 'POST', {
        contacts: ready.map((r) => ({ phone: r.normalized, name: r.name, fields: r.fields })),
        group, tags: parseTags(tags), consent, consentSource: source,
      });
      const excluded = skipped.length + result.skipped;
      await done(count(result.imported) + ' contacts added' + (excluded ? ' · ' + count(excluded) + ' excluded' : '') + '.');
    } catch (err) { setError(messageOf(err)); }
    finally { setBusy(false); }
  };
  const change = (next: ColumnMapping) => { setMapping(next); resetConfirmation(); };
  const options = columns.map(({ index, label }) => <option value={index} key={index}>{index + 1} · {label}{!mapping.header && matrix[0]?.[index] ? ' · ' + matrix[0][index].slice(0, 24) : ''}</option>);

  return <DialogFrame title={sample ? 'Sample import preview' : workbook ? 'Review your import' : 'Import contacts'} large={!!workbook} close={close} busy={busy}>
    <form className="stack cb-form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {sample && <p className="notice"><Info size={16}/> Preview only. Sample records cannot be saved, exported to a campaign or messaged.</p>}
      {!workbook ? <>
        <input ref={fileRef} type="file" hidden accept=".xlsx,.xls,.csv" onChange={(e) => { loadFile(e.target.files?.[0]); e.target.value = ''; }}/>
        <button type="button" className="cb-drop" disabled={busy} onClick={() => fileRef.current?.click()}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); loadFile(e.dataTransfer.files[0]); }}>
          <FileSpreadsheet size={29}/><strong>{busy ? 'Reading file…' : 'Choose a file or drop it here'}</strong>
          <span>XLSX, XLS or CSV · Up to 10 MB and 20,000 contacts</span>
        </button>
        <div className="between">
          <button type="button" className="btn ghost small" onClick={() => void downloadSampleExcelTemplate().catch((e) => setError(messageOf(e)))}><Download size={15}/>Blank workbook</button>
          {legacy && <button type="button" className="btn small" disabled={busy} onClick={() => void load('Previous local sheet', async () => simpleBook(getLegacyRows(), 'Previous local sheet'))}>Review previous local contacts</button>}
        </div>
        <label className="field">Or paste a list or table
          <textarea rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'One number per line, or rows copied from a spreadsheet.\nInclude + and the country calling code for international numbers.'}/>
        </label>
        <div className="row cb-actions">
          <button type="button" className="btn" onClick={close} disabled={busy}>Cancel</button>
          <button type="button" className="btn primary" onClick={() => void load('Pasted contacts', () => readPastedNumbers(paste))}
            disabled={!paste.trim() || busy}>Review pasted list<ArrowRight size={16}/></button>
        </div>
      </> : <>
        <div className="between cb-source"><strong><FileSpreadsheet size={17}/>{filename}</strong>
          {!sample && <button type="button" className="btn small" disabled={busy} onClick={() => { setWorkbook(null); setMatrix([]); resetConfirmation(); }}>Change source</button>}
        </div>
        <div className="cb-grid">
          <label className="field">Worksheet
            <select value={sheet} onChange={(e) => choose(workbook, e.target.value)}>
              {workbook.names.map((n) => <option value={n} key={n}>{n}</option>)}
            </select>
          </label>
          <CountrySelect value={country} change={(v) => { setCountry(v); resetConfirmation(); }}/>
          <label className="field">Phone column
            <select value={mapping.phone} onChange={(e) => change({ ...mapping, phone: Number(e.target.value) })}>
              <option value={-1}>Choose a column…</option>{options}
            </select>
          </label>
          <label className="field">Name column
            <select value={mapping.name} onChange={(e) => change({ ...mapping, name: Number(e.target.value) })}>
              <option value={-1}>No name column</option>{options}
            </select>
          </label>
        </div>
        <div className="row">
          <label className="cb-check"><input type="checkbox" checked={mapping.header} onChange={(e) => change({ ...mapping, header: e.target.checked })}/>First row contains headers</label>
          {!!extras.length && <label className="cb-check"><input type="checkbox" checked={extra} onChange={(e) => { setExtra(e.target.checked); resetConfirmation(); }}/>Keep extra columns for personalization</label>}
        </div>
        {!!extras.length && extra && <p className="muted cb-wrap">Fields to save · {extras.map((c) => '{{' + c.key + '}}').join(', ')}</p>}
        {mapping.phone < 0 ? <p className="notice">Choose the column with actual phone numbers. Order numbers and IDs can look like phone numbers.</p>
          : mapping.phone === mapping.name ? <p className="notice error">Choose different columns for phone and name.</p>
          : rows.length === 0 ? <p className="notice">No data rows found. Check the worksheet and header setting.</p>
          : <>
            <div className="between">
              <div className="row cb-totals">
                <span className="badge green">{count(ready.length)} new</span>
                <span>{counts('invalid')} invalid</span><span>{counts('duplicate')} {counts('duplicate')===1?'duplicate':'duplicates'}</span>
                <span>{counts('existing')} existing</span><span>{counts('suppressed')} opted out</span>
              </div>
              {skipped.length > 0 && <button type="button" className="btn small" onClick={() => { setIssues(!issues); setPage(0); }}>{issues ? 'Show all' : 'Review exclusions'}</button>}
            </div>
            <div className="cb-preview">
              <div className="table-wrap">
                <table><thead><tr><th>Row</th><th>Name</th><th>Source value</th><th>Destination</th><th>Result</th></tr></thead>
                  <tbody>{shown.slice(safePage * 5, safePage * 5 + 5).map((r) => <tr key={r.rowNumber}>
                    <td>{r.rowNumber}</td><td>{r.name || '—'}</td><td>{r.rawPhone || '—'}</td><td>{r.normalized ? r.display : '—'}</td>
                    <td><span className={'badge ' + (r.status === 'ready' ? 'green' : r.status === 'invalid' ? 'red' : 'amber')}>{r.status}</span>
                      {r.reason && <small className="muted">{r.reason}</small>}</td>
                  </tr>)}</tbody>
                </table>
              </div>
              <Pagination page={safePage} change={setPage} size={5} total={shown.length}/>
            </div>
            {!sample && skipped.length > 0 && <button type="button" className="btn small ghost cb-fit" onClick={() => void downloadWorkbook('excluded-contacts.xlsx',
              [['Row', 'Name', 'Source phone', 'Status', 'Reason'], ...skipped.map((r) => [String(r.rowNumber), r.name, r.rawPhone, r.status, r.reason])])
              .catch((e) => setError(messageOf(e)))}><Download size={15}/>Export excluded rows</button>}
          </>}
        {!sample && ready.length > 0 && <>
          <Labels {...{ group, tags, setGroup, setTags, groups }}/>
          <Consent enabled={consent} change={setConsent} source={source} setSource={setSource} multiple/>
          <label className="cb-check"><input type="checkbox" checked={confirmed} required onChange={(e) => setConfirmed(e.target.checked)}/>
            I reviewed the phone column and country. Only {count(ready.length)} new contacts will be added.</label>
        </>}
        <div className="row cb-actions">
          <button type="button" className="btn" onClick={close} disabled={busy}>{sample ? 'Close preview' : 'Cancel'}</button>
          {!sample && <button type="submit" className="btn primary" disabled={busy || !confirmed || !ready.length}>{busy ? 'Importing…' : 'Import ' + count(ready.length) + ' contacts'}</button>}
        </div>
      </>}
      {error && <p role="alert" className="notice error">{error}</p>}
    </form>
  </DialogFrame>;
}

type ContactTab = 'all' | 'ready' | 'unknown' | 'optOut';
const PAGE = 25;

export function ContactsView({ notify, readOnly, onCompose }: Props) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [suppressed, setSuppressed] = useState<Suppression[]>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [tab, setTab] = useState<ContactTab>('all');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('');
  const [tag, setTag] = useState('');
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const token = ++latest.current;
    setBusy(true);
    setError('');
    try {
      const [next, blocks] = await Promise.all([api<Contact[]>('/contacts'), api<Suppression[]>('/contacts/opt-outs')]);
      if (token !== latest.current) return;
      setContacts(next);
      setSuppressed(blocks);
      setSelected(new Set());
    } catch (err) {
      if (token === latest.current) setError(messageOf(err));
    } finally {
      if (token === latest.current) setBusy(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    return () => { latest.current++; };
  }, [refresh]);

  const groups = useMemo(() => unique(contacts.map((c) => c.group)), [contacts]);
  const tags = useMemo(() => unique(contacts.flatMap((c) => c.tags)), [contacts]);
  const byPhone = useMemo(() => new Map(contacts.map((c) => [c.phone, c])), [contacts]);
  const eligible = useMemo(() => contacts.filter(permitted), [contacts]);
  const unknown = useMemo(() => contacts.filter((c) => !c.consent && !c.optedOut), [contacts]);
  const tabs: [ContactTab, string, number][] = [
    ['all', 'All contacts', contacts.length], ['ready', 'Opted in', eligible.length],
    ['unknown', 'No consent', unknown.length], ['optOut', 'Opt-outs', suppressed.length],
  ];
  const search = query.trim().toLowerCase();
  const matches = (value: string) => !search || value.toLowerCase().includes(search) ||
    (/^[+\d ()-]+$/.test(search) && !!search.replace(/\D/g, '') && value.includes(search.replace(/\D/g, '')));
  const filtered = useMemo(() => (tab === 'ready' ? eligible : tab === 'unknown' ? unknown : contacts)
    .filter((c) => (!group || group === c.group) && (!tag || c.tags.includes(tag)) && matches([c.name, c.phone, c.group, ...c.tags].join(' '))),
    [tab, eligible, unknown, contacts, search, group, tag]);
  const blocks = useMemo(() => suppressed.filter((s) => matches(s.phone + ' ' + (byPhone.get(s.phone)?.name ?? ''))), [suppressed, byPhone, search]);
  const optedOut = tab === 'optOut';
  const total = optedOut ? blocks.length : filtered.length;
  const safePage = Math.min(page, Math.max(0, Math.ceil(total / PAGE) - 1));
  const start = safePage * PAGE;
  const pageRows = filtered.slice(start, start + PAGE);
  const chosen = filtered.filter((c) => selected.has(c.id));
  const allPage = pageRows.length > 0 && pageRows.every((c) => selected.has(c.id));
  const recipients = chosen.filter(permitted);
  const selection = (ids: string[], checked: boolean) => {
    const next = new Set(selected);
    ids.forEach((id) => checked ? next.add(id) : next.delete(id));
    setSelected(next);
  };
  const restart = () => { setPage(0); setSelected(new Set()); };
  const clear = () => { setQuery(''); setGroup(''); setTag(''); restart(); };
  const formProps: FormProps = {
    groups, close: () => setDialog(null),
    done: async (message) => {
      if (dialog?.kind === 'reinstate' || dialog?.kind === 'import' || (dialog?.kind === 'edit' && !dialog.contact)) {
        setTab('all'); clear();
      } else if (dialog?.kind === 'label' || dialog?.kind === 'delete' || dialog?.kind === 'edit') clear();
      setDialog(null);
      notify(message, 'success');
      await refresh();
    },
  };

  const exportBook = async () => {
    try {
      if (optedOut) {
        await downloadWorkbook('opt-outs.xlsx', [['Phone', 'Name', 'Recorded at', 'Source'],
          ...blocks.map((b) => ['+' + b.phone, byPhone.get(b.phone)?.name ?? '', b.at, b.source])]);
        return;
      }
      const data = chosen.length ? chosen : filtered;
      const keys = unique(data.flatMap((c) => Object.keys(c.fields)));
      if (keys.length > 500 || (9 + keys.length) * data.length > 1_000_000) throw new Error('Filter or select fewer contacts to export this many custom fields.');
      await downloadWorkbook('contacts.xlsx', [
        ['Mobile', 'Name', 'Group', 'Tags', 'Permission', 'Consent evidence', 'Recorded at', ...keys],
        ...data.map((c) => ['+' + c.phone, c.name, c.group, c.tags.join(', '), c.optedOut ? 'Opted out' : c.consent ? 'Opted in' : 'No consent',
          c.consentSource, c.consentAt ?? '', ...keys.map((k) => c.fields[k] ?? '')]),
      ]);
    } catch (err) { notify(messageOf(err), 'error'); }
  };

  return <section className="page cb-page">
    <header className="page-head">
      <div><h1>Contacts</h1><p>Manage your audience, organize groups and record permission.</p></div>
      <div className="row">
        {total > 0 && <button className="btn" onClick={() => void exportBook()}><Download size={16}/>{chosen.length ? 'Export selected' : 'Export'}</button>}
        {!readOnly && <>
          <button className="btn" onClick={() => setDialog({ kind: 'import' })}><Upload size={16}/>Import</button>
          <button className="btn primary" onClick={() => setDialog({ kind: 'edit' })}><UserPlus size={16}/>Add contact</button>
        </>}
      </div>
    </header>
    {error && <div className="notice error between" role="alert">{error}<button className="btn small" onClick={() => void refresh()}>Try again</button></div>}
    <div className="card cb-book">
      <div className="between cb-top">
        <div className="cb-tabs" aria-label="Contact status">
          {tabs.map(([id, title, n]) => <button type="button" key={id} aria-pressed={tab === id} onClick={() => { setTab(id); clear(); }}>{title}<span>{count(n)}</span></button>)}
        </div>
        <button className="icon-btn" disabled={busy} aria-label="Refresh contacts" onClick={() => void refresh()}><RefreshCw size={15}/></button>
      </div>
      <div className="cb-tools">
        <label className="cb-search">
          <Search size={16}/>
          <input type="search" aria-label="Search contacts" placeholder={optedOut ? 'Search by name or number' : 'Search by name, phone or tag'} value={query}
            onChange={(e) => { setQuery(e.target.value); restart(); }}/>
        </label>
        {optedOut ? !readOnly && <button className="btn" onClick={() => setDialog({ kind: 'optOut', phone: '' })}><Ban size={15}/>Record opt-out</button> : <>
          <select aria-label="Filter by group" value={group} onChange={(e) => { setGroup(e.target.value); restart(); }}>
            <option value="">All groups</option>{groups.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
          <select aria-label="Filter by tag" value={tag} onChange={(e) => { setTag(e.target.value); restart(); }}>
            <option value="">All tags</option>{tags.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </>}
        {(query || tag || group) && <button className="btn small ghost" onClick={clear}>Clear filters</button>}
      </div>
      {optedOut && <div className="cb-info"><Info size={15}/>Opt-outs remain blocked after deletion or re-import. Record fresh permission before restoring a number.</div>}
      {!readOnly && !optedOut && !!chosen.length && <div className="between cb-bulk">
        <div className="row">
          <strong>{count(chosen.length)} selected</strong>
          {chosen.length < filtered.length && filtered.length <= 20_000 && <button className="btn small ghost" onClick={() => setSelected(new Set(filtered.map((c) => c.id)))}>Select all {count(filtered.length)}</button>}
          <button className="btn small ghost" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
        <div className="row">
          <button className="btn small" onClick={() => setDialog({ kind: 'label', ids: chosen.map((c) => c.id) })}><FolderInput size={15}/>Organize</button>
          <button className="btn small" onClick={() => setDialog({ kind: 'delete', ids: chosen.map((c) => c.id) })}><Trash2 size={15}/>Remove</button>
          <button className="btn primary small" disabled={!recipients.length} onClick={() => onCompose(recipients.map((c) => c.id))}>
            <Send size={14}/>Compose for {count(recipients.length)} opted in
          </button>
        </div>
      </div>}
      {busy && !contacts.length && !suppressed.length ? <div className="empty" role="status">Loading contacts…</div>
        : total === 0 ? <div className="cb-empty">
          <div className="cb-illustration">{optedOut ? <Ban size={27}/> : <UsersRound size={29}/>}</div>
          <h2>{search || tag || group ? 'No matching contacts' : optedOut ? 'No opted-out numbers' :
            tab === 'ready' ? 'No opted-in contacts yet' : tab === 'unknown' ? 'No contacts awaiting consent' : 'Build your address book'}</h2>
          <p>{search || tag || group ? 'Try a different search or clear your filters.' : optedOut ? 'Any number blocked from receiving messages will appear here.' :
            tab === 'ready' ? 'Record permission on a contact to include them in campaigns.' : tab === 'unknown' ? 'People without recorded permission will appear here.' :
              'Import a spreadsheet, paste a list or add one contact at a time. You can review numbers and duplicates before saving.'}</p>
          {!readOnly && tab === 'all' && !contacts.length && <div className="row">
            <button className="btn primary" onClick={() => setDialog({ kind: 'import' })}><FileSpreadsheet size={16}/>Import contacts</button>
            <button className="btn" onClick={() => setDialog({ kind: 'import', sample: true })}>Preview sample</button>
          </div>}
        </div> : optedOut ? <div className="table-wrap">
          <table><thead><tr><th>Number</th><th>Recorded</th><th>Source</th>{!readOnly && <th>Permission</th>}</tr></thead>
            <tbody>{blocks.slice(start, start + PAGE).map((b) => <tr key={b.phone}>
              <td><strong>+{b.phone}</strong><small className="muted">{byPhone.get(b.phone)?.name}</small></td><td>{date(b.at)}</td><td>{b.source}</td>
              {!readOnly && <td><button className="btn small" onClick={() => setDialog({ kind: 'reinstate', phone: b.phone })}>Record new opt-in</button></td>}
            </tr>)}</tbody></table>
        </div> : <div className="table-wrap">
          <table><thead><tr>
            {!readOnly && <th className="cb-box"><input type="checkbox" aria-label="Select this page" checked={allPage}
              ref={(input) => { if (input) input.indeterminate = !allPage && pageRows.some((c) => selected.has(c.id)); }}
              onChange={(e) => selection(pageRows.map((c) => c.id), e.target.checked)}/></th>}
            <th>Contact</th><th>Group</th><th>Tags</th><th>Permission</th>{!readOnly && <th aria-label="Actions"/>}
          </tr></thead>
            <tbody>{pageRows.map((c) => <tr key={c.id} className={selected.has(c.id) ? 'cb-selected' : undefined}>
              {!readOnly && <td className="cb-box"><input type="checkbox" checked={selected.has(c.id)} aria-label={'Select +' + c.phone} onChange={(e) => selection([c.id], e.target.checked)}/></td>}
              <td><div className="cb-person"><span aria-hidden="true">{c.name ? c.name.slice(0, 1).toUpperCase() : '#'}</span>
                <div><strong>{c.name || '+' + c.phone}</strong>{c.name && <small className="muted">+{c.phone}</small>}</div></div></td>
              <td>{c.group || '—'}</td><td><div className="cb-tags">{c.tags.length ? c.tags.map((t) => <span key={t} className="badge">{t}</span>) : '—'}</div></td>
              <td>{c.optedOut ? <span className="badge red">Opted out</span> : c.consent
                ? <span className="badge green" title={c.consentSource}><CheckCircle2 size={12}/>Opted in</span>
                : <span className="badge amber">No consent</span>}</td>
              {!readOnly && <td><div className="cb-row-actions">
                <button type="button" className="icon-btn" title="Edit contact" aria-label={'Edit +' + c.phone} onClick={() => setDialog({kind:'edit', contact:c})}><Pencil size={15}/></button>
                {!c.optedOut && <button type="button" className="icon-btn" title="Record opt-out" aria-label={'Opt out +' + c.phone} onClick={() => setDialog({ kind:'optOut', phone:c.phone })}><Ban size={15}/></button>}
                <button type="button" className="icon-btn" title="Remove contact" aria-label={'Remove +' + c.phone} onClick={() => setDialog({kind:'delete', ids:[c.id]})}><Trash2 size={15}/></button>
              </div></td>}
            </tr>)}</tbody>
          </table>
        </div>}
      <Pagination page={safePage} size={PAGE} total={total} change={setPage}/>
    </div>
    {!readOnly && dialog && (dialog.kind === 'import'
      ? <ImportContacts {...formProps} contacts={contacts} suppressed={suppressed} sample={!!dialog.sample}/>
      : <ManageContact {...formProps} dialog={dialog}/>)}
  </section>;
}

