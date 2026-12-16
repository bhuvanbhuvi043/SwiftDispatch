import {useState, type FormEvent} from 'react'
import {ArrowRight,Eye,EyeOff,LockKeyhole,UserRound,ShieldCheck,QrCode,ArrowLeft} from 'lucide-react'
import {api,messageOf} from '../utils/api'
import {isDesktop,openWhatsApp} from '../utils/desktop'
import type {User} from '../types'

export function Brand(){
  return <div className="brand"><img src="/swift.svg" width="36" height="36" alt=""/>SwiftDispatch</div>
}
export function Flight({small=false}:{small?:boolean}){
  const k=small?'mini':'large'
  return <svg className="flight" viewBox="0 0 600 380" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={'wing'+k} x1="0" x2="1" y1="0" y2="1"><stop stopColor="#FFFFFF"/><stop offset="1" stopColor="#a5f7da"/></linearGradient>
      <linearGradient id={'fold'+k} x1="0" x2=".9" y1=".1" y2="1"><stop stopColor="#149876"/><stop offset="1" stopColor="#81f6c9"/></linearGradient>
      <radialGradient id={'glow'+k}><stop stopColor="#34e6b0" stopOpacity=".3"/><stop offset="1" stopColor="#34e6b0" stopOpacity="0"/></radialGradient>
      <pattern id={'grid'+k} width="23" height="23" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1" fill="#caffed" opacity=".18"/></pattern>
    </defs>
    <ellipse cx="319" cy="199" rx="272" ry="177" fill={'url(#glow'+k+')'}/>
    <rect x="25" y="15" width="550" height="350" fill={'url(#grid'+k+')'}/>
    <g transform="rotate(-17 300 196)" stroke="#b5f7df"><ellipse cx="300" cy="196" rx="270" ry="122" opacity=".15"/><ellipse cx="300" cy="196" rx="226" ry="96" opacity=".25"/><circle cx="42" cy="160" r="5" fill="#85e7c5" stroke="none"/><circle cx="551" cy="240" r="5" fill="#85e7c5" stroke="none"/></g>
    <path d="M18 278c93 81 206 33 173-24-28-47-78 42 9 41 44-1 66-31 85-64" stroke="#88eed1" strokeWidth="2.2" strokeDasharray="5 9" strokeLinecap="round"/>
    <path d="m151 155 305-97-116 237-54-72-53 43-6-78Z" fill="#00392e" opacity=".28" transform="translate(4,16)"/>
    <path d="m151 155 305-97-116 237-54-72-53 43-6-78Z" fill={'url(#wing'+k+')'}/>
    <path d="m227 188 229-130-194 151-29 57Z" fill={'url(#fold'+k+')'}/>
    <path d="m233 266 29-57 24 14Z" fill="#138167"/>
    <path d="m262 209 194-151-116 237Z" fill={'url(#wing'+k+')'}/>
    <path d="m262 209 194-151-198 147Z" fill="#faffff"/>
    <path d="M155 103v-20m-10 10h20m287 129v-24m-12 12h24m-75 102v-14m-7 7h14" stroke="#89ebcc" strokeWidth="3" strokeLinecap="round"/>
    <g transform="translate(416 242) rotate(-8)"><path d="M10 0h60c8 0 12 5 12 12v28c0 7-5 12-12 12H26L10 65V52C4 52 0 47 0 40V12C0 5 4 0 10 0Z" fill="#37d9a5"/><path d="m18 25 10 10 19-20m-11 15 5 5 21-20" stroke="#064f40" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/></g>
    <g transform="translate(75 163) rotate(9)"><rect width="56" height="39" rx="12" fill="#e2fff2"/><path d="m42 36 4 12-16-10" fill="#e2fff2"/><path d="M17 20h.1m11 0h.1m11 0h.1" stroke="#0b795c" strokeWidth="5" strokeLinecap="round"/></g>
  </svg>
}

