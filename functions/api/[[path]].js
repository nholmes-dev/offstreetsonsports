import {adminIdentity,authStatus,setupAdmin,loginAdmin,logoutAdmin,changeAdminPassword,clearCookie,AuthError} from '../_lib/access.js';
import {STAGES,FINISHED,DEPOSIT_REQUIRED,validReference,validToken,randomHex} from '../../src/orderWorkflow.js';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{...headers,...extra}});
class Problem extends Error{constructor(status,message){super(message);this.status=status;}}
const fail=(status,message)=>{throw new Problem(status,message);};
const clean=(v,max=2000)=>typeof v==='string'?v.trim().slice(0,max):'';
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),b=>b.toString(16).padStart(2,'0')).join('');
const newId=()=> 'OSS-'+randomHex(8).toUpperCase();
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const event=(db,id,actor,kind,body,visible=0)=>q(db,'INSERT INTO events(order_id,actor,kind,body,visible) VALUES(?,?,?,?,?)',id,actor,kind,body,visible);
const get=(db,id)=>q(db,'SELECT * FROM orders WHERE id=?',id).first();
const now="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
function adminView(o){const {token_hash,submission_id,details_json,...rest}=o;return {...rest,details:JSON.parse(details_json)};}
function publicView(o){const {id,title,customer_name,status,deposit_paid,deposit_pence,published_quote_pence,quote_revision,quote_accepted_revision,additional_paid_pence,due_date,tracking,updated_at}=o;return {id,title,customer_name,status,deposit_paid,deposit_pence,published_quote_pence,quote_revision,quote_accepted_revision,additional_paid_pence,due_date,tracking,updated_at,details:JSON.parse(o.details_json)};}
async function bytes(request,max){
 const reader=request.body?.getReader();if(!reader)fail(400,'Missing request body.');
 let size=0;const chunks=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();fail(413,'Request too large.');}chunks.push(value);}
 const out=new Uint8Array(size);let offset=0;for(const c of chunks){out.set(c,offset);offset+=c.length;}return out;
}
async function body(request){
 if(!(request.headers.get('content-type')||'').startsWith('application/json'))fail(415,'Expected JSON.');
 const raw=await bytes(request,120000);let b;try{b=JSON.parse(new TextDecoder().decode(raw));}catch{fail(400,'Invalid JSON.');}
 if(!b||typeof b!=='object'||Array.isArray(b))fail(400,'Invalid request.');return b;
}
function detailsOf(b){const d=b.details;if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).length>250)fail(400,'Invalid form answers.');
 for(const [k,v] of Object.entries(d))if(!k||k.length>150||typeof v!=='string'||v.length>10000)fail(400,'Invalid form answer.');return d;}
