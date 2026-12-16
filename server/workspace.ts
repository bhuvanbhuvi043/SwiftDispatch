import {createHash,randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import type {DatabaseSync} from 'node:sqlite'
import {Router,type Request,type Response,type NextFunction} from 'express'
import type {User} from '../src/types.ts'
import {parsePhoneNumberFromString} from 'libphonenumber-js/max'
import {existsSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {decodeSettings,encodeSettings} from './credentials.ts'

const derive=promisify(scrypt)
const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
const day=86400
const cookieName='swift_session'
function sessionId(req:Request){
  return hash((req.headers.cookie??'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1)??'')
}
async function createPassword(password:string){
  const salt=randomBytes(20).toString('hex')
  return salt+':'+((await derive(password,salt,64)) as Buffer).toString('hex')
}
async function matches(password:string,record:string){
  const [salt,digest]=record.split(':')
  const attempt=await derive(password,salt,64) as Buffer
  return timingSafeEqual(attempt,Buffer.from(digest,'hex'))
}
function requirePassword(value:unknown):asserts value is string {
  if(typeof value!=='string'||value.trim().length<12||value.length>200) throw new InputError('Use a password of 12 to 200 characters.')
}
function cleanName(value:unknown){
  if(typeof value!=='string'||!value.trim()||value.trim().length>64||/[\u0000-\u001f]/u.test(value)) throw new InputError('Enter a name of 1 to 64 characters.')
  return value.trim()
}
class InputError extends Error {}
type Action=(req:Request,res:Response)=>unknown
const wrap=(fn:Action)=>(req:Request,res:Response,next:NextFunction)=>{
  Promise.resolve().then(()=>fn(req,res)).catch(e=>{
    if(e instanceof InputError) return res.status(400).json({error:e.message})
    next(e)
  })
}
export function loadConfig(dir:string,vars:NodeJS.ProcessEnv=process.env){
  const file=path.join(dir,'connection.json')
  const defaults={
    version:vars.WA_GRAPH_VERSION||'v25.0',token:vars.WA_ACCESS_TOKEN||'',
    phoneId:vars.WA_PHONE_ID||'',wabaId:vars.WA_WABA_ID||'',
    appSecret:vars.WA_APP_SECRET||'',verifyToken:vars.WA_VERIFY_TOKEN||'',
    testPhone:(vars.WA_TEST_PHONE||'').replace(/\D/g,'')
  }
  const config:typeof defaults=existsSync(file)?{...defaults,...decodeSettings(readFileSync(file,'utf8'))}:defaults
  return {config,save:(newConfig:typeof config)=>{
    writeFileSync(file+'.tmp',encodeSettings(newConfig),{mode:0o600})
    renameSync(file+'.tmp',file)
    Object.assign(config,newConfig)
  }}
}
export function workspace(db:DatabaseSync,connection:ReturnType<typeof loadConfig>,hasActive:()=>boolean){
  const router=Router()
  const {config}=connection
  db.exec(`
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, name TEXT COLLATE NOCASE UNIQUE NOT NULL, role TEXT NOT NULL, password TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,userId TEXT REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS templates(id TEXT PRIMARY KEY,name TEXT NOT NULL,body TEXT NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS activity(id INTEGER PRIMARY KEY,actor TEXT NOT NULL,action TEXT NOT NULL,at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS session_user ON sessions(userId);
  `)
  const setupNeeded=()=>!db.prepare('SELECT 1 FROM users LIMIT 1').get()
  function audit(name:string,action:string){
    db.prepare('INSERT INTO activity(actor, action, at) VALUES (?,?,?)').run(name,action,new Date().toISOString())
  }
  function lookup(req:Request){
    return db.prepare('SELECT u.id,u.name,u.role FROM users u JOIN sessions s ON s.userId=u.id WHERE s.id=? AND s.expires>?').get(sessionId(req),Date.now()) as User|undefined
  }
  function signedIn(req:Request,res:Response,user:User){
    const code=randomBytes(32).toString('base64url')
    db.prepare('DELETE FROM sessions WHERE expires<=? OR id=?').run(Date.now(),sessionId(req))
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(hash(code),user.id,Date.now()+day*1000)
    res.cookie(cookieName,code,{httpOnly:true,sameSite:'strict',path:'/',secure:req.secure,maxAge:day*1000})
    audit(user.name,'Signed in')
    return res.json({user,setup:false})
  }
  const failures:number[]=[]
  router.get('/auth/session',(req,res)=>res.json({user:lookup(req)??null,setup:setupNeeded()}))
  router.post('/auth/setup',wrap(async(req,res)=>{
    if(!setupNeeded())return res.status(409).json({error:'An administrator already exists. Please sign in.'})
    const name=cleanName(req.body?.name)
    requirePassword(req.body?.password)
    const digest=await createPassword(req.body.password)
    const user:User={id:randomUUID(),name,role:'admin'}
    if(!setupNeeded())return res.status(409).json({error:'Setup already completed. Please sign in.'})
    db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(user.id,name,user.role,digest)
    return signedIn(req,res,user)
  }))
  router.post('/auth/login',wrap(async(req,res)=>{
    while(failures.length && failures[0]<Date.now()-60000) failures.shift()
    if(failures.length>=10)return res.status(429).json({error:'Too many sign-in attempts. Wait one minute and try again.'})
    const name=cleanName(req.body?.name)
    const password=String(req.body?.password??'').slice(0,201)
    failures.push(Date.now())
    const user=db.prepare('SELECT * FROM users WHERE name=?').get(name) as (User & {password:string})|undefined
    const correct=await matches(password,user?.password??'missing:'+('0'.repeat(128)))
    if(!user||!correct||!db.prepare('SELECT id FROM users WHERE id=? AND password=?').get(user.id,user.password))return res.status(401).json({error:'Name or password is incorrect.'})
    failures.length=0
    return signedIn(req,res,{id:user.id,name:user.name,role:user.role})
  }))
  router.use((req,res,next)=>{
    const user=lookup(req)
    if(!user)return res.status(401).json({error:'Sign in again to access your workspace.'})
    res.locals.user=user
    next()
  })
  router.post('/auth/logout',(req,res)=>{
    db.prepare('DELETE FROM sessions WHERE id=?').run(sessionId(req))
    res.clearCookie(cookieName,{path:'/'})
    res.json({ok:true})
  })
  router.post('/auth/password',wrap(async(req,res)=>{
    const id=res.locals.user.id
    requirePassword(req.body?.password)
    const original=db.prepare('SELECT password FROM users WHERE id=?').get(id)?.password as string
    if(!await matches(String(req.body?.current??'').slice(0,201),original)) throw new InputError('Current password is incorrect.')
    const digest=await createPassword(req.body.password)
    if(!db.prepare('UPDATE users SET password=? WHERE id=? AND password=?').run(digest,id,original).changes) throw new InputError('Sign in and try again.')
    db.prepare('DELETE FROM sessions WHERE userId=?').run(id)
    return signedIn(req,res,res.locals.user)
  }))
  router.use((req,res,next)=>{
    const u=res.locals.user as User
    if(req.method!=='GET'&&req.method!=='HEAD'){
      if(u.role==='viewer')return res.status(403).json({error:'Your account has read-only access.'})
      const action=req.method+' '+req.path.slice(0,140)
      res.on('finish',()=>{if(res.statusCode<400&&db.isOpen)audit(u.name,action)})
    }
    next()
  })
  const admin=(_req:Request,res:Response,next:NextFunction)=>res.locals.user.role==='admin'?next():res.status(403).json({error:'Administrator access required.'})
  router.get('/users',admin,(_req,res)=>res.json(db.prepare('SELECT id,name,role FROM users ORDER BY name').all()))
  router.post('/users',admin,wrap(async(req,res)=>{
    const name=cleanName(req.body?.name)
    const role=req.body?.role
    if(!['admin','operator','viewer'].includes(role))throw new InputError('Select an account role.')
    requirePassword(req.body?.password)
    const digest=await createPassword(req.body.password)
    if(db.prepare('SELECT id FROM users WHERE name=?').get(name)) throw new InputError('This name is already in use.')
    const id=randomUUID()
    db.prepare('INSERT INTO users VALUES(?,?,?,?)').run(id,name,role,digest)
    return res.json({id,name,role})
  }))
  router.delete('/users/:id',admin,wrap((req,res)=>{
    if(req.params.id===res.locals.user.id) throw new InputError('You cannot remove your own account.')
    db.prepare('DELETE FROM users WHERE id=?').run(String(req.params.id))
    return res.json({ok:true})
  }))
  router.get('/activity',admin,(_req,res)=>res.json(db.prepare('SELECT * FROM activity ORDER BY id DESC LIMIT 40').all()))
  function settings(isAdmin:boolean){
    const webhookReady=Boolean(config.appSecret&&config.verifyToken)
    return {configured:Boolean(config.token&&config.phoneId&&config.wabaId&&webhookReady),webhookReady,
      phoneLabel:config.phoneId?'Phone ID ending '+config.phoneId.slice(-4):'No phone linked',version:config.version,testPhone:config.testPhone,
      ...(isAdmin?{phoneId:config.phoneId,wabaId:config.wabaId,hasToken:!!config.token,hasAppSecret:!!config.appSecret,hasVerifyToken:!!config.verifyToken}:{})}
  }
  router.get('/settings',(_req,res)=>res.json(settings(res.locals.user.role==='admin')))
  router.post('/settings',admin,wrap((req,res)=>{
    if(hasActive()) throw new InputError('Stop or finish all active and scheduled campaigns before changing WhatsApp settings.')
    const fields=req.body??{}
    const updated={...config}
    if(fields.disconnect===true) {
      Object.assign(updated,{phoneId:'',wabaId:'',appSecret:'',token:'',verifyToken:'',testPhone:''})
    }else{
      for(const key of Object.keys(updated) as (keyof typeof updated)[]){
        if(!Object.hasOwn(fields,key)) continue
        const value=fields[key]
        if(typeof value!=='string'||value.length>4096||/[\n\r]/.test(value))throw new InputError('Check the value for '+key+'.')
        if(['token','appSecret','verifyToken'].includes(key)&&!value.trim())continue
        updated[key]=value.trim()
      }
      if(!/^v[0-9]{2}\.0$/.test(updated.version))throw new InputError('Use a Graph API version such as v25.0.')
      if(!/^\d{5,32}$/.test(updated.phoneId)||!/^\d{5,32}$/.test(updated.wabaId))throw new InputError('Enter your numeric phone number ID and WhatsApp Business Account ID.')
      if(!updated.appSecret||!updated.token||!updated.verifyToken) throw new InputError('Provide the access token, app secret and webhook verification token.')
      if(updated.testPhone){
        const phone=parsePhoneNumberFromString('+'+updated.testPhone.replace(/^\+/,''))
        if(!phone?.isValid()||phone.ext)throw new InputError('Enter a valid test number including its country code.')
        updated.testPhone=phone.number.slice(1)
      }
    }
    connection.save(updated)
    return res.json(settings(true))
  }))
  router.get('/templates',(_req,res)=>res.json(db.prepare('SELECT id,name,body FROM templates ORDER BY updated DESC').all()))
  router.post('/templates',wrap((req,res)=>{
    const name=cleanName(req.body?.name)
    const body=req.body?.body
    if(typeof body!=='string'||!body.trim()||body.length>4096)throw new InputError('Use a message between 1 and 4,096 characters.')
    const id=req.body.id||randomUUID()
    if(typeof id!=='string'||id.length>80)throw new InputError('Invalid template.')
    db.prepare('INSERT INTO templates VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,body=excluded.body,updated=excluded.updated').run(id,name,body,Date.now())
    return res.json({id,name,body})
  }))
  router.delete('/templates/:id',(req,res)=>{
    db.prepare('DELETE FROM templates WHERE id=?').run(req.params.id)
    res.json({ok:true})
  })
  return router
}
