import {useEffect,useState,type FormEvent} from 'react'
import {Cable,ArrowUpRight,ArrowLeft,KeyRound,ShieldCheck,UserPlus,Trash2,Save,RefreshCw,Lock,UsersRound,MessageCircle,QrCode} from 'lucide-react'
import {type Connection,type PageProps,type User,type CloudTemplate} from '../types'
import {api,messageOf} from '../utils/api'
import {openWhatsApp} from '../utils/desktop'
import {when,label} from '../utils/metrics'
export type SettingsData=Connection&{testPhone:string;phoneId?:string;wabaId?:string;hasToken?:boolean;hasAppSecret?:boolean;hasVerifyToken?:boolean}
interface Props extends PageProps {
  user:User
  config:SettingsData
  update:(s:SettingsData)=>void
  campaignSetup?:boolean
  onReturn?:()=>void
}
type EventRow={actor:string;action:string;at:string;id:number}

export function Settings({user,notify,config,update,campaignSetup=false,onReturn}:Props){
  const admin=user.role==='admin'
  const [selectedTab,setTab]=useState('WhatsApp'),[users,setUsers]=useState<User[]>([]),[events,setEvents]=useState<EventRow[]>([])
  const tab=campaignSetup?'Advanced':selectedTab
  const [edited,setEdited]=useState(false),[noTemplates,setNoTemplates]=useState(false)
  const [checking,setChecking]=useState(false),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [reload,setReload]=useState(0)
  useEffect(()=>{
    let current=true
    if(admin&&(tab==='Team'||tab==='Activity')){
      const load=tab==='Team'?api<User[]>('/users').then(data=>{if(current)setUsers(data)}):api<EventRow[]>('/activity').then(data=>{if(current)setEvents(data)})
      void load.catch(e=>{if(current)setError(messageOf(e))})
    }
    return ()=>{current=false}
  },[tab,admin,reload])
  async function execute(work:()=>Promise<void>){
    setError('');setBusy(true)
    try{await work()}catch(e){setError(messageOf(e))}finally{setBusy(false)}
  }
  function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const form=e.currentTarget
    const values=Object.fromEntries(new FormData(form))
    void execute(async()=>{
      if(tab==='Advanced'){
        update(await api<SettingsData>('/settings','POST',values))
        setEdited(false);setNoTemplates(false)
        setStatus('Settings saved. Choose Check template access to load approved messages from Meta.')
        notify('WhatsApp settings saved. Check template access next.')
        for(const input of form.querySelectorAll<HTMLInputElement>('input[type=password]')) input.value=''
      }else if(tab==='Account'){
        if(values.password!==values.repeat)throw new Error('The new passwords do not match.')
        await api('/auth/password','POST',values);form.reset();notify('Password changed. Other sessions have been signed out.')
      }else if(tab==='Team'){
        await api('/users','POST',values);form.reset();setReload(n=>n+1);notify('Workspace account added.')
      }
    })
  }
  async function check(){
    setChecking(true);setError('');setStatus('');setNoTemplates(false)
    try{
      const templates=await api<CloudTemplate[]>('/cloud/templates')
      setNoTemplates(templates.length===0)
      setStatus(templates.length===0
        ? 'Connected, but no supported approved templates are available. Create a message template in WhatsApp Manager, wait for approval and check again.'
        : templates.length+' approved '+(templates.length===1?'template is':'templates are')+' available. '+(campaignSetup?'Return to the campaign to choose one. ':'')+'Confirm delivery separately with a test message.')
    }catch(e){setError(messageOf(e))}finally{setChecking(false)}
  }
  const tabs=admin?['WhatsApp','Account','Team','Activity','Advanced']:['WhatsApp','Account','Advanced']
  return <div className={campaignSetup?'stack cloud-embedded':'page'}>
    {!campaignSetup&&<>
      <header className="page-head"><div><h1>Settings</h1><p>Manage your WhatsApp connection and workspace access.</p></div></header>
      <nav aria-label="Settings sections" className="settings-tabs">{tabs.map(t=><button key={t} onClick={()=>{setTab(t);setError('');setEdited(false);setStatus('')}} aria-current={tab===t?'page':undefined}>{t}</button>)}</nav>
    </>}
    {error&&<p className="notice error" role="alert">{error}</p>}
    {tab==='WhatsApp'&&<div className="settings-grid">
      <section className="card pad stack">
        <div className="row"><span className="tile mint"><MessageCircle size={19}/></span><h2>WhatsApp Web</h2></div>
        <p>Open your chats or link your phone by scanning the QR code. No developer account or API keys are needed.</p>
        <div><button type="button" className="btn primary" onClick={()=>openWhatsApp()}><MessageCircle size={17}/>Open WhatsApp Web</button></div>
        <div className="notice">
          <strong className="row"><ShieldCheck size={16}/> On a shared computer</strong>
          <p>Sign out of WhatsApp Web when you finish. Signing out of SwiftDispatch leaves your linked WhatsApp session open.</p>
        </div>
      </section>
      <aside className="card pad stack">
        <h2 className="row"><QrCode size={19}/> Link your phone</h2>
        <ol className="steps">
          <li><strong>Open WhatsApp Web</strong><p>If you already see your chats, your phone is linked.</p></li>
          <li><strong>On your phone</strong><p>In WhatsApp, open the menu or Settings, then choose Linked devices → Link a device.</p></li>
          <li><strong>Scan the QR code</strong><p>Point your phone at the code on this computer. Your chats will open in WhatsApp Web.</p></li>
        </ol>
      </aside>
    </div>}
    {tab==='Advanced'&&<div className="settings-grid cloud-setup">
      <form className="card pad stack" onSubmit={submit} onChange={()=>{setEdited(true);setStatus('')}} key={String(config.configured)+config.phoneId}>
        <div className="between"><h2 className="row"><Cable size={19}/> WhatsApp Cloud API</h2><span className={'badge '+(config.configured?'green':'')}>{config.configured?'Configured':campaignSetup?'Setup needed':'Optional'}</span></div>
        <p className="muted">{admin?'Automated sends use an approved message template from your business account. QR linking is for manual chats.':'Ask your workspace administrator to manage this connection. '+config.phoneLabel+'.'}</p>
        {admin&&<>
          <div className="two-col">
            <label className="field">Phone number ID<input name="phoneId" required inputMode="numeric" defaultValue={config.phoneId} placeholder="Meta’s ID for the sender"/></label>
            <label className="field">Business account ID (WABA)<input name="wabaId" required inputMode="numeric" defaultValue={config.wabaId} placeholder="WhatsApp business ID"/></label>
          </div>
          {([['token','Access token',config.hasToken],['appSecret','App secret',config.hasAppSecret],['verifyToken','Webhook verification token',config.hasVerifyToken]] as const).map(([id,name,saved])=><label key={id} className="field">{name}<input type="password" autoComplete="off" required={!saved} name={id} placeholder={saved?'Saved · leave blank to keep':id==='verifyToken'?'Choose a private verification token':'Paste from Meta'}/></label>)}
          <div className="two-col"><label className="field">Authorized test number<input type="tel" name="testPhone" defaultValue={config.testPhone?'+'+config.testPhone:''} placeholder="Optional, with country code"/></label><label className="field">Graph API version<input name="version" required defaultValue={config.version}/></label></div>
          <small>For an optional test, use a phone you control and add it as a contact with recorded permission.</small>
        </>}
        {(admin||config.configured)&&<div className="row">{admin&&<button className="btn primary" disabled={busy||checking}><Save/>{busy?'Saving…':'Save settings'}</button>}
        {config.configured&&<button type="button" className="btn" onClick={check} disabled={busy||checking||edited}><RefreshCw/>{checking?'Checking…':'Check template access'}</button>}</div>}
        {edited&&config.configured&&<small>Save your changes before checking template access.</small>}
        {status&&<p role="status" className={noTemplates?'notice':'notice success'}>{status}</p>}
        {campaignSetup&&onReturn&&<div><button type="button" className="btn ghost" disabled={busy||checking} onClick={()=>{if(!edited||window.confirm('Return to your campaign and discard unsaved connection changes?'))onReturn()}}><ArrowLeft/>Return to campaign</button></div>}
        {!campaignSetup&&admin&&config.configured&&<div><button type="button" className="btn danger small" disabled={busy||checking} onClick={()=>{if(window.confirm('Remove the saved WhatsApp credentials? Sending and webhook processing will be unavailable.'))void execute(async()=>{update(await api<SettingsData>('/settings','POST',{disconnect:true}));setEdited(false);setStatus('');notify('WhatsApp settings cleared.')})}}>Remove connection</button></div>}
      </form>
      <aside className="stack align-start"><section className="card pad stack">
        <h2>Where to find these details</h2>
        <div className="row">
          <a className="text-btn" href="https://developers.facebook.com/apps/" target="_blank" rel="noopener noreferrer">Open Meta apps <ArrowUpRight size={15}/></a>
          <a className="text-btn" href="https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/" target="_blank" rel="noopener noreferrer">Setup guide <ArrowUpRight size={15}/></a>
        </div>
        <ol className="steps">
          <li><strong>Find your two IDs</strong><p>Select your Meta app and open WhatsApp API Setup. Copy the phone number ID and the WhatsApp Business Account ID. Both are numeric identifiers. Your regular phone number belongs only in the test field.</p></li>
          <li><strong>Get the access token and app secret</strong><p>Generate a token in API Setup for testing. For ongoing use, ask your Meta administrator for a token that can read templates and send messages. Find the app secret under App settings → Basic. Keep both private.</p></li>
          <li><strong>Choose a verification token</strong><p>Create a private string and enter the same value here and in Meta’s webhook settings. Ask your administrator to forward only this path over public HTTPS and subscribe to messages.</p><code>/webhooks/whatsapp</code></li>
          <li><strong>Verify delivery</strong><p>Save settings, check template access and send one authorized test. Look for a delivery receipt in Reports.</p></li>
        </ol>
      </section>
      {!campaignSetup&&<div className="notice"><strong>Local workspace</strong><p>Keep SwiftDispatch running for schedules and incoming receipts. Protect the .private folder, which contains contacts, history and credentials.</p></div>}</aside>
    </div>}
    {tab==='Account'&&<form className="card pad stack narrow" onSubmit={submit}>
      <h2 className="row"><KeyRound size={19}/> Change password</h2><p className="muted">{user.name} · {label(user.role)}</p>
      <label className="field">Current password<input name="current" required type="password" autoComplete="current-password"/></label>
      <label className="field">New password<input name="password" required type="password" autoComplete="new-password" minLength={12} maxLength={200} placeholder="At least 12 characters"/></label>
      <label className="field">Repeat new password<input name="repeat" required type="password" autoComplete="new-password"/></label>
      <div><button className="btn primary" disabled={busy}><Lock/>Update password</button></div>
    </form>}
    {tab==='Team'&&admin&&<div className="settings-grid"><section className="card pad stack align-start"><h2 className="row"><UsersRound size={19}/> Workspace accounts</h2>
      {users.map(u=><div key={u.id} className="between team-line"><span className="row"><strong>{u.name}</strong><span className="badge">{label(u.role)}</span></span>{user.id===u.id?<small>You</small>:<button className="icon-btn" aria-label={'Remove '+u.name} disabled={busy} onClick={()=>{if(window.confirm('Remove '+u.name+' and sign them out?'))void execute(async()=>{await api('/users/'+u.id,'DELETE');setReload(n=>n+1);notify('Account removed.')})}}><Trash2/></button>}</div>)}
      <p className="muted">All accounts share this address book and campaign history. Viewers can read and export records. Operators can also edit contacts and send campaigns. Administrators manage connections and users.</p>
    </section><form className="card pad stack" onSubmit={submit}><h2>Add an account</h2>
      <label className="field">Name<input name="name" autoComplete="off" maxLength={64} required/></label>
      <label className="field">Role<select name="role"><option value="viewer">Viewer</option><option value="operator">Operator</option><option value="admin">Administrator</option></select></label>
      <label className="field">Password<input name="password" autoComplete="new-password" type="password" placeholder="At least 12 characters" required minLength={12} maxLength={200}/></label>
      <button className="btn primary" disabled={busy}><UserPlus/>Add account</button>
    </form></div>}
    {tab==='Activity'&&admin&&<section className="card"><div className="pad between"><h2>Recent workspace activity</h2><button className="btn small" onClick={()=>setReload(n=>n+1)}><RefreshCw/>Refresh</button></div><div className="table-wrap"><table><thead><tr><th>When</th><th>Account</th><th>Activity</th></tr></thead><tbody>{events.map(e=><tr key={e.id}><td>{when(e.at)}</td><td>{e.actor}</td><td>{e.action}</td></tr>)}</tbody></table></div></section>}
  </div>
}
