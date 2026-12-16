export interface Contact {
  id: string
  phone: string // canonical digits including country code, no +
  name: string
  group: string
  tags: string[]
  fields: Record<string,string>
  consent: boolean
  consentSource: string
  consentAt: string | null
  optedOut: boolean
}
export type HeaderKind = 'image'|'video'|'document'
export interface CloudTemplate {
  name: string
  language: string
  body: string // exact provider body with {{1}} or {{first_name}}
  params: string[] // placeholder keys without braces, in provider order
  header?: HeaderKind
  headerText?: string
  footer?: string
  buttons?: string[]
}
export interface Draft {
  id?: string
  name: string
  body: string
  contactIds: string[]
  template?: CloudTemplate
  bindings: Record<string,string> // provider parameter key => local expression e.g. "{{name}}" or "{{Invoice No.}}" or literal
  mediaUrl?: string // https url or {{field}}
  scheduledAt?: string | null // ISO UTC, null means now
  revision?: number
}
export interface SavedTemplate { id: string; name: string; body: string }
export type RunState = 'draft'|'scheduled'|'running'|'paused'|'stopping'|'stopped'|'completed'
export type Outcome = 'pending'|'sending'|'submitted'|'sent'|'delivered'|'read'|'failed'|'skipped'|'opted_out'|'uncertain'
export interface Campaign {
  id: string
  name: string
  state: RunState
  total: number
  counts: Partial<Record<Outcome,number>> // mutually exclusive
  createdAt: string
  updatedAt: string
  scheduledAt?: string | null
  finishedAt?: string | null
  reason?: string | null
  test?: boolean
  revision?: number
}
export interface Result {
  id: string
  phone: string
  name: string
  status: Outcome
  note: string
  updatedAt: string
  message: string
  providerId?: string
  events?: Partial<Record<Outcome,string>>
}
export interface Reply { id: string; phone: string; text: string; at: string; name?: string }
export type Role = 'admin'|'operator'|'viewer'
export interface User { id: string; name: string; role: Role }
export interface Connection {configured:boolean; webhookReady:boolean; phoneLabel:string; version:string}
export interface PageProps { notify:(message:string,kind?:'success'|'error')=>void; readOnly:boolean }
export interface ComposerProps extends PageProps {
  draft: Draft
  onClose: ()=>void
  onSaved: (campaign:Campaign)=>void
  onStarted: (campaign:Campaign)=>void
  configured: boolean
}
export interface TemplateProps extends PageProps { onUse: (draft:Draft)=>void; configured: boolean }
export const blankDraft = (): Draft => ({name:'',body:'',contactIds:[],bindings:{}})
