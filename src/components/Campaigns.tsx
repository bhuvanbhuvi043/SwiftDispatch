import {useEffect,useMemo,useState} from 'react'
import {ArrowLeft,ArrowRight,BarChart3,CalendarClock,Check,CheckCheck,ChevronLeft,ChevronRight,CircleAlert,Copy,Download,FileSpreadsheet,Inbox,MailOpen,MessageCircle,Pause,PenLine,Play,Plus,RefreshCw,RotateCcw,Search,Send,Square,Trash2,UsersRound,Wifi,ArrowUpRight} from 'lucide-react'
import type {Campaign,PageProps,Result,Reply} from '../types'
import {api,messageOf} from '../utils/api'
import {openWhatsApp} from '../utils/desktop'
import {fmt,when,states,outcomes,count,label,metrics,reportRows,reportCsv} from '../utils/metrics'
import {downloadTextFile,downloadWorkbook} from '../utils/excelBridge'
import {Flight} from './Welcome'

export type Section='Dashboard'|'Contacts'|'Campaigns'|'Templates'|'Inbox'|'Reports'|'Settings'|'Composer'|'Details'
export interface Summary {total:number;eligible:number;optedOut:number}
export interface RunProps extends PageProps {
  runs:Campaign[]
  nav:(page:Section)=>void
  edit:(run:Campaign)=>void
  open:(run:Campaign)=>void
  create:()=>void
  act:(run:Campaign,action:string)=>void
  busy:boolean
}
export function Status({value}:{value:string}){
  const tone=['running','completed','delivered','read'].includes(value)?'green':['paused','uncertain','stopping'].includes(value)?'amber':['failed','opted_out'].includes(value)?'red':['scheduled','submitted','sending','sent'].includes(value)?'blue':''
  return <span className={'badge '+tone}><span className="point"/>{label(value)}</span>
}
export function Controls({run,act,busy,readOnly}:{run:Campaign}&Pick<RunProps,'act'|'busy'|'readOnly'>){
  if(readOnly)return null
  return <div className="row">
    {run.state==='running'&&<button className="btn small" disabled={busy} onClick={()=>act(run,'pause')}><Pause/>Pause</button>}
    {run.state==='paused'&&<button className="btn primary small" disabled={busy} onClick={()=>act(run,'resume')}><Play/>Resume</button>}
    {['running','scheduled','paused'].includes(run.state)&&<button className="btn small danger" disabled={busy} onClick={()=>act(run,'stop')}><Square/>{run.state==='scheduled'?'Cancel schedule':'Stop'}</button>}
  </div>
}
function MetricCards({runs,summary}:{runs:Campaign[];summary?:Summary}){
  const m=metrics(runs)
  const cards=[
    {label:'Contacts',value:summary?fmt(summary.total):'—',note:summary?fmt(summary.eligible)+' with consent':'Updating',icon:UsersRound,tone:'mint'},
    {label:'Submitted',value:fmt(m.accepted),note:'Accepted by WhatsApp',icon:Send,tone:'blue'},
    {label:'Delivered',value:fmt(m.delivered),note:m.rate===null?'Awaiting receipts':m.rate+'% of attempts',icon:CheckCheck,tone:'jade'},
    {label:'Read',value:fmt(m.read),note:'Confirmed reads',icon:MailOpen,tone:'violet'}
  ]
  return <div className="metrics">{cards.map(({label,value,note,icon:Icon,tone})=><article key={label} className="card metric">
    <div className="between"><span>{label}</span><span className={'tile '+tone}><Icon size={18}/></span></div>
    <b>{value}</b><small>{note}</small>
  </article>)}</div>
}
function Chart({runs}:{runs:Campaign[]}){
  const m=metrics(runs)
  const items:[string,number,string][]=[['Delivered',m.delivered,'#078766'],['Awaiting delivery',m.waiting,'#65b7ed'],['Failed',m.failed,'#e47d66'],['Uncertain',m.uncertain,'#e3b045']]
  let start=0
  const ranges=items.map(([,n,color])=>{const f=start;start+=100*n/(m.attempted||1);return color+' '+f+'% '+start+'%'}).join(',')
  return <section className="card pad chart"><h2>Delivery breakdown</h2><div className="chart-inner">
    <div className="donut" style={{background:m.attempted?'conic-gradient('+ranges+')':'#ecf1f1'}}><div><b>{m.rate===null?'—':m.rate+'%'}</b><small>Delivered</small></div></div>
    <div className="legend">{items.map(([name,n,color])=><div key={name}><i style={{background:color}}/>{name}<b>{fmt(n)}</b></div>)}</div>
  </div></section>
}
function List({rows,p,compact=false}:{rows:Campaign[];p:RunProps;compact?:boolean}){
  return <div className="run-list">{rows.map(run=>{
    const done=run.total-count(run,'pending')-count(run,'sending')
    return <div className="run-row" key={run.id}>
      <button className="run-link" onClick={()=>run.state==='draft'&&!p.readOnly?p.edit(run):p.open(run)}>
        <span className="tile mist">{run.state==='draft'?<PenLine size={17}/>:run.state==='scheduled'?<CalendarClock size={17}/>:<Send size={17}/>}</span>
        <span className="run-info"><strong>{run.test?'Test · ':''}{run.name}</strong><small>{when(run.state==='scheduled'?run.scheduledAt:run.updatedAt)} · {fmt(run.total)} {run.total===1?'recipient':'recipients'}</small></span>
      </button>
      {!compact&&run.state!=='draft'&&<span className="progress-text">{fmt(done)} processed · {fmt(count(run,'failed'))} failed</span>}
      <Status value={run.state}/>
      {!compact&&<div className="row list-buttons">
        {run.state==='draft'&&!p.readOnly&&<button type="button" className="btn small" disabled={p.busy} onClick={()=>p.edit(run)}>Continue draft <ArrowRight/></button>}
        <Controls {...p} run={run}/>
        {!p.readOnly&&<button type="button" className="icon-btn" title="Duplicate as draft" aria-label={'Duplicate '+run.name} disabled={p.busy} onClick={()=>p.act(run,'duplicate')}><Copy/></button>}
        {run.state==='draft'&&!p.readOnly&&<button type="button" className="icon-btn" title="Delete draft" aria-label={'Delete '+run.name} disabled={p.busy} onClick={()=>p.act(run,'delete')}><Trash2/></button>}
      </div>}
      <button className="icon-btn" onClick={()=>run.state==='draft'&&!p.readOnly?p.edit(run):p.open(run)} aria-label={'Open '+run.name}><ChevronRight/></button>
    </div>
  })}</div>
}
function NewButton({p}:{p:RunProps}){
  return p.readOnly?null:<button className="btn primary" onClick={p.create}><Plus/>New campaign</button>
}
export function Dashboard(p:RunProps&{summary?:Summary}){
  const first=!p.runs.length
  const [days,setDays]=useState(0)
  const filtered=p.runs.filter(r=>!days||Date.parse(r.updatedAt)>=Date.now()-86400000*days)
  return <div className="page">
    <header className="page-head"><div><h1>Dashboard</h1><p>Campaign activity and confirmed WhatsApp receipts.</p></div><div className="row">
      <select className="compact-select" aria-label="Campaign activity period" value={days} onChange={e=>setDays(Number(e.target.value))}><option value="0">All time</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select><NewButton p={p}/></div></header>
    {first&&!p.readOnly&&<section className="intro card"><div>
      <div className="eyebrow">Getting started</div><h2>{p.summary?.eligible?'Create your first campaign':'Start with your contacts'}</h2>
      <p>{p.summary?.eligible?'Choose your contacts and preview each personalized message before sending.':'Import a spreadsheet, confirm the phone column and record who has agreed to receive messages.'}</p>
      <div className="row"><button className="btn" onClick={()=>p.summary?.eligible?p.create():p.nav('Contacts')}>{p.summary?.eligible?<PenLine/>:<UsersRound/>}{p.summary?.eligible?'Create a draft':'Add contacts'}</button>
      <button className="btn ghost light" onClick={openWhatsApp}>Open WhatsApp Web <ArrowRight/></button></div>
    </div><Flight small/></section>}
    <MetricCards runs={filtered} summary={p.summary}/>
    <div className="dash-layout">
      <section className="card"><div className="pad between"><h2>Recent campaigns</h2><button className="text-btn" onClick={()=>p.nav('Campaigns')}>View all <ArrowRight size={15}/></button></div>
      {filtered.length?<List p={p} rows={filtered.slice().sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,5)} compact/>:
      <div className="empty"><span className="tile mint"><Send/></span><h3>{first?'No campaigns yet':'No campaigns in this period'}</h3><p>{first?'Saved drafts and live campaigns will appear here.':'Try a wider date range.'}</p></div>}</section>
      <Chart runs={filtered}/>
    </div>
    <p className="footnote">Message totals exclude tests and drafts. Date filters use the last campaign update. Contact totals cover the whole address book.</p>
  </div>
}
export function Campaigns(p:RunProps&{reports?:boolean;summary?:Summary}){
  const [query,setQuery]=useState(''),[state,setState]=useState('all'),[page,setPage]=useState(1)
  const all=p.reports?p.runs.filter(r=>r.state!=='draft'):p.runs
  const matching=all.filter(r=>(state==='all'||r.state===state)&&r.name.toLowerCase().includes(query.trim().toLowerCase()))
  const pages=Math.max(1,Math.ceil(matching.length/20)),current=Math.min(pages,page)
  return <div className="page"><header className="page-head"><div><h1>{p.reports?'Reports':'Campaigns'}</h1><p>{p.reports?'Select a campaign to inspect individual receipts or download a report.':'Manage your drafts, scheduled sends and campaign history.'}</p></div>{!p.reports&&<NewButton p={p}/>}</header>
    {p.reports&&<><MetricCards runs={all} summary={p.summary}/><div className="footnote">All-time message totals exclude tests. A read receipt also counts as delivered.</div></>}
    <section className="card"><div className="pad between"><h2>{fmt(matching.length)} {matching.length===1?'campaign':'campaigns'}</h2>
    <div className="row"><label className="adorned search"><Search size={17}/><input type="search" placeholder="Search campaigns" aria-label="Search campaigns" value={query} onChange={e=>{setPage(1);setQuery(e.target.value)}}/></label>
    <select aria-label="Campaign status" className="compact-select" value={state} onChange={e=>{setPage(1);setState(e.target.value)}}><option value="all">All statuses</option>{states.filter(s=>!p.reports||s!=='draft').map(s=><option key={s} value={s}>{label(s)}</option>)}</select></div></div>
    {matching.length?<List rows={matching.slice((current-1)*20,current*20)} p={p}/>:<div className="empty"><span className="tile mint">{p.reports?<BarChart3/>:<Send/>}</span><h3>{all.length?'No matching campaigns':p.reports?'No delivery reports yet':'Start your first campaign'}</h3><p>{all.length?'Try another name or status.':p.reports?'Reports appear when a campaign is launched.':'Build a draft and preview it before sending.'}</p>{!p.reports&&!all.length&&<NewButton p={p}/>}</div>}
    {pages>1&&<Pager page={current} pages={pages} set={setPage}/>}</section>
  </div>
}
function Pager({page,pages,set}:{page:number;pages:number;set:(n:number)=>void}){
  return <div className="row pager"><button className="icon-btn" aria-label="Previous page" disabled={page<=1} onClick={()=>set(page-1)}><ChevronLeft/></button>Page {page} of {pages}<button className="icon-btn" aria-label="Next page" disabled={page>=pages} onClick={()=>set(page+1)}><ChevronRight/></button></div>
}
type Results={total:number;rows:Result[]}
export function Details(p:RunProps&{run:Campaign;back:()=>void}){
  const {run}=p
  const [data,setData]=useState<Results>(),[err,setErr]=useState(''),[page,setPage]=useState(1),[query,setQuery]=useState(''),[status,setStatus]=useState('all'),[exporting,setExporting]=useState(false),[expanded,setExpanded]=useState('')
  const path='/campaigns/'+run.id+'/results'
  const params='status='+status+'&q='+encodeURIComponent(query.trim())
  const size=50
  const pages=Math.max(1,Math.ceil((data?.total||0)/size))
  useEffect(()=>{
    let active=true
    const timer=setTimeout(()=>{
      void api<Results>(path+'?'+params+'&size='+size+'&page='+page).then(d=>{
        if(active){setErr('');setData(d);if(page>1&&(page-1)*size>=d.total)setPage(Math.max(1,Math.ceil(d.total/size)))}
      }).catch(e=>{if(active)setErr(messageOf(e))})
    },150)
    return ()=>{active=false;clearTimeout(timer)}
  },[path,page,params,run.updatedAt])
  async function download(kind:'xlsx'|'csv'){
    setExporting(true)
    try{
      const all=await api<Results>(path+'?size=20000')
      if(all.rows.length!==all.total)throw new Error('The report is incomplete. Refresh and try again.')
      const rows=reportRows(run,all.rows)
      const filename='SwiftDispatch-'+run.name.replace(/[^a-zA-Z0-9_-]+/g,'-').slice(0,48)+'-'+run.id.slice(0,8)
      if(kind==='xlsx')await downloadWorkbook(filename+'.xlsx',rows)
      else downloadTextFile(filename+'.csv',reportCsv(rows))
    }catch(e){p.notify(messageOf(e),'error')}finally{setExporting(false)}
  }
  return <div className="page">
    <div><button className="text-btn" onClick={p.back}><ArrowLeft size={16}/> Back to list</button></div>
    <header className="page-head"><div><div className="row"><h1>{run.name}</h1><Status value={run.state}/>{run.test&&<span className="badge amber">Test send</span>}</div><p>{run.state==='scheduled'?'Scheduled for '+when(run.scheduledAt):'Last update '+when(run.updatedAt)} · {fmt(run.total)} recipients</p></div>
    <div className="row"><Controls {...p} run={run}/>{!p.readOnly&&<button className="btn" disabled={p.busy} onClick={()=>p.act(run,'duplicate')}><Copy/>Duplicate</button>}
    {!p.readOnly&&count(run,'failed')>0&&['completed','stopped'].includes(run.state)&&<button className="btn" disabled={p.busy} onClick={()=>p.act(run,'retry')}><RotateCcw/>Draft retry for {count(run,'failed')} failed</button>}</div></header>
    {run.reason&&<div className="notice">{run.reason}</div>}
    {run.state==='draft'?<div className="card empty">This draft has no messages in the delivery queue.</div>:<>
    <div className="card pad stack"><div className="between"><h2>Recipient status</h2><span className="muted">Each recipient appears once</span></div>
    <div className="row">{outcomes.map(s=><button className={'btn small'+(status===s?' primary':'')} key={s} onClick={()=>{setStatus(status===s?'all':s);setPage(1)}}>{label(s)} · {fmt(count(run,s))}</button>)}</div>
    {!!count(run,'uncertain')&&<p className="notice error">Some submissions could not be confirmed. Check Meta’s records before resending. Retry drafts exclude these recipients.</p>}</div>
    <section className="card"><div className="pad between"><label className="adorned search"><Search size={16}/><input type="search" aria-label="Search results" placeholder="Search phone, name or note" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></label>
    <div className="row"><button className="btn small" disabled={exporting} onClick={()=>download('csv')}><Download/>All CSV</button><button className="btn small" disabled={exporting} onClick={()=>download('xlsx')}><FileSpreadsheet/>All Excel</button></div></div>
    {err?<div className="notice error">{err}</div>:!data?<div className="empty">Loading recipients…</div>:!data.total?<div className="empty">No recipients match this filter.</div>:
    <div className="table-wrap"><table><thead><tr><th>Recipient</th><th>Status</th><th>Last update</th><th>Details</th></tr></thead><tbody>{data.rows.map(row=><tr key={row.id}>
      <td><strong>{row.name||'Unnamed'}</strong><small>+{row.phone}</small></td><td><Status value={row.status}/></td><td>{when(row.updatedAt)}</td><td className="report-note">{row.note}<button className="text-btn" onClick={()=>setExpanded(expanded===row.id?'':row.id)}>{expanded===row.id?'Hide':'View'} message</button>
      {expanded===row.id&&<div className="preview-copy">{row.message}<small>{row.providerId}</small>
        {Object.entries(row.events??{}).sort(([,a],[,b])=>a.localeCompare(b)).map(([s,at])=><small key={s}>{label(s)} · {when(at)}</small>)}
      </div>}</td></tr>)}</tbody></table></div>}
    {pages>1&&<Pager page={page} pages={pages} set={setPage}/>}</section></>}
  </div>
}
export function InboxView({configured}:{configured:boolean}){
  const [replies,setReplies]=useState<Reply[]>([]),[error,setError]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(1)
  useEffect(()=>{
    let active=true
    async function refresh(){
      try{const d=await api<Reply[]>('/inbox');if(active){setReplies(d);setError('')}}catch(e){if(active)setError(messageOf(e))}
    }
    void refresh()
    const id=setInterval(refresh,10000)
    return ()=>{clearInterval(id);active=false}
  },[])
  const filtered=useMemo(()=>replies.filter(r=>(r.name+' '+r.phone+' '+r.text).toLowerCase().includes(query.trim().toLowerCase())),[replies,query])
  const pages=Math.max(1,Math.ceil(filtered.length/50))
  return <div className="page"><header className="page-head"><div><h1>Inbox</h1><p>{configured?'Campaign replies and opt-outs from the Cloud API.':'Read your personal chats in WhatsApp Web.'}</p></div><label className="adorned search"><Search size={17}/><input type="search" placeholder="Search replies" aria-label="Search replies" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}}/></label></header>
  {error&&<div className="notice error">{error}</div>}
  <div className="card">{!filtered.length?<div className="empty"><span className="tile mint"><Inbox/></span><h3>{query?'No matching replies':'No replies yet'}</h3><p>{query?'Try another search.':configured?'Replies appear here when Meta forwards them to your verified webhook.':'This inbox is for automated campaigns. Your WhatsApp Web chats stay in the WhatsApp tab.'}</p>{!configured&&!query&&<button className="btn" onClick={openWhatsApp}>Open WhatsApp Web <ArrowUpRight/></button>}</div>:filtered.slice((page-1)*50,page*50).map(r=><article key={r.id} className="inbox-row"><div className="tile mint"><MessageCircle size={18}/></div><div><div className="row"><strong>{r.name||'+'+r.phone}</strong>{r.name&&<small>+{r.phone}</small>}<small>{when(r.at)}</small></div><p>{r.text}</p></div></article>)}{pages>1&&<Pager page={page} pages={pages} set={setPage}/>}</div>
  </div>
}
