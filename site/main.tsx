import React, {useState, useRef, useEffect, lazy, Suspense, useMemo} from 'react'
import {createRoot} from 'react-dom/client'
import {ArrowUpRight,ArrowRight,Check,ChevronDown,ChevronLeft,ChevronRight,CircleHelp,Copy,Download,FileText,Globe,LockKeyhole,MessageCircle,MonitorDown,NotebookPen,Plus,Search,Trash2,Upload,UsersRound,X} from 'lucide-react'
import {Flight} from '../src/components/Welcome'
import './site.css'

const ImportContacts=lazy(()=>import('./ImportContacts').then(m=>({default:m.ImportContacts})))
const repo='https://github.com/bhuvanbhuvi043/SwiftDispatch'
const download=repo+'/releases/download/v2.1.1/SwiftDispatch-2.1.1-Windows.zip'
const samples=[
  {name:'Asha Patel',phone:'',fields:{}},
  {name:'Ben Carter',phone:'',fields:{}},
  {name:'Maya Chen',phone:'',fields:{}}
]
const templates=[
  ['Meeting reminder','Hi {{name}}! 👋\n\nJust a reminder about our meeting tomorrow at 10 AM. Does that time still work for you?'],
  ['Thank you','Hi {{name}},\n\nThank you for taking the time to meet today. It was great to hear your ideas!'],
  ['Appointment confirmation','Hello {{name}}, your appointment is confirmed. Please reply if you need to change the time.'],
  ['Invitation','Hi {{name}}! We would love to see you at our next event. Can you join us?'],
  ['Blank message','']
]
type Person={name:string; phone:string; fields:Record<string,string>}
const fullName=(p:Person)=>p.name || '+'+p.phone
const initials=(p:Person)=>p.name ? p.name.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase() : '#'
const avatar=(p:Person,n:number)=><span aria-hidden className={'avatar tone'+(n%4)}>{initials(p)}</span>
function formatMessage(body:string,person:Person) {
  const tokens=new Map(Object.entries(person.fields))
  tokens.set('name',person.name || 'there')
  if(person.phone) tokens.set('phone','+'+person.phone)
  return body.replace(/\{\{\s*([^{}]+?)\s*\}\}/g,(whole,key:string)=>tokens.get(key.toLowerCase()) || whole)
}
function Modal({title,close,children}:{title:string;close:()=>void;children:React.ReactNode}){
  const element=useRef<HTMLDialogElement>(null)
  useEffect(()=>{const d=element.current!;d.showModal();return ()=>d.close()},[])
  return <dialog ref={element} aria-labelledby="modal-title" className="sheet" onCancel={e=>{e.preventDefault();close()}}>
    <div className="line"><h2 id="modal-title">{title}</h2><button className="icon" aria-label="Close" onClick={close}><X/></button></div>
    {children}
  </dialog>
}
function App(){
  const [list,setList]=useState<Person[]>([])
  const [idx,select]=useState(0)
  const [body,setBody]=useState(templates[0][1])
  const [modal,show]=useState<'how'|'import'|'list'|'windows'|null>(null)
  const [filter,search]=useState('')
  const [note,announce]=useState('')
  const [done,setDone]=useState(new Set<string>())
  const [copyFailed,failCopy]=useState(false)
  const editor=useRef<HTMLTextAreaElement>(null)
  const demo=!list.length
  const people=demo?samples:list
  const person=people[idx]
  const rendered=formatMessage(body,person)
  const invalid=!rendered.trim()?'Enter a message to continue.':/\{\{|\}\}/.test(rendered)?'This contact is missing a field. Edit the placeholder before opening WhatsApp.':rendered.length>4096?'Shorten the personalized message to 4,096 characters.':''
  const keys=useMemo(()=>Array.from(new Set(list.flatMap(p=>Object.keys(p.fields)))),[list])
  const template=templates.find(([,text])=>text===body)?.[0]||'Custom message'
  const address='https://wa.me/'+person.phone+'?text='+encodeURIComponent(rendered.replace(/[\uD800-\uDFFF]/gu,'\uFFFD'))
  useEffect(()=>{if(note){const timer=setTimeout(()=>announce(''),4000);return()=>clearTimeout(timer)}},[note])
  useEffect(()=>failCopy(false),[body,idx,list])
  function addContacts(rows:Person[]){
    const seen=new Set(list.map(p=>p.phone))
    const added=rows.filter(p=>{if(seen.has(p.phone)||!/^[1-9]\d{6,14}$/.test(p.phone))return false;seen.add(p.phone);return true})
    show(null)
    if(!added.length){announce('All these contacts are already on your list.');return}
    setList([...list,...added]);select(list.length)
    announce(added.length+' added'+(rows.length>added.length?' · '+(rows.length-added.length)+' duplicates skipped':''))
  }
  function insert(key:string){
    const el=editor.current!
    const field='{{'+key+'}}'
    const caret=el.selectionStart+field.length
    const next=body.slice(0,el.selectionStart)+field+body.slice(el.selectionEnd)
    if(next.length>4096){announce('Your message is at the character limit.');return}
    setBody(next)
    requestAnimationFrame(()=>{el.focus();el.setSelectionRange(caret,caret)})
  }
  function mark(){
    const next=new Set(done)
    if(next.has(person.phone))next.delete(person.phone)
    else{
      next.add(person.phone)
      const first=people.findIndex((p,i)=>i>idx&&!next.has(p.phone))
      const n=first<0?people.findIndex(p=>!next.has(p.phone)):first
      if(n>=0)select(n)
      else announce('All contacts marked done. Check WhatsApp for delivery.')
    }
    setDone(next)
  }
  const opt=filter.trim().toLowerCase()
  const matches=modal==='list'?people.map((p,i)=>({p,i})).filter(({p})=>(p.name+' +'+p.phone).toLowerCase().includes(opt)):[]
  function clear(){
    if(!window.confirm('Clear the imported contacts and your progress from this tab?'))return
    select(0);setList([]);setDone(new Set());show(null)
  }
  return <>
    <header className="mast">
      <nav className="wrap line"><div className="logo"><img src="./swift.svg" alt="" width="34" height="34"/>SwiftDispatch</div>
        <div className="links">
          <button onClick={()=>show('how')}><CircleHelp/>How it works</button>
          <button className="desktop" onClick={()=>show('windows')}><MonitorDown/>Windows app</button>
        </div>
      </nav>
      <div className="wrap hero">
        <div><h1>WhatsApp message studio</h1>
        <p>Personalize a message for each contact and open their chat in WhatsApp.</p></div>
        <Flight/>
      </div>
    </header>
    <main className="wrap studio">
      <div className="panel compose">
        <section>
          <div className="line"><h2><UsersRound/>Recipients</h2><button className="action outline" onClick={()=>show('import')}><Upload/>Import contacts</button></div>
          <button className="audience" onClick={()=>{search('');show('list')}}>
            <span className="stacked">{people.slice(0,3).map((p,i)=><React.Fragment key={i}>{avatar(p,i)}</React.Fragment>)}</span>
            <span><strong>{people.length.toLocaleString()} {demo?'sample ':''}{people.length===1?'contact':'contacts'}</strong>
              <small>{demo?'Try the preview or add your own list':done.size+' of '+list.length+' marked done'}</small></span><ChevronRight/>
          </button>
        </section>
        <section>
          <div className="line"><h2><NotebookPen/>Message</h2>
            <label className="template"><FileText/>{template}<ChevronDown/>
              <select aria-label="Choose a message template" value={template} onChange={e=>{
                const t=templates.find(([name])=>name===e.target.value)
                if(t&&(template!=='Custom message'||window.confirm('Replace your current message with this template?')))setBody(t[1])
              }}>
                {template==='Custom message'&&<option disabled>Custom message</option>}
                {templates.map(([name])=><option key={name}>{name}</option>)}
              </select>
            </label>
          </div>
          <div className="box">
            <textarea spellCheck={false} ref={editor} aria-label="Message" value={body} maxLength={4096} onChange={e=>setBody(e.target.value)} placeholder="Write your message here…"/>
            <div className="tools"><span>Insert</span><button onClick={()=>insert('name')}><Plus/>Name</button>
              {!demo&&<button onClick={()=>insert('phone')}><Plus/>Phone</button>}
              {!!keys.length&&<select aria-label="Insert spreadsheet field" value="" onChange={e=>{if(e.target.value)insert(e.target.value)}}><option value="">More fields</option>{keys.map(k=><option key={k}>{k}</option>)}</select>}
              <small>{body.length.toLocaleString()} / 4,096</small>
            </div>
          </div>
          <p className="tip">Use <code>{'{{name}}'}</code> to insert each person’s name. Missing names appear as “there”.</p>
        </section>
      </div>
      <section className="panel preview">
        <div className="line"><h2><MessageCircle/>Live preview</h2>
          <div className="pager"><button className="icon" aria-label="Previous contact" disabled={idx===0} onClick={()=>select(idx-1)}><ChevronLeft/></button>
          <span>{idx+1} / {people.length}</span><button className="icon" aria-label="Next contact" disabled={idx+1===people.length} onClick={()=>select(idx+1)}><ChevronRight/></button></div>
        </div>
        <div className="chat">
          <div className="who">{avatar(person,idx)}<div><strong>{fullName(person)}</strong><small>{demo?'Sample contact':person.name?'+'+person.phone:'Imported contact'}</small></div>
            {done.has(person.phone)&&<span className="done"><Check/>Done</span>}
          </div>
          <div className="wall"><div className="bubble" dir="auto">{rendered || 'Your message preview will appear here.'}<small>Preview</small></div></div>
        </div>
        {invalid&&<p role="alert" className="error">{invalid}</p>}
        <div className="actions">
          <button disabled={!!invalid} className="action outline" onClick={async()=>{try{await navigator.clipboard.writeText(rendered);announce('Message copied')}catch{failCopy(true)}}}><Copy/>Copy</button>
          {demo?<button className="action primary" onClick={()=>show('import')}>Add your contacts <ArrowRight/></button>
          :invalid?<button className="action primary" disabled>Open in WhatsApp</button>
          :<a className="action primary" href={address} target="_blank" rel="noopener noreferrer">Open in WhatsApp <ArrowUpRight/></a>}
        </div>
        {copyFailed&&<label className="tip">Select and copy the message below.<textarea readOnly value={rendered} onFocus={e=>e.target.select()}/></label>}
        {demo?<p className="tip">Sample contacts are for preview only. <a href="https://web.whatsapp.com/" target="_blank" rel="noopener noreferrer">Open WhatsApp Web <ArrowUpRight/></a></p>
          :<><p className="tip">Opening a chat shares this number and message with WhatsApp. Check the chat, then press Send there.</p>
          <button className="mark" onClick={mark}><Check/>{done.has(person.phone)?'Undo done':'Mark done & move on'}</button></>}
      </section>
    </main>
    <footer className="wrap"><span><LockKeyhole/>Imports stay in this browser tab. Refreshing clears your work.</span>
      <div><a href={repo} target="_blank" rel="noopener noreferrer">GitHub <ArrowUpRight/></a><a href="./notices.txt" target="_blank" rel="noopener noreferrer">Licenses</a></div>
    </footer>
    {modal==='import'&&<Suspense fallback={<div className="snack">Loading contact importer…</div>}><ImportContacts onClose={()=>show(null)} onImport={addContacts}/></Suspense>}
    {modal==='list'&&<Modal title={demo?'Sample contacts':'Your contacts'} close={()=>show(null)}>
      <label className="search"><Search/><input type="search" placeholder="Find a name or number" aria-label="Find a contact" value={filter} onChange={e=>search(e.target.value)}/></label>
      <div className="people">{matches.slice(0,100).map(({p,i})=><button key={i} onClick={()=>{select(i);show(null)}}>{avatar(p,i)}<span><strong>{fullName(p)}</strong><small>{demo?'Example':p.name?'+'+p.phone:''}</small></span>{done.has(p.phone)?<Check/>:<ChevronRight/>}</button>)}
      {!matches.length&&<p>No matching contacts.</p>}{matches.length>100&&<p>Showing 100 matches. Narrow your search to find a specific contact.</p>}</div>
      <div className="line">{!demo&&<button className="clear" onClick={clear}><Trash2/>Clear list</button>}<button className="action primary" onClick={()=>show('import')}><Plus/>Add contacts</button></div>
    </Modal>}
    {modal==='how'&&<Modal title="How it works" close={()=>show(null)}>
      <ol><li><strong>Import contacts</strong><p>Paste a number or choose a spreadsheet with a phone column. Include a name column for personalized greetings.</p></li>
      <li><strong>Write and preview</strong><p>Choose a template or write your own message. Use the arrows to check how it reads for each person.</p></li>
      <li><strong>Open one chat at a time</strong><p>Choose Open in WhatsApp. If WhatsApp Web asks you to sign in, open Linked devices → Link a device on your phone and scan the QR code. Press Send in WhatsApp, then come back and mark the contact done.</p></li></ol>
      <p>For saved campaigns and automated sending through the WhatsApp Business Cloud API, use the Windows app.</p>
      <button className="action primary" onClick={()=>show('import')}><Upload/>Import contacts</button>
    </Modal>}
    {modal==='windows'&&<Modal title="SwiftDispatch for Windows" close={()=>show(null)}>
      <p>Open WhatsApp Web inside SwiftDispatch and use a local workspace to save drafts, import contacts and review delivery reports.</p>
      <a className="action primary" href={download}><Download/>Download Windows app · 2.1.1</a>
      <ol><li>Extract the ZIP and open the <strong>SwiftDispatch</strong> folder.</li>
      <li>Double-click <strong>Start SwiftDispatch.cmd</strong>. Link your phone using the WhatsApp QR code.</li>
      <li>Open <strong>Workspace</strong> to save campaigns. Automated sending requires Cloud API setup and an approved template.</li></ol>
      <p>Requires Windows x64 and Microsoft Edge WebView2. The workspace also needs Node.js 22.19 or newer. Your browser contacts do not transfer automatically.</p>
      <a href={repo+'#readme'} target="_blank" rel="noopener noreferrer">Read the setup guide <ArrowUpRight/></a>
    </Modal>}
    {note&&<div role="status" className="snack">{note}</div>}
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
