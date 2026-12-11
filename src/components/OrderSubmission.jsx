import {useEffect,useRef,useState} from 'react';
import {randomHex,orderLink} from '../orderWorkflow';

export async function orderApi(path,options={}){
 const {token,body,headers,...rest}=options;
 const res=await fetch('/api/'+path,{...rest,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
 const data=await res.json().catch(()=>null);
 if(!res.ok||!data)throw new Error(data?.error||'Unable to connect. Please refresh and try again.');
 return data;
}
let scriptPromise;
function loadTurnstile(){
 if(window.turnstile)return Promise.resolve(window.turnstile);
 if(!scriptPromise)scriptPromise=new Promise((resolve,reject)=>{
  const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;
  script.onload=()=>resolve(window.turnstile);script.onerror=()=>{scriptPromise=null;script.remove();reject(new Error('Security check could not load.'));};document.head.appendChild(script);
 });return scriptPromise;
}
export function OrderSecurity({submission}){
 const host=useRef(null),[error,setError]=useState('');
 const {config,setChallenge}=submission;
 useEffect(()=>{
  if(!config?.enabled||!config.siteKey)return;
  let disposed=false,widget,instance;setChallenge('');
  loadTurnstile().then(ts=>{if(disposed||!host.current)return;instance=ts;widget=ts.render(host.current,{sitekey:config.siteKey,theme:'dark',callback:token=>{setError('');setChallenge(token);},'expired-callback':()=>setChallenge(''),'error-callback':()=>{setChallenge('');setError('Security check failed. Refresh if it does not retry.');}});}).catch(e=>{if(!disposed)setError(e.message);});
  return()=>{disposed=true;if(instance&&widget!=null)instance.remove(widget);setChallenge('');};
 },[config?.enabled,config?.siteKey,submission.resetKey,setChallenge]);
 return <div className="space-y-2 my-3">{config?.enabled&&<div ref={host}/>} {(error||submission.error)&&<p role="alert" className="text-red-300 text-sm">{error||submission.error}</p>}{!config&&!submission.error&&<p className="text-zinc-500 text-xs">Checking submission service…</p>}</div>;
}
export function useOrderSubmission(){
 const [config,setConfig]=useState(null),[error,setError]=useState(''),[challenge,setChallenge]=useState(''),[resetKey,setReset]=useState(0),[receipt,setReceipt]=useState(null);
 const identity=useRef(null);
 useEffect(()=>{let active=true;orderApi('config').then(data=>{if(active)setConfig(data);}).catch(()=>{if(active)setError('Submission service unavailable. Refresh before sending.');});return()=>{active=false;};},[]);
 async function submit(details,source,termsAccepted){
  setError('');
  try{
   if(!config)throw new Error('Submission service unavailable.');
   if(!config.enabled){
    // Keep the previous email-only production path when the feature is disabled.
    // On Pages preview hosts, require configuration rather than send test emails.
    if(location.hostname.endsWith('.pages.dev')&&location.hostname.split('.').length>3)throw new Error('Preview database is not enabled yet.');
    const res=await fetch('https://formspree.io/f/xkolebrp',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(details)});
    const data=await res.json();if(!res.ok||!data.ok)throw new Error('Unable to send enquiry.');return true;
   }
   if(!identity.current)identity.current={submissionId:crypto.randomUUID(),token:randomHex()};
   const data=await orderApi('enquiries',{method:'POST',body:{...identity.current,source,details,termsAccepted,turnstileToken:challenge}});
   setReceipt({id:data.id,link:orderLink(location.origin,data.id,identity.current.token)});return true;
  }catch(e){setError(e.message);setChallenge('');setReset(n=>n+1);return false;}
 }
 return {config,error,challenge,setChallenge,resetKey,receipt,submit,ready:!!config&&(!config.enabled||!!challenge)};
}
export function OrderReceipt({receipt}){
 const [copied,setCopied]=useState(false);
 if(!receipt)return null;
 return <div className="w-full max-w-lg mt-6 p-5 rounded-xl border border-brand/40 bg-zinc-900 text-left">
  <p className="text-xs font-bold uppercase text-brand tracking-widest">Your enquiry reference</p>
  <p className="font-mono text-lg mt-1 break-all">{receipt.id}</p>
  <p className="text-sm text-zinc-300 my-3">Save your private link to track progress, send a message or upload artwork. Anyone with the link can access this enquiry, so keep it private.</p>
  <a href={receipt.link} className="inline-block rounded-lg px-4 py-3 bg-brand text-black font-black uppercase text-sm">Open your order</a>
  <button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(receipt.link);setCopied(true);}catch{setCopied(false);}}} className="ml-3 text-brand text-sm font-bold">{copied?'Copied!':'Copy private link'}</button>
  <input readOnly value={receipt.link} aria-label="Private order link" onFocus={e=>e.target.select()} className="mt-3 text-xs text-zinc-400 w-full bg-zinc-950 p-2 rounded border border-zinc-700"/>
 </div>;
}
