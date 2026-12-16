export async function api<T>(path:string, method='GET', body?:unknown, headers:Record<string,string>={}):Promise<T>{
  const response=await fetch('/api'+path,{
    method, credentials:'same-origin',cache:'no-store',
    headers:{'X-SwiftDispatch':'workspace',...(body!==undefined?{'Content-Type':'application/json'}:{}),...headers},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
    signal:AbortSignal.timeout(60000)
  })
  const data=await response.json().catch(()=>null)
  if(response.status===401 && !path.startsWith('/auth')) window.dispatchEvent(new Event('swift:expired'))
  if(!response.ok) throw new Error(data?.error || (response.status===413?'The upload exceeds the workspace limit. Split it into smaller sheets.':'Request failed ('+response.status+'). Please try again.'))
  if(data===null && response.status!==204) throw new Error('The app server did not return a valid response.')
  return data as T
}
export function messageOf(error:unknown){return error instanceof Error?error.message:'Something went wrong. Please try again.'}

