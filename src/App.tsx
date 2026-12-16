import {useCallback,useEffect,useRef,useState, Suspense, lazy} from 'react'
import {ArrowRight,BarChart3,Bell,BookOpen,CalendarClock,CheckCircle2,ChevronRight,CircleAlert,QrCode,CloudOff,FileText,Inbox,LayoutDashboard,LogOut,Menu,PanelLeftClose,PanelLeftOpen,RefreshCw,Send,Settings2,UserCircle2,UsersRound,X} from 'lucide-react'
import {blankDraft,type Campaign,type Draft,type User,type PageProps} from './types'
import {api,messageOf} from './utils/api'
import {openWhatsApp} from './utils/desktop'
import {Brand,Welcome,type Session} from './components/Welcome'
import {Dashboard,Campaigns,Details,InboxView,Controls,Status,type Section,type Summary,type RunProps} from './components/Campaigns'
import {Settings,type SettingsData} from './components/Settings'
import {count,fmt,label} from './utils/metrics'

const ContactsView=lazy(()=>import('./components/ContactsView').then(m=>({default:m.ContactsView})))
const TemplatesView=lazy(()=>import('./components/TemplatesView').then(m=>({default:m.TemplatesView})))
const MessageView=lazy(()=>import('./components/MessageView').then(m=>({default:m.MessageView})))

const navigation=[
  ['Dashboard',LayoutDashboard],['Campaigns',Send],['Contacts',UsersRound],['Templates',FileText],['Inbox',Inbox],['Reports',BarChart3],['Settings',Settings2]
] as const
const spinner=<div className="empty" role="status"><RefreshCw size={22} className="spin"/>Loading workspace…</div>
export default function App(){
  const [session,setSession]=useState<Session>(),[error,setError]=useState('')
  useEffect(()=>{
    function load(){
      void api<Session>('/auth/session').then(s=>{setSession(s);setError('')}).catch(()=>{setSession(undefined);setError('Could not reach the SwiftDispatch server. Start the local app and try again.')})
    }
    load()
    const expired=()=>setSession({user:null,setup:false})
    window.addEventListener('swift:expired',expired)
    return ()=>window.removeEventListener('swift:expired',expired)
  },[])
  if(error)return <div className="empty"><CircleAlert/>{error}<button className="btn" onClick={()=>window.location.reload()}>Try again</button></div>
  if(!session)return spinner
  if(!session.user)return <Welcome setup={session.setup} onLogin={setSession}/>
  return <Workspace user={session.user} signedOut={()=>setSession({user:null,setup:false})}/>
}

