import {useEffect,useRef,useState} from 'react';
import {randomHex,orderLink} from '../orderWorkflow';

export function checkAdminSession(path,res){
 if(res.status===401&&path.startsWith('admin/')&&!path.startsWith('admin/auth/'))window.dispatchEvent(new Event('oss-session-expired'));
}
export async function orderApi(path,options={}){
 const {token,body,headers,...rest}=options;
 const res=await fetch('/api/'+path,{...rest,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json',...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
 checkAdminSession(path,res);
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
const allowedArtwork=['image/png','image/jpeg','application/pdf'];
export function SubmissionArtwork({submission,disabled=false}){
 if(!submission.config?.enabled)return null;
 if(!submission.config.uploadsEnabled)return <p className="text-xs text-zinc-500">Artwork can be sent separately after submitting your enquiry.</p>;
 return <section className="rounded-xl border border-zinc-700 bg-zinc-950 p-4 space-y-3">
  <h3 className="font-black uppercase text-sm text-brand">Logos & artwork (optional)</h3>
  <p className="text-sm text-zinc-400">Have a logo, kit design or inspiration image ready? Attach it now or upload later using your private order link. PNG, JPEG or PDF; up to 5 MB each, maximum 10 files.</p>
  <input disabled={disabled} type="file" multiple accept="image/png,image/jpeg,application/pdf" aria-label="Choose logos and artwork" className="w-full text-sm text-zinc-300" onChange={e=>{submission.addFiles(Array.from(e.target.files));e.target.value='';}}/>
  {submission.files.map(({id,file})=><div key={id} className="flex items-center justify-between gap-3 text-sm"><span className="break-all">{file.name} <span className="text-zinc-500">({Math.ceil(file.size/1024)} KB)</span></span><button type="button" disabled={disabled} onClick={()=>submission.removeFile(id)} className="text-brand underline">Remove</button></div>)}
  {submission.fileError&&<p role="alert" className="text-sm text-red-300">{submission.fileError}</p>}
 </section>;
}
export async function uploadArtwork(id,token,file,uploadId){
 const res=await fetch('/api/orders/'+encodeURIComponent(id)+'/files',{method:'POST',credentials:'same-origin',headers:{Authorization:'Bearer '+token,'Content-Type':file.type,'X-File-Name':file.name.replace(/[^\w. ()-]/g,'_'),'X-Upload-Id':uploadId},body:file});
 if(!res.ok){const result=await res.json().catch(()=>null);throw new Error(result?.error||'Upload failed.');}
 return res.json();
}
export function useOrderSubmission(){
 const [config,setConfig]=useState(null),[error,setError]=useState(''),[challenge,setChallenge]=useState(''),[resetKey,setReset]=useState(0),[receipt,setReceipt]=useState(null);
 const identity=useRef(null);
 const [files,setFiles]=useState([]),[fileError,setFileError]=useState(''),[progress,setProgress]=useState('');
 function addFiles(incoming){const invalid=incoming.filter(f=>!allowedArtwork.includes(f.type)||!f.size||f.size>5*1024*1024);const good=incoming.filter(f=>!invalid.includes(f));const available=Math.max(0,10-files.length);setFiles(old=>[...old,...good.slice(0,Math.max(0,10-old.length)).map(file=>({id:crypto.randomUUID(),file}))]);setFileError([invalid.length?'Some files were not added. Use PNG, JPEG or PDF under 5 MB.':'',good.length>available?'Maximum 10 files per enquiry.':''].filter(Boolean).join(' '));}
 function removeFile(id){setFiles(old=>old.filter(f=>f.id!==id));setFileError('');}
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
   const token=identity.current.token,failed=[];let uploaded=0;
   // Save the enquiry first. An artwork failure must not discard or duplicate it.
   setReceipt({id:data.id,link:orderLink(location.origin,data.id,token),uploaded:0,failed:[]});
   for(const [index,item] of files.entries()){
    setProgress('Uploading artwork '+(index+1)+' of '+files.length+'…');
    try{await uploadArtwork(data.id,token,item.file,item.id);uploaded++;}catch(e){failed.push({...item,error:e.message});}
   }
   setProgress('');setReceipt({id:data.id,link:orderLink(location.origin,data.id,token),uploaded,failed,token});return true;
  }catch(e){setError(e.message);setChallenge('');setReset(n=>n+1);return false;}
 }
 return {config,error,challenge,setChallenge,resetKey,receipt,submit,files,fileError,addFiles,removeFile,progress,ready:!!config&&(!config.enabled||!!challenge)};
}
export function OrderReceipt({receipt}){
 const [copied,setCopied]=useState(false),[retry,setRetry]=useState(null),[busy,setBusy]=useState(false);
 if(!receipt)return null;
 const result=retry||receipt;
 async function retryFiles(){setBusy(true);const failed=[];let uploaded=result.uploaded||0;for(const item of result.failed||[]){try{await uploadArtwork(receipt.id,receipt.token,item.file,item.id);uploaded++;}catch(e){failed.push({...item,error:e.message});}}setRetry({uploaded,failed});setBusy(false);}
 return <div className="w-full max-w-lg mt-6 p-5 rounded-xl border border-brand/40 bg-zinc-900 text-left">
  <p className="text-xs font-bold uppercase text-brand tracking-widest">Your enquiry reference</p>
  <p className="font-mono text-lg mt-1 break-all">{receipt.id}</p>
  <p className="text-sm text-zinc-300 my-3">Save your private link to track progress and send messages. Anyone with the link can access this enquiry, so keep it private.</p>
  {!!result.uploaded&&<p className="text-green-300 text-sm mb-3">{result.uploaded} artwork file(s) uploaded.</p>}
  {!!result.failed?.length&&<div role="alert" className="text-amber-200 text-sm mb-3 space-y-2"><p>Your enquiry is saved, but some artwork could not be uploaded.</p>{result.failed.map(f=><p key={f.id} className="break-all">{f.file.name}: {f.error}</p>)}<button type="button" disabled={busy} onClick={retryFiles} className="underline">{busy?'Retrying…':'Retry failed files'}</button><p>You can also upload later from your private link.</p></div>}
  <a href={receipt.link} className="inline-block rounded-lg px-4 py-3 bg-brand text-black font-black uppercase text-sm">Open your order</a>
  <button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(receipt.link);setCopied(true);}catch{setCopied(false);}}} className="ml-3 text-brand text-sm font-bold">{copied?'Copied!':'Copy private link'}</button>
  <input readOnly value={receipt.link} aria-label="Private order link" onFocus={e=>e.target.select()} className="mt-3 text-xs text-zinc-400 w-full bg-zinc-950 p-2 rounded border border-zinc-700"/>
 </div>;
}
