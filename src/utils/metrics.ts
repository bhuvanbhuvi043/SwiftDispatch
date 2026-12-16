import type {Campaign,Outcome,Result} from '../types.ts'
export const states=['draft','scheduled','running','paused','stopping','stopped','completed'] as const
export const outcomes:Outcome[]=['pending','sending','submitted','sent','delivered','read','failed','skipped','opted_out','uncertain']
export const label=(s:string)=>s.charAt(0).toUpperCase()+s.slice(1).replaceAll('_',' ')
export const fmt=(n:number)=>n.toLocaleString()
export const when=(s?:string|null)=>s?new Date(s).toLocaleString(undefined,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}):'—'
export const count=(run:Campaign,key:Outcome)=>run.counts[key]??0
export function metrics(runs:Campaign[]){
  const measured=runs.filter(r=>r.state!=='draft'&&!r.test)
  const sum=(k:Outcome)=>measured.reduce((n,r)=>n+count(r,k),0)
  const delivered=sum('delivered')+sum('read')
  const accepted=sum('submitted')+sum('sent')+delivered
  const failed=sum('failed')
  const attempted=accepted+failed+sum('uncertain')
  return {accepted,delivered,failed,read:sum('read'),attempted,uncertain:sum('uncertain'),waiting:sum('submitted')+sum('sent'),
    rate:attempted?Math.round(100*delivered/attempted):null}
}
export function reportRows(c:Campaign,results:Result[]){
  const times=outcomes.filter(s=>s!=='pending')
  return [['Campaign','Run ID','Recipient','Phone','Status','Last update (UTC)','Details','Message','Provider ID',...times.map(s=>label(s)+' (UTC)')],
  ...results.map(r=>[c.name,c.id,r.name,'+'+r.phone,label(r.status),r.updatedAt,r.note,r.message,r.providerId||'',...times.map(s=>r.events?.[s]||'')])]
}
export function reportCsv(rows:string[][]){
  return '\ufeff'+rows.map(row=>row.map(value=>{
    const str=String(value??'')
    const safe=/^[\s\u200B\uFEFF]*[=+\-@]/.test(str)||/^[\t\r\n]/.test(str)?"'"+str:str
    return '"'+safe.replaceAll('"','""')+'"'
  }).join(',')).join('\r\n')
}