export interface Session {setup:boolean;user:User|null}
export function Welcome({setup,onLogin}:{setup:boolean;onLogin:(s:Session)=>void}){
  const [workspace,setWorkspace]=useState(isDesktop)
  const [visible,setVisible]=useState(false)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    const name=String(data.get('name')).trim()
    const password=String(data.get('password'))
    if(setup && password!==data.get('repeat'))return setError('The passwords do not match.')
    setBusy(true);setError('')
    try{onLogin(await api<Session>(setup?'/auth/setup':'/auth/login','POST',{name,password}))}
    catch(err){setError(messageOf(err))}
    finally{setBusy(false)}
  }
  return <div className="gate">
    <section className="gate-art"><Brand/><div className="art-wrap"><Flight/>
    {workspace?<><h2>Your campaigns,<br/><span>in one workspace.</span></h2>
    <p>Keep contacts, message drafts and delivery reports together on this computer.</p></>:<>
    <h2>WhatsApp Web,<br/><span>inside SwiftDispatch.</span></h2>
    <p>Link your phone to open your chats in the Windows app.</p></>}</div>
    <div className="gate-foot"><ShieldCheck size={17}/> {workspace?'Local workspace':'Private session'} <span>•</span> SwiftDispatch 2.1</div></section>
    <section className="gate-form">{!workspace?<div className="auth-form">
      <div className="mobile-brand"><Brand/></div>
      <div className="auth-lead"><div className="eyebrow">WhatsApp Web</div>
        <h1>Link your phone</h1><p>Open the Windows app to see your QR code. You can start chatting without a SwiftDispatch account.</p>
      </div>
      <ol className="steps link-steps">
        <li>Open <strong>WhatsApp</strong> on your phone.</li>
        <li>In the menu or Settings, tap <strong>Linked devices</strong> and then <strong>Link a device</strong>.</li>
        <li>Scan the QR code in SwiftDispatch.</li>
      </ol>
      <button className="btn primary auth-submit" onClick={openWhatsApp}><QrCode/>Open WhatsApp Web</button>
      <p className="auth-note">This Windows app uses a private session. Scan again after closing the app.</p>
      <button className="text-btn workspace-entry" onClick={()=>setWorkspace(true)}>Open campaign workspace <ArrowRight size={16}/></button>
    </div>:<form onSubmit={submit} className="auth-form">
      <div className="mobile-brand"><Brand/></div>
      <div className="auth-lead"><div className="eyebrow">{setup?'First-time setup':'Local workspace'}</div>
      <h1>{setup?'Create your workspace':'Welcome back'}</h1>
      <p>{setup?'Choose a name and password to protect saved contacts and campaigns on this computer.':'Sign in to manage your contacts and campaigns.'}</p></div>
      <label className="field">{setup?'Administrator name':'Account name'}<span className="adorned"><UserRound size={18}/><input autoComplete="username" name="name" placeholder={setup?'Your name':'Enter your name'} required maxLength={64}/></span></label>
      <label className="field">Password<span className="adorned"><LockKeyhole size={18}/><input autoComplete={setup?'new-password':'current-password'} type={visible?'text':'password'} name="password" placeholder={setup?'At least 12 characters':'Enter your password'} required minLength={12} maxLength={200}/><button type="button" className="icon-btn" aria-label={visible?'Hide password':'Show password'} onClick={()=>setVisible(v=>!v)}>{visible?<EyeOff size={17}/>:<Eye size={17}/>}</button></span></label>
      {setup&&<label className="field">Confirm password<span className="adorned"><LockKeyhole size={18}/><input type={visible?'text':'password'} autoComplete="new-password" name="repeat" placeholder="Repeat your password" required maxLength={200}/></span></label>}
      {error&&<div className="notice error" role="alert">{error}</div>}
      <button className="btn primary auth-submit" disabled={busy}>{busy?'Please wait…':setup?'Create workspace':'Sign in'} <ArrowRight size={18}/></button>
      <p className="auth-note">{setup?'Save your password somewhere safe. Your account is stored on this computer.':'Need help signing in? Contact your workspace administrator.'}</p>
      <button type="button" className="text-btn" onClick={isDesktop()?openWhatsApp:()=>setWorkspace(false)}><ArrowLeft size={15}/>Back to WhatsApp Web</button>
    </form>}</section>
  </div>
}
