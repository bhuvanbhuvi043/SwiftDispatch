import type {Contact, Draft} from '../types.ts'

export function renderText(text:string, contact:Contact):string {
  const values=new Map(Object.entries(contact.fields??{}).map(([k,v])=>[k.trim().toLowerCase(),String(v??'')]))
  values.set('name',contact.name?.trim()||'there')
  values.set('number','+'+contact.phone)
  values.set('phone','+'+contact.phone)
  values.set('group',contact.group||'')
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g,(original,key:string)=>values.get(key.trim().toLowerCase())??original)
}
export const resolveParam=renderText
export function renderDraft(draft:Draft, contact:Contact):string {
  if(!draft.template) return renderText(draft.body,contact)
  return draft.template.body.replace(/\{\{\s*([^{}]+?)\s*\}\}/g,(original,key:string)=>{
    const value=Object.hasOwn(draft.bindings,key.trim())?draft.bindings[key.trim()]:undefined
    return typeof value==='string'?renderText(value,contact):original
  })
}