async function turnstile(request,env,token){
 if(!env.TURNSTILE_SECRET||!env.TURNSTILE_SITE_KEY)fail(503,'Enquiry protection is not configured.');
 if(typeof token!=='string'||!token||token.length>2048)fail(400,'Complete the security check.');
 const r=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:new URLSearchParams({secret:env.TURNSTILE_SECRET,response:token})});
 if(!r.ok)fail(503,'Security check unavailable.');const v=await r.json();
 if(!v.success||(env.TURNSTILE_TEST_MODE!=='true'&&v.hostname!==new URL(request.url).hostname))fail(400,'Security check expired. Try again.');
}
async function notify(env,db,id,details){
 if(env.FORM_NOTIFICATIONS!=='true')return;let state='failed';
 try{const r=await fetch('https://formspree.io/f/xkolebrp',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({...details,'Order Reference':id}),signal:AbortSignal.timeout(10000)});if(r.ok&&(await r.json()).ok)state='sent';}catch{}
 await q(db,'UPDATE orders SET notification=? WHERE id=?',state,id).run();
}
async function createPublic(ctx){
 const {request,env}=ctx,db=env.DB,b=await body(request);
 if(!validToken(b.token)||typeof b.submissionId!=='string'||!/^[-a-f0-9]{36}$/.test(b.submissionId))fail(400,'Invalid submission identifier.');
 const tokenHash=await hash(b.token),prior=await q(db,'SELECT id,token_hash FROM orders WHERE submission_id=?',b.submissionId).first();
 if(prior){if(prior.token_hash!==tokenHash)fail(409,'Submission conflict.');return json({id:prior.id});}
 if(b.termsAccepted!==true||!['Kit builder','Sports enquiry'].includes(b.source))fail(400,'Accept the terms and check the form.');
 const d=detailsOf(b),name=clean(d.Name,200),email=clean(d.Email,254);
 if(name.length<3||!/^\S+@\S+\.\S+$/.test(email))fail(400,'Enter a valid name and email.');
 await turnstile(request,env,b.turnstileToken);
 const id=newId(),title=clean(d['Sport Category']||d['Item 1 — Product']||b.source,200);
 try{await db.batch([q(db,'INSERT INTO orders(id,submission_id,token_hash,source,customer_name,email,phone,title,details_json) VALUES(?,?,?,?,?,?,?,?,?)',id,b.submissionId,tokenHash,b.source,name,email,clean(d.Phone,100),title,JSON.stringify(d)),event(db,id,'Customer','Created','Enquiry received',1)]);}
 catch(err){const existing=await q(db,'SELECT id,token_hash FROM orders WHERE submission_id=?',b.submissionId).first();if(existing?.token_hash===tokenHash)return json({id:existing.id});throw err;}
 ctx.waitUntil(notify(env,db,id,d).catch(()=>{}));return json({id},201);
}
async function detail(env,o,admin){
 const db=env.DB,events=await q(db,'SELECT id,actor,kind,body,created_at FROM events WHERE order_id=? '+(admin?'':'AND visible=1 ')+'ORDER BY id DESC LIMIT 500',o.id).all(),attachments=await q(db,'SELECT id,name,mime,bytes,created_at FROM attachments WHERE order_id=? ORDER BY created_at',o.id).all();
 return json({order:admin?adminView(o):publicView(o),events:events.results.reverse(),attachments:attachments.results,uploadsEnabled:!!env.ARTWORK});
}
async function upload(ctx,o,actor){
 const {env,request}=ctx,db=env.DB;if(!env.ARTWORK)fail(503,'Artwork storage is not configured.');if(FINISHED.includes(o.status))fail(409,'Order closed.');
 const mime=request.headers.get('content-type');if(!['image/png','image/jpeg','application/pdf'].includes(mime))fail(415,'Upload PNG, JPEG or PDF.');
 const name=clean(request.headers.get('x-file-name'),150).replace(/[^\w. ()-]/g,'_')||'artwork',data=await bytes(request,5*1024*1024);
 const signature=mime==='image/png'?[137,80,78,71,13,10,26,10]:mime==='image/jpeg'?[255,216,255]:[37,80,68,70,45];
 if(!signature.every((n,i)=>data[i]===n))fail(415,'File does not match its declared format.');
 const uploadId=request.headers.get('x-upload-id');
 if(uploadId&&!/^[a-f0-9-]{36}$/.test(uploadId))fail(400,'Invalid upload identifier.');
 if(uploadId){const previous=await q(db,'SELECT id FROM attachments WHERE order_id=? AND upload_id=?',o.id,uploadId).first();if(previous){if(await env.ARTWORK.get(o.id+'/'+previous.id))return json({id:previous.id});fail(409,'Upload is still being saved. Try again shortly.');}}
 const id=randomHex(16),key=o.id+'/'+id,reserved=await q(db,'INSERT INTO attachments(id,order_id,name,mime,bytes,upload_id) SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM attachments WHERE order_id=?)<10',id,o.id,name,mime,data.length,uploadId||null,o.id).run();
 if(!reserved.meta.changes)fail(409,'Maximum 10 files per order.');
 try{await env.ARTWORK.put(key,data);await db.batch([event(db,o.id,actor,'Artwork','Uploaded '+name,1),q(db,"UPDATE orders SET updated_at="+now+",version=version+1 WHERE id=?",o.id)]);}
 catch(err){await env.ARTWORK.delete(key).catch(()=>{});await q(db,'DELETE FROM attachments WHERE id=?',id).run();throw err;}
 return json({id},201);
}
async function download(env,o,id){
 if(!env.ARTWORK||!/^[a-f0-9]{32}$/.test(id))fail(404,'File not found.');
 const f=await q(env.DB,'SELECT * FROM attachments WHERE id=? AND order_id=?',id,o.id).first();if(!f)fail(404,'File not found.');
 const object=await env.ARTWORK.get(o.id+'/'+id);if(!object)fail(404,'File not found.');
 return new Response(object.body,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="'+f.name+'"','Content-Security-Policy':"default-src 'none'; sandbox"}});
}
async function update(db,o,b,actor){
 if(b.version!==o.version)fail(409,'Order changed. Refresh before saving.');
 if(!STAGES.includes(b.status)||typeof b.deposit_paid!=='boolean')fail(400,'Invalid stage or deposit.');
 const money=(v,nullable=false)=>{if(nullable&&v===null)return null;if(!Number.isInteger(v)||v<0||v>100000000)fail(400,'Invalid amount.');return v;};
 const quote=money(b.quote_pence,true),deposit=money(b.deposit_pence),due=clean(b.due_date,10),additional=money(b.additional_paid_pence??o.additional_paid_pence),followUp=clean(b.follow_up_date??o.follow_up_date,10),action=clean(b.action_needed??o.action_needed,500);
 if(DEPOSIT_REQUIRED.includes(b.status)&&!b.deposit_paid&&deposit>0)fail(400,'Record deposit as paid or set to zero if waived before progressing.');
 if([due,followUp].some(d=>d&&(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||new Date(d).toISOString().slice(0,10)!==d)))fail(400,'Invalid date.');
 if(b.status==='Quote sent'&&o.published_quote_pence==null)fail(400,'Publish the actual quote before marking it as sent.');
 if(o.deposit_paid&&b.deposit_paid&&deposit!==o.deposit_pence)fail(400,'Mark the deposit unpaid before changing the recorded paid amount.');
 const result=await q(db,"UPDATE orders SET status=?,deposit_paid=?,quote_pence=?,deposit_pence=?,due_date=?,tracking=?,notes=?,additional_paid_pence=?,action_needed=?,follow_up_date=?,version=version+1,updated_at="+now+" WHERE id=? AND version=?",b.status,+b.deposit_paid,quote,deposit,due,clean(b.tracking,500),clean(b.notes,10000),additional,action,followUp,o.id,o.version).run();
 if(!result.meta.changes)fail(409,'Order changed. Refresh before saving.');
 await event(db,o.id,actor,'Updated','Order details updated').run();return json({order:adminView(await get(db,o.id))});
}
async function publishQuote(db,o,request){
 const b=await body(request);
 if(FINISHED.includes(o.status))fail(409,'Order closed.');
 if(b.version!==o.version)fail(409,'Order changed. Refresh before publishing.');
 if(o.quote_pence==null)fail(400,'Save an actual quote first.');
 if(o.published_quote_pence===o.quote_pence)fail(409,'This quote has already been published.');
 const stage=['New enquiry','Awaiting information','Quote sent','Awaiting deposit'].includes(o.status)?'Quote sent':o.status;
 const result=await q(db,"UPDATE orders SET published_quote_pence=quote_pence,quote_revision=quote_revision+1,quote_accepted_revision=NULL,status=?,version=version+1,updated_at="+now+" WHERE id=? AND version=?",stage,o.id,o.version).run();
 if(!result.meta.changes)fail(409,'Order changed. Refresh before publishing.');
 return json({ok:true});
}
async function acceptQuote(db,o,request){
 const b=await body(request);
 if(FINISHED.includes(o.status)||o.published_quote_pence==null||b.revision!==o.quote_revision)fail(409,'This quote is no longer available. Refresh the order.');
 if(o.quote_accepted_revision===o.quote_revision)return json({ok:true});
 const result=await q(db,"UPDATE orders SET quote_accepted_revision=quote_revision,version=version+1,updated_at="+now+" WHERE id=? AND quote_revision=? AND version=?",o.id,b.revision,o.version).run();
 if(!result.meta.changes)fail(409,'Order changed. Refresh before accepting.');
 return json({ok:true});
}
async function message(db,o,request,actor){
 if(actor==='Customer'&&FINISHED.includes(o.status))fail(409,'Order closed.');
 const b=await body(request),m=clean(b.message,5000);if(!m)fail(400,'Enter a message.');
 if(actor==='Customer'){const n=await q(db,"SELECT COUNT(*) AS count FROM events WHERE order_id=? AND actor='Customer' AND kind='Message' AND created_at>strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 hour')",o.id).first();if(n.count>=20)fail(429,'Too many messages. Try later.');}
 await db.batch([event(db,o.id,actor,'Message',m,1),q(db,"UPDATE orders SET updated_at="+now+",version=version+1 WHERE id=?",o.id)]);return json({ok:true});
}
export async function onRequest(ctx){
 const {request,env}=ctx,url=new URL(request.url),p=url.pathname.split('/').filter(Boolean).slice(1),m=request.method;
 try{
  if(m!=='GET'&&request.headers.get('Origin')!==url.origin)fail(403,'Invalid request origin.');
  const enabled=env.ORDER_SYSTEM_ENABLED==='true';
  if(p[0]==='config'&&p.length===1&&m==='GET'){if(enabled&&(!env.DB||!env.TURNSTILE_SITE_KEY||!env.TURNSTILE_SECRET))fail(503,'Order service configuration incomplete.');return json({enabled,siteKey:enabled?env.TURNSTILE_SITE_KEY:null,uploadsEnabled:enabled&&!!env.ARTWORK});}
  if(!enabled||!env.DB)fail(503,'Order management is not configured.');
  const db=env.DB;
  if(p[0]==='enquiries'&&p.length===1&&m==='POST')return await createPublic(ctx);
  if(p[0]==='admin'){
   if(p[1]==='auth'&&p.length===3){
    if(p[2]==='status'&&m==='GET')return json({...await authStatus(env),siteKey:env.TURNSTILE_SITE_KEY||null});
    if(p[2]==='logout'&&m==='POST'){await logoutAdmin(request,env);return json({ok:true},200,{'Set-Cookie':clearCookie()});}
    if(m==='POST'&&['setup','login','password'].includes(p[2])){
     const b=await body(request),challenge=()=>turnstile(request,env,b.turnstileToken);
     if(p[2]==='setup')return json(await setupAdmin(request,env,b,challenge),201);
     if(p[2]==='login'){const result=await loginAdmin(request,env,b,challenge);return json({username:result.username},200,{'Set-Cookie':result.setCookie});}
     await changeAdminPassword(request,env,b,challenge);return json({ok:true},200,{'Set-Cookie':clearCookie()});
    }
    fail(404,'Not found.');
   }
   const actor=await adminIdentity(request,env);if(!actor)fail(401,'Please sign in to the dashboard.');
   if(p[1]==='me'&&p.length===2&&m==='GET')return json({username:actor,publicOrigin:env.PUBLIC_ORDER_ORIGIN||url.origin});
   if(p[1]!=='orders')fail(404,'Not found.');
   if(p.length===2&&m==='GET'){
    const page=Math.max(0,Math.min(10000,parseInt(url.searchParams.get('page')||'0',10)||0)),search=clean(url.searchParams.get('q'),200),status=clean(url.searchParams.get('status'),50);
    const unread="EXISTS(SELECT 1 FROM events e WHERE e.order_id=orders.id AND e.id>orders.last_seen_event_id AND e.actor='Customer' AND e.kind IN ('Message','Artwork','Quote accepted'))";
    const active="status NOT IN ('Completed','Cancelled')";
    const due="follow_up_date<>'' AND follow_up_date<=date('now')";
    const rows=await q(db,"SELECT id,customer_name,title,source,status,deposit_paid,quote_pence,published_quote_pence,due_date,follow_up_date,action_needed,notification,updated_at,("+unread+") AS unread FROM orders WHERE (?='' OR status=? OR (?='__active' AND "+active+") OR (?='__followup' AND "+active+" AND "+due+") OR (?='__unread' AND "+unread+") OR (?='__deadline' AND "+active+" AND due_date<>'' AND due_date<=date('now','+7 days'))) AND (?='' OR instr(lower(customer_name||' '||email||' '||title||' '||id),lower(?))>0) ORDER BY updated_at DESC LIMIT 51 OFFSET ?",status,status,status,status,status,status,search,search,page*50).all();
    const stats=await db.prepare('SELECT status,COUNT(*) AS count FROM orders GROUP BY status').all();
    const attention=await db.prepare("SELECT COALESCE(SUM(CASE WHEN "+active+" AND "+due+" THEN 1 ELSE 0 END),0) AS followups,COALESCE(SUM(CASE WHEN "+unread+" THEN 1 ELSE 0 END),0) AS unread,COALESCE(SUM(CASE WHEN "+active+" AND due_date<>'' AND due_date<=date('now','+7 days') THEN 1 ELSE 0 END),0) AS deadlines FROM orders").first();
    return json({orders:rows.results.slice(0,50),more:rows.results.length>50,stats:stats.results,attention});
   }
   if(p.length===2&&m==='POST'){
    const b=await body(request),name=clean(b.name,200),title=clean(b.title,200),email=clean(b.email,254),phone=clean(b.phone,100);
    if(!name||!title||(email&&!/^\S+@\S+\.\S+$/.test(email)))fail(400,'Enter a customer, description and valid email if supplied.');
    const id=newId(),token=randomHex(),d={Name:name,Email:email,Phone:phone,Description:clean(b.description,10000)};
    await db.batch([q(db,'INSERT INTO orders(id,token_hash,source,customer_name,email,phone,title,details_json) VALUES(?,?,?,?,?,?,?,?)',id,await hash(token),'Manual',name,email,phone,title,JSON.stringify(d)),event(db,id,actor,'Created','Enquiry received',1)]);return json({id,token},201);
   }
   if(!validReference(p[2]))fail(404,'Order not found.');const o=await get(db,p[2]);if(!o)fail(404,'Order not found.');
   if(p.length===3&&m==='GET')return await detail(env,o,true);
   if(p.length===3&&m==='PATCH')return await update(db,o,await body(request),actor);
   if(p[3]==='publish-quote'&&p.length===4&&m==='POST')return await publishQuote(db,o,request);
   if(p[3]==='read'&&p.length===4&&m==='POST'){
    const b=await body(request);
    if(!Number.isSafeInteger(b.eventId)||b.eventId<0)fail(400,'Invalid activity marker.');
    const latest=await q(db,'SELECT COALESCE(MAX(id),0) AS id FROM events WHERE order_id=?',o.id).first();
    if(b.eventId>latest.id)fail(400,'Invalid activity marker.');
    await q(db,'UPDATE orders SET last_seen_event_id=MAX(last_seen_event_id,?) WHERE id=?',b.eventId,o.id).run();return json({ok:true});
   }
   if(p[3]==='link'&&p.length===4&&m==='POST'){
    const token=randomHex();await db.batch([q(db,'UPDATE orders SET token_hash=? WHERE id=?',await hash(token),o.id),event(db,o.id,actor,'Link','Customer access link replaced')]);return json({id:o.id,token});
   }
   if(p[3]==='message'&&p.length===4&&m==='POST')return await message(db,o,request,'Off Streets On Sports');
   if(p[3]==='files'&&p.length===4&&m==='POST')return await upload(ctx,o,'Off Streets On Sports');
   if(p[3]==='files'&&p.length===5&&m==='GET')return await download(env,o,p[4]);
  }
  if(p[0]==='orders'&&validReference(p[1])){
   const token=(request.headers.get('Authorization')||'').replace(/^Bearer /,'');if(!validToken(token))fail(404,'Order link is invalid.');
   const o=await get(db,p[1]);if(!o||o.token_hash!==await hash(token))fail(404,'Order link is invalid or has been replaced.');
   if(p.length===2&&m==='GET')return await detail(env,o,false);
   if(p[2]==='accept-quote'&&p.length===3&&m==='POST')return await acceptQuote(db,o,request);
   if(p[2]==='message'&&p.length===3&&m==='POST')return await message(db,o,request,'Customer');
   if(p[2]==='files'&&p.length===3&&m==='POST')return await upload(ctx,o,'Customer');
   if(p[2]==='files'&&p.length===4&&m==='GET')return await download(env,o,p[3]);
  }
  fail(404,'Not found.');
 }catch(e){return (e instanceof Problem||e instanceof AuthError)?json({error:e.message},e.status):json({error:'Order service temporarily unavailable. Please try again.'},503);}
}
