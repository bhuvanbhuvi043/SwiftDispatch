import { useEffect, useId, useRef, type ReactNode } from 'react'
import { FileText, Film, ImageIcon, MessageCircle, UserRound, X } from 'lucide-react'
import type { CloudTemplate } from '../types'
import { publicMedia } from '../utils/composer'
import '../composer.css'

interface WhatsAppPreviewCardProps {
  recipientPhone: string
  recipientLabel?: string
  messageText: string
  statusText?: string
  compact?: boolean
  template?: CloudTemplate
  mediaUrl?: string
}

function formatted(text: string) {
  const pattern = /(```[^`]+```|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g
  return text.split(pattern).map((word, index) => {
    if (index % 2 === 0) return word
    const inner = word.slice(1, -1)
    switch (word[0]) {
      case '*': return <strong key={index}>{inner}</strong>
      case '_': return <em key={index}>{inner}</em>
      case '~': return <s key={index}>{inner}</s>
      default: return <code key={index}>{word.slice(3, -3)}</code>
    }
  })
}

export function WhatsAppPreviewCard({
  recipientPhone, recipientLabel, messageText, statusText = 'Message preview',
  compact = false, template, mediaUrl,
}: WhatsAppPreviewCardProps) {
  const MediaIcon = template?.header === 'video' ? Film : template?.header === 'document' ? FileText : ImageIcon
  return (
    <div className={'sd-chat' + (compact ? ' sd-chat--compact' : '')} data-testid="whatsapp-preview">
      <div className="sd-chat-head">
        <span className="sd-chat-avatar"><UserRound size={18} /></span>
        <div>
          <strong>{recipientLabel || recipientPhone || 'Sample contact'}</strong>
          <small>{recipientLabel && recipientPhone ? recipientPhone : statusText}</small>
        </div>
        <span className="sd-chat-stamp">Preview</span>
      </div>
      <div className="sd-chat-stage">
        {messageText.trim() || template?.header ? <div className="sd-chat-bubble">
          {template?.header && <div className="sd-chat-media">
            <MediaIcon size={22} />
            {mediaUrl && publicMedia(mediaUrl) ?
              <a href={mediaUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">View {template.header}</a>
              : <span>Add a {template.header} link</span>}
          </div>}
          {template?.headerText && <strong className="sd-chat-title">{template.headerText}</strong>}
          <div className="sd-chat-body">{formatted(messageText)}</div>
          {template?.footer && <small className="sd-chat-footer">{template.footer}</small>}
          {template?.buttons?.map((label, i) => <div key={i} className="sd-chat-button">{label}</div>)}
        </div> : <div className="sd-chat-empty">
          <MessageCircle size={24} />
          <span>Your message will appear here.</span>
        </div>}
      </div>
    </div>
  )
}

export function ComposerDialog({ title, onClose, children, busy = false, wide = false }: {
  title: string; onClose: () => void; children: ReactNode; busy?: boolean; wide?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const node = dialog.current
    node?.showModal()
    return () => node?.close()
  }, [])
  return (
    <dialog ref={dialog} className={'sd-editor-dialog' + (wide ? ' sd-setup-dialog' : '')} aria-labelledby={id}
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <div className="between sd-dialog-head">
        <h2 id={id}>{title}</h2>
        <button type="button" aria-label="Close dialog" className="icon-btn" disabled={busy} onClick={onClose}><X size={18} /></button>
      </div>
      {children}
    </dialog>
  )
}
