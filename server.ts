import path from 'node:path'
import fs from 'node:fs'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import os from 'node:os'
import {fileURLToPath} from 'node:url'
import {DatabaseSync} from 'node:sqlite'
import express, {type ErrorRequestHandler} from 'express'
import {config as dotenv} from 'dotenv'
import {createContactsRouter} from './server/contacts.ts'
import {createCampaignService} from './server/whatsappService.ts'
import {loadConfig,workspace} from './server/workspace.ts'

const root=path.dirname(fileURLToPath(import.meta.url))
function workspaceMarker(dir:string) {
  const key=path.resolve(dir)
  return createHash('sha256').update(process.platform==='win32'?key.toLowerCase():key).digest('hex')
}
async function openDesktop(){
  if(process.platform!=='win32')throw new Error('Windows desktop required.')
  const exe=path.join(root,'desktop','SwiftDispatch.exe')
  // No shell, command-line arguments or paths supplied by the browser.
  const child=spawn(exe,[],{cwd:root,windowsHide:false,detached:true,stdio:'ignore',shell:false})
  await once(child,'spawn') // rejects if the executable is missing or cannot be started
  child.unref()
}
export async function createApp(dir:string,dev=false,vars:NodeJS.ProcessEnv=process.env,launchDesktop:()=>Promise<void>=openDesktop){
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const db=new DatabaseSync(path.join(dir,'swift.sqlite'))
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;')
  const app=express()
  const marker=workspaceMarker(dir)
  let desktopBusy=false
  let desktopCooldownUntil=0
  const connection=loadConfig(dir,vars)
  const contacts=createContactsRouter(db)
  const service=createCampaignService(db,connection.config)
  app.disable('x-powered-by')
  app.use((_req,res,next)=>{
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('X-Frame-Options','DENY')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()')
    if(!dev)res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'")
    next()
  })
  // Only this signed webhook route is intended for an external HTTPS reverse proxy.
  app.use('/webhooks/whatsapp',service.webhook,(_req,res)=>res.sendStatus(404))
  app.use('/api',(_req,res,next)=>{
    res.setHeader('Cache-Control','no-store, private')
    next()
  })
  app.use((req,res,next)=>{
    const host=req.headers.host||''
    if(!/^(127\.0\.0\.1|localhost)(:\d{1,5})?$/i.test(host))return res.status(403).json({error:'Open SwiftDispatch on localhost.'})
    const origin=req.headers.origin
    if(origin&&origin!=='http://'+host&&origin!=='https://'+host)return res.status(403).json({error:'A local workspace session is required.'})
    next()
  })
  app.use('/api',(req,res,next)=>{
    res.setHeader('X-SwiftDispatch-App','v2')
    if(req.get('X-SwiftDispatch')!=='workspace')return res.status(403).json({error:'Open the workspace to continue.'})
    if(req.path==='/auth/session')res.setHeader('X-SwiftDispatch-Workspace',marker)
    next()
  })
  app.post('/api/desktop/open',async(req,res)=>{
    const host=req.headers.host||''
    const port=Number(host.split(':')[1]||80)
    if(req.headers.origin!=='http://'+host||port!==req.socket.localPort)
      return res.status(403).json({error:'Open the desktop app from this local workspace.'})
    if(req.originalUrl!=='/api/desktop/open'||req.headers['transfer-encoding']||Number(req.headers['content-length']||0)!==0)
      return res.status(400).json({error:'This action takes no parameters.'})
    if(desktopBusy||performance.now()<desktopCooldownUntil)
      return res.set('Retry-After','3').status(429).json({error:'Wait a few seconds before opening the desktop app again.'})
    desktopBusy=true
    desktopCooldownUntil=performance.now()+3000
    try{
      await launchDesktop()
      return res.json({ok:true})
    }catch{
      return res.status(503).json({error:'Could not open SwiftDispatch. Check that the Windows desktop application is installed.'})
    }finally{desktopBusy=false}
  })
  app.use('/api',express.json({limit:'32mb'}),workspace(db,connection,()=>service.hasActive()),contacts,service.router,
  (_req,res)=>res.status(404).json({error:'Unknown workspace request.'}))
  let vite:import('vite').ViteDevServer|undefined
  if(dev){
    const {createServer}=await import('vite')
    vite=await createServer({root,server:{middlewareMode:true,hmr:false},appType:'spa'})
    app.use(vite.middlewares)
  }else{
    const dist=path.join(root,'dist')
    app.use(express.static(dist,{index:'index.html',dotfiles:'deny'}))
    app.get('*',(_req,res)=>res.sendFile(path.join(dist,'index.html')))
  }
  const handleError:ErrorRequestHandler=(err,_req,res,_next)=>{
    if(res.headersSent)return res.end()
    const code=err.status===413?413:err.status===400?400:500
    if(code===500)console.error('Workspace request failed:',err.code||err.name||'internal')
    res.status(code).json({error:code===413?'Upload exceeds 32 MB. Split the sheet and try again.':code===400?'Check the request format.':'The workspace could not complete this operation.'})
  }
  app.use(handleError)
  return {app,db,close:async()=>{await service.close();await vite?.close();if(db.isOpen)db.close()}}
}
function openInBrowser(url:string){
  if(process.platform!=='win32')return
  const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','rundll32.exe')
  const child=spawn(exe,['url.dll,FileProtocolHandler',url],{windowsHide:true,detached:true,stdio:'ignore'})
  child.on('error',()=>console.log('Please open '+url+' in your browser.'))
  child.unref()
}
async function checkPackage(){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'swiftdispatch-check-'))
  const instance=await createApp(temp,false,{})
  const server=instance.app.listen(0,'127.0.0.1')
  try{
    await once(server,'listening')
    const addr=server.address()
    if(!addr||typeof addr==='string')throw new Error('Local server did not start.')
    const url='http://127.0.0.1:'+addr.port
    const index=await (await fetch(url)).text()
    const assets=[...index.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)]
    if(!index.includes('SwiftDispatch')||!assets.length)throw new Error('Build files missing.')
    for(const [,asset] of assets){
      const r=await fetch(url+asset)
      if(!r.ok||r.headers.get('content-type')?.includes('text/html'))throw new Error('Missing asset '+asset)
      await r.arrayBuffer()
    }
    const result=await fetch(url+'/api/auth/session',{headers:{'X-SwiftDispatch':'workspace'}})
    if(!result.ok||!(await result.json()).setup)throw new Error('Could not initialize the local database.')
    console.log('SwiftDispatch startup check passed. No account or campaign created.')
  }finally{
    server.close()
    server.closeAllConnections()
    await instance.close()
    for(const name of ['swift.sqlite','swift.sqlite-wal','swift.sqlite-shm'])fs.rmSync(path.join(temp,name),{force:true})
    fs.rmdirSync(temp)
  }
}
export async function startWorkspace(dir:string,dev:boolean,port:number,vars:NodeJS.ProcessEnv=process.env){
  const desktopChild=process.argv.includes('--desktop-child')
  const launch=!desktopChild&&process.argv.includes('--open')
  const ready=(url:string)=>{
    console.log('SwiftDispatch is ready at '+url)
    if(launch)openInBrowser(url)
  }
  if((launch||desktopChild)&&port){
    const url='http://127.0.0.1:'+port
    const running=await fetch(url+'/api/auth/session',{
      redirect:'manual',headers:{'X-SwiftDispatch':'workspace'},signal:AbortSignal.timeout(1800)
    }).catch((error:Error & {cause?:NodeJS.ErrnoException})=>{
      if(error.cause?.code==='ECONNREFUSED')return null
      throw new Error('Could not verify the workspace on port '+port+'.')
    })
    if(running){
      await running.body?.cancel()
      if(running.ok&&running.headers.get('X-SwiftDispatch-App')==='v2'&&
          running.headers.get('X-SwiftDispatch-Workspace')===workspaceMarker(dir)){
        // Attached clients never take ownership of another process's lifetime.
        ready(url)
        return
      }
      throw new Error('Port '+port+' belongs to a different workspace or application. Set a different PORT in .env.')
    }
  }
  const instance=await createApp(dir,dev,vars)
  const server=instance.app.listen(port,'127.0.0.1')
  try{await once(server,'listening')}
  catch(error){
    await instance.close()
    if((error as NodeJS.ErrnoException).code==='EADDRINUSE')throw new Error('Port '+port+' is already in use. Check for another SwiftDispatch window.')
    throw error
  }
  let stopping=false
  async function finish(){
    if(stopping)return
    stopping=true
    if(desktopChild)process.stdin.pause()
    const deadline=setTimeout(()=>server.closeAllConnections(),4000)
    deadline.unref()
    try{
      await new Promise<void>(resolve=>server.close(()=>resolve()))
      await instance.close()
    }finally{clearTimeout(deadline)}
  }
  process.once('SIGINT',finish)
  process.once('SIGTERM',finish)
  if(desktopChild){
    process.stdin.once('end',finish)
    process.stdin.once('close',finish)
    process.stdin.once('error',finish)
    process.stdin.resume()
  }
  const address=server.address()
  if(address&&typeof address!=='string')ready('http://127.0.0.1:'+address.port)
}
async function main(){
  if(process.argv.includes('--check'))return checkPackage()
  dotenv({path:path.join(root,'.env'),quiet:true})
  const dev=process.argv.includes('--dev')&&!process.argv.includes('--desktop-child')
  const port=Number(process.env.PORT||3000)
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid PORT.')
  if(!dev&&!fs.existsSync(path.join(root,'dist','index.html')))throw new Error('Build the interface first with npm run build.')
  await startWorkspace(path.join(root,'.private'),dev,port)
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(e=>{console.error('Unable to start SwiftDispatch.',e.message);process.exitCode=1})
