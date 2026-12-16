import {api,messageOf} from './api'

// The workspace can only ask the shell to show its existing WhatsApp tab.
// Never pass a URL, recipient, message, cookie or credential across this boundary.
function host(){
  return (window as Window & {chrome?:{webview?:{postMessage:(message:string)=>void}}}).chrome?.webview
}
export function isDesktop(){return typeof host()?.postMessage==='function'}

let opening=false
export function openWhatsApp():void{
  const webview=host()
  if(webview?.postMessage){
    webview.postMessage('open-whatsapp')
    return
  }
  if(opening)return
  opening=true
  void api('/desktop/open','POST').catch(err=>{
    if(window.confirm(messageOf(err)+'\n\nOpen the official WhatsApp Web page in your browser instead?')){
      window.open('https://web.whatsapp.com/','_blank','noopener,noreferrer')
    }
  }).finally(()=>{window.setTimeout(()=>{opening=false},3000)})
}