function Workspace({user,signedOut}:{user:User;signedOut:()=>void}){
  const [page,setPage]=useState<Section>('Dashboard'),[openMobile,setMobile]=useState(false),[slim,setSlim]=useState(false)
  const [draft,setDraft]=useState<Draft>(blankDraft),[runs,setRuns]=useState<Campaign[]>([]),[selected,setSelected]=useState(''),[previous,setPrevious]=useState<Section>('Campaigns')
  const [summary,setSummary]=useState<Summary>(),[config,setConfig]=useState<SettingsData>()
  const [busy,setBusy]=useState(false),[stale,setStale]=useState(''),[toast,setToast]=useState<{text:string;kind:'success'|'error'}>()
  const generation=useRef(0),lastUpdate=useRef(0)
  const readOnly=user.role==='viewer'
  const notify:PageProps['notify']=useCallback((text,kind='success')=>setToast({text,kind}),[])
  useEffect(()=>{if(toast){const id=setTimeout(()=>setToast(undefined),toast.kind==='error'?9000:4500);return()=>clearTimeout(id)}},[toast])
  const refresh=useCallback(async()=>{
    const sequence=++generation.current
    try{
      const [next,status,settings]=await Promise.all([api<Campaign[]>('/campaigns'),api<Summary>('/contacts/summary'),api<SettingsData>('/settings')])
      if(sequence!==generation.current)return
      setRuns(next);setSummary(status);setConfig(settings);setStale('');lastUpdate.current=Date.now()
    }catch(e){if(sequence===generation.current)setStale('Live updates unavailable. '+messageOf(e))}
  },[])
  const active=runs.filter(c=>['running','paused','stopping'].includes(c.state))
  const rapid=active.length>0||page==='Details'||runs.some(c=>c.state==='scheduled'&&Date.parse(c.scheduledAt??'')-Date.now()<30000)
  useEffect(()=>{
    let alive=true
    let t:ReturnType<typeof setTimeout>
    async function poll(){await refresh();if(alive)t=setTimeout(poll,rapid?1800:12000)}
    void poll()
    const onFocus=()=>{if(Date.now()-lastUpdate.current>2500)void refresh()}
    window.addEventListener('focus',onFocus)
    return ()=>{alive=false;clearTimeout(t);window.removeEventListener('focus',onFocus)}
  },[rapid,page,refresh])
  useEffect(()=>{
    const k=(e:KeyboardEvent)=>{if(e.key==='Escape')setMobile(false)}
    window.addEventListener('keydown',k)
    return ()=>window.removeEventListener('keydown',k)
  },[])
  useEffect(()=>{document.title=page+' · SwiftDispatch';window.scrollTo(0,0)},[page])
  function show(next:Section){setMobile(false);setPage(next)}
  function canLeave(){return page!=='Composer'||window.confirm('Leave the composer? Changes since your last save will be lost.')}
  function nav(next:Section){if(canLeave())show(next)}
  function compose(next:Draft){setDraft(next);show('Composer')}
  function remember(c:Campaign){
    generation.current++
    setRuns(list=>[c,...list.filter(i=>i.id!==c.id)])
  }
  function open(c:Campaign){
    if(!canLeave())return
    if(page!=='Details')setPrevious(page==='Reports'?'Reports':'Campaigns')
    setSelected(c.id);show('Details')
  }
  async function edit(c:Campaign){
    try{const d=await api<Draft>('/campaigns/'+c.id);compose(d)}catch(e){notify(messageOf(e),'error')}
  }
  async function act(run:Campaign,action:string){
    if(busy||readOnly)return
    if(action==='delete'&&!window.confirm('Delete the draft “'+run.name+'”?'))return
    if(action==='stop'&&!window.confirm('Stop “'+run.name+'”? Remaining recipients will be skipped. A submission already in progress may still finish.'))return
    if(action==='resume'&&!window.confirm('Resume sending “'+run.name+'” to the remaining recipients?'))return
    setBusy(true)
    try{
      const base='/campaigns/'+run.id
      if(action==='delete'){
        await api(base,'DELETE')
        setRuns(list=>list.filter(r=>r.id!==run.id));notify('Draft deleted.')
      }else{
        const result=await api<Campaign>(base+'/'+action,'POST')
        remember(result)
        if(result.state==='draft'){notify(action==='retry'?'Retry draft created. Review it before sending.':'Campaign copied as a draft.');await edit(result)}
        else notify(result.name+' · '+label(result.state))
      }
      await refresh()
    }catch(e){notify(messageOf(e),'error');void refresh()}finally{setBusy(false)}
  }
  const props:RunProps={readOnly,notify,runs,nav,edit,act,busy,open,create:()=>compose(blankDraft())}
  const current=runs.find(r=>r.id===selected)
  const parent=page==='Composer'||page==='Details'?'Campaigns':page
  const configured=Boolean(config?.configured)
  const logout=async()=>{
    if(!canLeave())return
    try{await api('/auth/logout','POST');signedOut()}catch(e){notify(messageOf(e),'error')}
  }
  return <div className={'workspace'+(slim?' slim':'')+(openMobile?' menu-open':'')}>
    {openMobile&&<button className="drawer-bg" onClick={()=>setMobile(false)} aria-label="Dismiss menu"/>}
    <aside className="sidebar">
      <div className="sidebar-logo"><Brand/><button aria-label="Close menu" className="icon-btn mobile-trigger" onClick={()=>setMobile(false)}><X/></button></div>
      <nav aria-label="Workspace"><p className="side-caption">Workspace</p>{navigation.map(([name,Icon],i)=><div key={name}>
        {i===6&&<div className="side-divider"/>}
        <button className="side-link" title={name} aria-label={name} aria-current={parent===name?'page':undefined} onClick={()=>nav(name)}>
          <Icon size={19}/><span>{name}</span>{name==='Campaigns'&&active.length>0&&<b>{active.length}</b>}
        </button></div>)}</nav>
      <div className="side-bottom">
        <button className="side-cloud" onClick={openWhatsApp} title="Open WhatsApp Web"><QrCode/><span><strong>WhatsApp Web</strong><small>Link with a QR code</small></span><ChevronRight size={16}/></button>
        <div className="profile"><span className="avatar">{user.name.slice(0,1).toUpperCase()}</span><span className="identity"><strong>{user.name}</strong><small>{label(user.role)}</small></span><button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={logout}><LogOut/></button></div>
      </div>
    </aside>
    <div className="work-main">
      <div className="sticky-shell">
        <header className="topbar"><div className="row"><button className="icon-btn desktop-trigger" onClick={()=>setSlim(!slim)} aria-label={slim?'Expand navigation':'Collapse navigation'}>{slim?<PanelLeftOpen/>:<PanelLeftClose/>}</button>
        <button className="icon-btn mobile-trigger" aria-label="Open menu" onClick={()=>setMobile(true)}><Menu/></button>
        <span className="crumb">Workspace <ChevronRight size={14}/></span><strong>{page==='Details'?'Campaign report':page==='Composer'?'Campaign editor':page}</strong></div>
        <div className="row"><button className="top-status" onClick={openWhatsApp}><QrCode size={17}/>Open WhatsApp</button>
        <button className="icon-btn" title="Refresh workspace" aria-label="Refresh workspace" onClick={async()=>{await refresh()}}><RefreshCw/></button></div></header>
        {stale&&<div className="stale" role="alert"><CircleAlert size={16}/>{stale} <button className="text-btn" onClick={refresh}>Retry</button></div>}
        {active.length>0&&<div className="active-runs">{active.map(r=><div key={r.id} className="between active-banner"><div className="row"><Status value={r.state}/><button className="run-title" onClick={()=>open(r)}>{r.name}</button><span>{fmt(count(r,'pending'))} pending</span></div><Controls run={r} {...props}/></div>)}</div>}
      </div>
      <main className="content"><Suspense fallback={spinner}>
        {!config?(stale?<div className="empty"><CloudOff/>Waiting for the workspace server…</div>:spinner):<>
        {page==='Dashboard'&&<Dashboard {...props} summary={summary}/>}
        {page==='Campaigns'&&<Campaigns {...props}/>}
        {page==='Contacts'&&<ContactsView readOnly={readOnly} notify={notify} onCompose={ids=>compose({...blankDraft(),contactIds:ids})}/>}
        {page==='Templates'&&<TemplatesView notify={notify} readOnly={readOnly} configured={configured} onUse={compose}/>}
        {page==='Inbox'&&<InboxView configured={configured}/>}
        {page==='Reports'&&<Campaigns {...props} reports summary={summary}/>}
        {page==='Settings'&&<Settings config={config} user={user} readOnly={readOnly} notify={notify} update={setConfig}/>}
        {page==='Details'&&(current?<Details key={current.id} run={current} {...props} back={()=>nav(previous)}/>:<div className="empty">Campaign unavailable.<button className="btn" onClick={()=>nav('Campaigns')}>View campaigns</button></div>)}
        {page==='Composer'&&!readOnly&&<MessageView draft={draft} configured={configured} readOnly={readOnly} notify={notify}
          automationSettings={back=><Settings campaignSetup onReturn={back} config={config} user={user} readOnly={readOnly} notify={notify} update={value=>{generation.current++;setConfig(value)}}/>}
          onClose={()=>show('Campaigns')}
          onSaved={c=>{remember(c);show('Campaigns');notify('Draft saved. Choose Continue draft to review delivery. Nothing was sent.')}}
          onStarted={c=>{remember(c);setSelected(c.id);setPrevious('Campaigns');show('Details');notify(c.state==='scheduled'?'Campaign scheduled. Keep the server running.':'Campaign started.')}}/>}
        </>}
      </Suspense></main>
    </div>
    {toast&&<div className={'toast '+toast.kind} role={toast.kind==='error'?'alert':'status'}>{toast.kind==='error'?<CircleAlert size={18}/>:<CheckCircle2 size={18}/>}<span>{toast.text}</span><button className="icon-btn" aria-label="Dismiss notification" onClick={()=>setToast(undefined)}><X/></button></div>}
  </div>
}
