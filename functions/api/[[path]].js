import {adminIdentity,authStatus,setupAdmin,loginAdmin,logoutAdmin,changeAdminPassword,recoverAdmin,mfaStatus,beginMfa,enableMfa,disableMfa,clearCookie,AuthError} from '../_lib/access.js';
import {STAGES,FINISHED,DEPOSIT_REQUIRED,validReference,validToken,randomHex} from '../../src/orderWorkflow.js';
import {INVOICE_FIELDS,SETTINGS_FIELDS,fieldError} from '../../src/invoiceValidation.js';
import {DEFAULT_CATALOGUE,validateCatalogue,productOf,estimatePence,estimateLabel} from '../../src/catalogue.js';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const json=(data,status=200,extra={})=>Response.json(data,{status,headers:{...headers,...extra}});
class Problem extends Error{constructor(status,message){super(message);this.status=status;}}
const fail=(status,message)=>{throw new Problem(status,message);};
const clean=(v,max=2000)=>typeof v==='string'?v.trim().slice(0,max):'';
const hash=async v=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))),b=>b.toString(16).padStart(2,'0')).join('');
const newId=()=> 'OSS-'+randomHex(8).toUpperCase();
const validDate=d=>!d||(/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d);
const money=(v,nullable=false)=>{if(nullable&&v===null)return null;if(!Number.isInteger(v)||v<0||v>100000000)fail(400,'Invalid amount.');return v;};
const quoteWarning=o=>o.quote_pence>=1000000||(o.published_quote_pence>0&&Math.abs(o.quote_pence-o.published_quote_pence)>=50000&&(o.quote_pence>=o.published_quote_pence*3||o.quote_pence<=o.published_quote_pence/3));
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const event=(db,id,actor,kind,body,visible=0)=>q(db,'INSERT INTO events(order_id,actor,kind,body,visible) VALUES(?,?,?,?,?)',id,actor,kind,body,visible);
const get=(db,id)=>q(db,'SELECT * FROM orders WHERE id=?',id).first();
const now="strftime('%Y-%m-%dT%H:%M:%fZ','now')";
function adminView(o){const {token_hash,submission_id,details_json,...rest}=o;return {...rest,details:JSON.parse(details_json)};}
function publicView(o){const {id,title,customer_name,status,deposit_paid,deposit_pence,published_quote_pence,quote_revision,quote_accepted_revision,additional_paid_pence,due_date,event_date,tracking,updated_at}=o;return {id,title,customer_name,status,deposit_paid,deposit_pence,published_quote_pence,quote_revision,quote_accepted_revision,additional_paid_pence,due_date,event_date,tracking,updated_at,details:JSON.parse(o.details_json)};}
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
async function notify(env,db,id){
 if(env.ORDER_EMAIL_NOTIFICATIONS!=='true')return;
 let state='failed';
 try{
  if(!env.RESEND_API_KEY||!env.ORDER_EMAIL_FROM||!env.ORDER_EMAIL_TO||!env.ADMIN_ORIGIN)throw Error('Incomplete email settings');
  const url=new URL(env.ADMIN_ORIGIN);if(url.protocol!=='https:'||url.origin!==env.ADMIN_ORIGIN)throw Error('Invalid admin origin');
  const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json','Idempotency-Key':'oss-new-'+id},body:JSON.stringify({from:env.ORDER_EMAIL_FROM,to:[env.ORDER_EMAIL_TO],subject:'New Off Streets On Sports enquiry – '+id,text:'A new website enquiry has been saved.\nReference: '+id+'\nSign in to manage it: '+url.origin+'/admin?order='+encodeURIComponent(id)+'\nNo customer data is included in this notification.'}),signal:AbortSignal.timeout(10000)});
  if(r.ok)state='sent';
 }catch{}
 await q(db,'UPDATE orders SET notification=? WHERE id=?',state,id).run();
}
async function catalogueState(db){
 const row=await db.prepare('SELECT * FROM catalogue_config WHERE id=1').first();
 if(!row)fail(503,'Catalogue is not configured.');
 const published=row.published_json?JSON.parse(row.published_json):DEFAULT_CATALOGUE;
 return {version:row.version,revision:row.revision,published,draft:row.draft_json?JSON.parse(row.draft_json):published};
}
async function changeCatalogue(db,b,actor,publish=false){
 const state=await catalogueState(db);if(b.version!==state.version)fail(409,'Catalogue changed. Reload before saving.');
 const config=publish?state.draft:b.catalogue,validation=validateCatalogue(config);if(validation)fail(400,validation);
 const data=JSON.stringify(config);if(data.length>100000)fail(400,'Catalogue is too large.');
 if(publish){
  const results=await db.batch([q(db,'INSERT INTO catalogue_history(revision,snapshot_json,actor) SELECT revision+1,?,? FROM catalogue_config WHERE id=1 AND version=?',data,actor,state.version),q(db,'UPDATE catalogue_config SET published_json=?,draft_json=?,version=version+1,revision=revision+1 WHERE id=1 AND version=?',data,data,state.version)]);
  if(!results[1].meta.changes)fail(409,'Catalogue changed. Reload.');
 }else{
  const r=await q(db,'UPDATE catalogue_config SET draft_json=?,version=version+1 WHERE id=1 AND version=?',data,state.version).run();if(!r.meta.changes)fail(409,'Catalogue changed. Reload.');
 }
 return json(await catalogueState(db));
}
function checkCatalogueSubmission(state,b,d){
 if(b.catalogueRevision!==state.revision)fail(409,'The product catalogue has changed. Refresh the page and review your enquiry.');
 const c=state.published;
 if(b.source==='Kit builder'){
  if(!Array.isArray(b.items)||!b.items.length||b.items.length>20)fail(400,'Choose between 1 and 20 products.');
  for(const key of Object.keys(d))if(key==='Estimated Total'||key==='Note'||/^Item \d+ — (Product|Estimate)$/.test(key))delete d[key];
  let total=0,unknown=false;
  b.items.forEach((item,i)=>{
   if(!item||typeof item.garmentType!=='string')fail(400,'Invalid product.');
   const p=productOf(c,item.garmentType);
   if(!p||!Number.isSafeInteger(item.quantity)||item.quantity<p.minQty||item.quantity>10000)fail(400,'Invalid product or quantity. Review your selection.');
   const price=estimatePence(c,item);unknown||=price==null;total+=price??0;
   const key='Item '+(i+1);d[key+' — Product']=item.quantity+'x '+p.name;d[key+' — Estimate']=estimateLabel(price);
  });
  d['Estimated Total']=total>0?estimateLabel(total):'Price on enquiry';
  if(unknown)d.Note='Some items are priced on enquiry and not included in the total above.';
 }else{
  const list=Object.hasOwn(c.sports,d['Sport Category'])?c.sports[d['Sport Category']]:null;
  if(!list)fail(400,'Invalid sport category.');
  for(const f of list){const v=d[f.label]||'';if(f.required&&!v.trim())fail(400,'Complete '+f.label+'.');if(f.type==='select'&&v&&!f.options.includes(v))fail(400,'Select a valid option for '+f.label+'.');}
  delete d['Estimated Total'];delete d.Note;
 }
 d['Catalogue Revision']=String(state.revision);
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
 checkCatalogueSubmission(await catalogueState(db),b,d);
 const id=newId(),title=clean(d['Sport Category']||d['Item 1 — Product']||b.source,200);
 try{await db.batch([q(db,'INSERT INTO orders(id,submission_id,token_hash,source,customer_name,email,phone,title,details_json,deposit_pence) VALUES(?,?,?,?,?,?,?,?,?,COALESCE((SELECT default_deposit_pence FROM business_settings WHERE id=1),0))',id,b.submissionId,tokenHash,b.source,name,email,clean(d.Phone,100),title,JSON.stringify(d)),event(db,id,'Customer','Created','Enquiry received',1)]);}
 catch(err){const existing=await q(db,'SELECT id,token_hash FROM orders WHERE submission_id=?',b.submissionId).first();if(existing?.token_hash===tokenHash)return json({id:existing.id});throw err;}
 ctx.waitUntil(notify(env,db,id).catch(()=>{}));return json({id},201);
}
async function settings(db){return await db.prepare('SELECT * FROM business_settings WHERE id=1').first();}
async function saveSettings(db,b){
 const current=await settings(db);if(b.version!==current.version)fail(409,'Settings changed. Reload before saving.');
 if(!['unknown','non-vat','vat'].includes(b.vat_status))fail(400,'Select a VAT status.');
 const validation=fieldError(b,SETTINGS_FIELDS);if(validation)fail(400,validation);
 const deposit=money(b.default_deposit_pence,true);
 const r=await q(db,'UPDATE business_settings SET seller_name=?,seller_address=?,seller_contact=?,vat_status=?,payment_details=?,payment_terms=?,default_deposit_pence=?,version=version+1 WHERE id=1 AND version=?',clean(b.seller_name,500),clean(b.seller_address,1000),clean(b.seller_contact,500),b.vat_status,clean(b.payment_details,1000),clean(b.payment_terms,2000),deposit,b.version).run();
 if(!r.meta.changes)fail(409,'Settings changed. Reload before saving.');return json(await settings(db));
}
async function detail(env,o,admin){
 const db=env.DB,events=await q(db,'SELECT id,actor,kind,body,created_at FROM events WHERE order_id=? '+(admin?'':'AND visible=1 ')+'ORDER BY id DESC LIMIT 500',o.id).all(),attachments=await q(db,'SELECT id,name,mime,bytes,created_at,review_state FROM attachments WHERE order_id=? '+(admin?'':'AND review_state<>\'rejected\' ')+'ORDER BY created_at',o.id).all();
 const proofs=await q(db,'SELECT p.revision,p.attachment_id,p.approved_at,p.created_at,a.name FROM design_proofs p JOIN attachments a ON a.id=p.attachment_id AND a.order_id=p.order_id WHERE p.order_id=? ORDER BY p.revision DESC',o.id).all();
 const invoice=admin?await q(db,'SELECT * FROM invoices WHERE order_id=?',o.id).first():null;
 return json({order:admin?adminView(o):publicView(o),events:events.results.reverse(),attachments:attachments.results,proofs:proofs.results,uploadsEnabled:!!env.ARTWORK,testDeleteEnabled:admin&&env.TEST_ORDER_DELETE_ENABLED==='true',invoice,invoiceEnabled:admin&&env.NON_VAT_INVOICES_ENABLED==='true',businessSettings:admin?await settings(db):null});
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
 const id=randomHex(16),key=o.id+'/'+id;let reserved;
 try{reserved=await q(db,'INSERT INTO attachments(id,order_id,name,mime,bytes,upload_id) SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM attachments WHERE order_id=?)<10',id,o.id,name,mime,data.length,uploadId||null,o.id).run();}catch(e){if(String(e).includes('ARTWORK_CAPACITY'))fail(409,'Artwork storage limit reached. Contact Off Streets On Sports.');throw e;}
 if(!reserved.meta.changes)fail(409,'Maximum 10 files per order.');
 try{await env.ARTWORK.put(key,data);await db.batch([event(db,o.id,actor,'Artwork','Uploaded '+name,1),q(db,"UPDATE orders SET updated_at="+now+",version=version+1 WHERE id=?",o.id)]);}
 catch(err){await env.ARTWORK.delete(key).catch(()=>{});await q(db,'DELETE FROM attachments WHERE id=?',id).run();throw err;}
 return json({id},201);
}
async function download(env,o,id,admin=false){
 if(!env.ARTWORK||!/^[a-f0-9]{32}$/.test(id))fail(404,'File not found.');
 const f=await q(env.DB,'SELECT * FROM attachments WHERE id=? AND order_id=?',id,o.id).first();if(!f)fail(404,'File not found.');
 if(f.review_state==='rejected'||(!admin&&f.review_state!=='released'))fail(403,'File is not released. Contact Off Streets On Sports.');
 const object=await env.ARTWORK.get(o.id+'/'+id);if(!object)fail(404,'File not found.');
 return new Response(object.body,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Disposition':'attachment; filename="'+f.name+'"','Content-Security-Policy':"default-src 'none'; sandbox"}});
}
async function reviewArtwork(ctx,o,id,actor){
 const {env,request}=ctx,db=env.DB,b=await body(request);
 if(!['released','rejected'].includes(b.state)||b.scanned!==true)fail(400,'Confirm the file has been checked using your approved security process.');
 if(!validReference(o.id)||!/^[a-f0-9]{32}$/.test(id))fail(404,'File not found.');
 const f=await q(db,'SELECT * FROM attachments WHERE order_id=? AND id=?',o.id,id).first();
 if(!f||f.review_state!=='pending')fail(409,'Only pending files can be reviewed.');
 if(!env.ARTWORK||!await env.ARTWORK.get(o.id+'/'+id))fail(404,'File not found.');
 const r=await q(db,"UPDATE attachments SET review_state=?,reviewed_at="+now+" WHERE order_id=? AND id=? AND review_state='pending'",b.state,o.id,id).run();
 if(!r.meta.changes)fail(409,'File review changed. Refresh the order.');
 await event(db,o.id,actor,'Artwork review',f.name+' · '+b.state,0).run();return json({ok:true});
}
async function update(db,o,b,actor){
 if(b.version!==o.version)fail(409,'Order changed. Refresh before saving.');
 if(!STAGES.includes(b.status)||typeof b.deposit_paid!=='boolean')fail(400,'Invalid stage or deposit.');
 const quote=money(b.quote_pence,true),deposit=money(b.deposit_pence),due=clean(b.due_date,10),additional=money(b.additional_paid_pence??o.additional_paid_pence),followUp=clean(b.follow_up_date??o.follow_up_date,10),action=clean(b.action_needed??o.action_needed,500);
 if(DEPOSIT_REQUIRED.includes(b.status)&&!b.deposit_paid&&deposit>0)fail(400,'Record deposit as paid or set to zero if waived before progressing.');
 const eventDate=clean(b.event_date??o.event_date,10),supplierCost=money(b.supplier_cost_pence===undefined?o.supplier_cost_pence:b.supplier_cost_pence,true);
 if(![due,followUp,eventDate].every(validDate))fail(400,'Invalid date.');
 if(['Ordered / In production','Ready to dispatch','Dispatched','Completed'].includes(b.status)){const proof=await q(db,'SELECT approved_at FROM design_proofs WHERE order_id=? ORDER BY revision DESC LIMIT 1',o.id).first();if(proof&&!proof.approved_at)fail(400,'The latest design proof must be approved before production.');}
 if(b.status==='Quote sent'&&o.published_quote_pence==null)fail(400,'Publish the actual quote before marking it as sent.');
 if(o.deposit_paid&&b.deposit_paid&&deposit!==o.deposit_pence)fail(400,'Mark the deposit unpaid before changing the recorded paid amount.');
 const result=await q(db,"UPDATE orders SET status=?,deposit_paid=?,quote_pence=?,deposit_pence=?,due_date=?,tracking=?,notes=?,additional_paid_pence=?,action_needed=?,follow_up_date=?,supplier_name=?,supplier_reference=?,supplier_cost_pence=?,event_date=?,version=version+1,updated_at="+now+" WHERE id=? AND version=?",b.status,+b.deposit_paid,quote,deposit,due,clean(b.tracking,500),clean(b.notes,10000),additional,action,followUp,clean(b.supplier_name??o.supplier_name,200),clean(b.supplier_reference??o.supplier_reference,200),supplierCost,eventDate,o.id,o.version).run();
 if(!result.meta.changes)fail(409,'Order changed. Refresh before saving.');
 await event(db,o.id,actor,'Updated','Order details updated').run();return json({order:adminView(await get(db,o.id))});
}
async function publishQuote(db,o,request){
 const b=await body(request);
 if(FINISHED.includes(o.status))fail(409,'Order closed.');
 if(b.version!==o.version)fail(409,'Order changed. Refresh before publishing.');
 if(o.quote_pence==null)fail(400,'Save an actual quote first.');
 if(o.published_quote_pence===o.quote_pence)fail(409,'This quote has already been published.');
 if(await q(db,'SELECT id FROM invoices WHERE order_id=?',o.id).first())fail(409,'An invoice has been issued. Use a separate invoice correction process before revising the price.');
 if(quoteWarning(o)&&b.confirmAmount!==o.quote_pence)fail(400,'Unusually large quote or price change. Confirm the exact amount before publishing.');
 const stage=['New enquiry','Awaiting information','Quote sent','Awaiting deposit'].includes(o.status)?'Quote sent':o.status;
 const result=await q(db,"UPDATE orders SET published_quote_pence=quote_pence,quote_revision=quote_revision+1,quote_accepted_revision=NULL,status=?,version=version+1,updated_at="+now+" WHERE id=? AND version=? AND NOT EXISTS(SELECT 1 FROM invoices WHERE order_id=orders.id)",stage,o.id,o.version).run();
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
async function publishProof(ctx,o,actor){
 const {env,request}=ctx,db=env.DB,b=await body(request);
 if(!env.ARTWORK)fail(503,'Artwork storage is not configured.');
 if(!['Designing','Awaiting approval'].includes(o.status))fail(409,'Move the order to Designing or Awaiting approval first.');
 if(b.version!==o.version)fail(409,'Order changed. Refresh before publishing.');
 const file=await q(db,'SELECT id,name,review_state FROM attachments WHERE order_id=? AND id=?',o.id,clean(b.attachmentId,32)).first();
 if(!file||!await env.ARTWORK.get(o.id+'/'+file.id))fail(404,'Artwork file not found.');
 if(file.review_state!=='released')fail(409,'Complete the artwork security review before publishing.');
 // Version guard on insert and order update; the D1 batch is atomic.
 const result=await db.batch([
 q(db,'INSERT INTO design_proofs(order_id,revision,attachment_id) SELECT id,(SELECT COALESCE(MAX(revision),0)+1 FROM design_proofs WHERE order_id=orders.id),? FROM orders WHERE id=? AND version=?',file.id,o.id,o.version),
 q(db,"UPDATE orders SET status='Awaiting approval',version=version+1,updated_at="+now+" WHERE id=? AND version=?",o.id,o.version)
 ]);
 if(!result[0].meta.changes)fail(409,'Order changed. Refresh before publishing.');
 return json({ok:true});
}
async function approveProof(db,o,request){
 const b=await body(request);
 if(o.status!=='Awaiting approval')fail(409,'Design approval is not currently open.');
 const latest=await q(db,'SELECT p.*,a.review_state FROM design_proofs p JOIN attachments a ON a.id=p.attachment_id AND a.order_id=p.order_id WHERE p.order_id=? ORDER BY p.revision DESC LIMIT 1',o.id).first();
 if(!latest||b.revision!==latest.revision)fail(409,'This proof has been replaced. Refresh the order.');
 if(latest.review_state!=='released')fail(409,'The proof is awaiting a security review. Please try again after it is released.');
 if(latest.approved_at)return json({ok:true});
 const result=await q(db,"UPDATE design_proofs SET approved_at="+now+" WHERE order_id=? AND revision=? AND approved_at IS NULL AND revision=(SELECT MAX(revision) FROM design_proofs WHERE order_id=?) AND EXISTS(SELECT 1 FROM orders WHERE id=? AND status='Awaiting approval')",o.id,b.revision,o.id,o.id).run();
 if(!result.meta.changes)fail(409,'Proof changed. Refresh the order.');
 return json({ok:true});
}
async function issueInvoice(ctx,o){
 const {env,request}=ctx,db=env.DB,b=await body(request);
 if(env.NON_VAT_INVOICES_ENABLED!=='true')fail(403,'Non-VAT invoices have not been enabled.');
 if(b.nonVat!==true||b.version!==o.version)fail(409,'Confirm non-VAT status and refresh the order.');
 if(!['Dispatched','Completed'].includes(o.status)||o.published_quote_pence==null||o.quote_accepted_revision!==o.quote_revision)fail(400,'A supplied order with an accepted published quote is required.');
 const validation=fieldError(b,INVOICE_FIELDS,true);if(validation)fail(400,validation);
 const fields=Object.keys(INVOICE_FIELDS);
 const v=Object.fromEntries(fields.map(k=>[k,b[k].trim()]));
 const today=new Date().toISOString().slice(0,10);
 if(fields.some(k=>!v[k])||!validDate(v.supplyDate)||v.supplyDate>today)fail(400,'Complete all invoice details and enter the actual supply date.');
 const existing=await q(db,'SELECT id FROM invoices WHERE order_id=?',o.id).first();if(existing)fail(409,'An invoice already exists. Use a separate correction process if necessary.');
 const result=await q(db,"INSERT INTO invoices(order_id,quote_revision,seller_name,seller_address,seller_contact,buyer_name,buyer_address,description,supply_date,issue_date,total_pence,paid_pence) SELECT id,quote_revision,?,?,?,?,?,?,?,?,published_quote_pence,CASE WHEN deposit_paid=1 THEN deposit_pence ELSE 0 END+additional_paid_pence FROM orders WHERE id=? AND version=?",v.sellerName,v.sellerAddress,v.sellerContact,v.buyerName,v.buyerAddress,v.description,v.supplyDate,today,o.id,o.version).run();
 if(!result.meta.changes)fail(409,'Order changed. Refresh before issuing.');
 return json({invoice:await q(db,'SELECT * FROM invoices WHERE order_id=?',o.id).first()},201);
}
async function duplicateOrder(db,o,actor){
 const id=newId(),token=randomHex(),details=JSON.parse(o.details_json);
 for(const key of Object.keys(details))if(key==='Estimated Total'||key==='Note'||key.endsWith(' — Estimate'))delete details[key];
 await db.batch([q(db,'INSERT INTO orders(id,token_hash,source,customer_name,email,phone,title,details_json,deposit_pence) VALUES(?,?,?,?,?,?,?,?,COALESCE((SELECT default_deposit_pence FROM business_settings WHERE id=1),0))',id,await hash(token),'Repeat order',o.customer_name,o.email,o.phone,o.title,JSON.stringify(details)),event(db,id,actor,'Created','Repeat enquiry created from '+o.id)]);
 return json({id,token},201);
}
const csvCell=value=>{let s=String(value??'');if(/^[\s\u0000-\u001f]*[=+@-]/.test(s)||/^[\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
async function exportOrders(db,url){
 const after=clean(url.searchParams.get('after'),30);
 if(after&&!validReference(after))fail(400,'Invalid export cursor.');
 const cols=['id','customer_name','email','phone','title','source','status','published_quote_pence','deposit_pence','deposit_paid','additional_paid_pence','supplier_name','supplier_reference','supplier_cost_pence','due_date','event_date','follow_up_date','action_needed','tracking','notes','details_json','created_at','updated_at'];
 const r=await q(db,'SELECT '+cols.join(',')+' FROM orders WHERE id>? ORDER BY id LIMIT 501',after).all();
 const rows=r.results.slice(0,500),csv=[cols.map(csvCell).join(','),...rows.map(o=>cols.map(k=>csvCell(o[k])).join(','))].join('\r\n');
 return new Response(csv,{headers:{...headers,'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="oss-orders.csv"','X-Next-Cursor':r.results.length>500?rows[rows.length-1].id:''}});
}
async function agenda(db){
 const rows=await db.prepare("SELECT id,customer_name,title,status,due_date,event_date,follow_up_date,action_needed FROM orders WHERE status NOT IN ('Completed','Cancelled') AND (due_date<>'' OR event_date<>'' OR follow_up_date<>'') ORDER BY MIN(COALESCE(NULLIF(due_date,''),'9999-12-31'),COALESCE(NULLIF(event_date,''),'9999-12-31'),COALESCE(NULLIF(follow_up_date,''),'9999-12-31')) LIMIT 501").all();
 return json({orders:rows.results.slice(0,500),more:rows.results.length>500});
}
async function financials(db){
 const r=await db.prepare("SELECT COUNT(*) AS count,COALESCE(SUM(published_quote_pence),0) AS quoted,COALESCE(SUM(CASE WHEN deposit_paid=1 THEN deposit_pence ELSE 0 END+additional_paid_pence),0) AS paid,COALESCE(SUM(CASE WHEN published_quote_pence IS NOT NULL THEN MAX(0,published_quote_pence-(CASE WHEN deposit_paid=1 THEN deposit_pence ELSE 0 END+additional_paid_pence)) ELSE 0 END),0) AS outstanding,COALESCE(SUM(CASE WHEN published_quote_pence IS NOT NULL AND supplier_cost_pence IS NOT NULL THEN published_quote_pence-supplier_cost_pence ELSE 0 END),0) AS estimated_margin,COALESCE(SUM(CASE WHEN published_quote_pence IS NOT NULL AND supplier_cost_pence IS NOT NULL THEN 1 ELSE 0 END),0) AS costed FROM orders WHERE status<>'Cancelled'").first();
 return json(r);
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
  if(p[0]==='config'&&p.length===1&&m==='GET'){if(enabled&&(!env.DB||!env.TURNSTILE_SITE_KEY||!env.TURNSTILE_SECRET))fail(503,'Order service configuration incomplete.');const c=enabled?await catalogueState(env.DB):null;return json({enabled,siteKey:enabled?env.TURNSTILE_SITE_KEY:null,uploadsEnabled:enabled&&!!env.ARTWORK,catalogue:c?.published||DEFAULT_CATALOGUE,catalogueRevision:c?.revision??0});}
  if(!enabled||!env.DB)fail(503,'Order management is not configured.');
  const db=env.DB;
  if(p[0]==='enquiries'&&p.length===1&&m==='POST')return await createPublic(ctx);
  if(p[0]==='admin'){
   // Keep admin authentication and APIs on the dedicated configured origin.
   if(env.ADMIN_ORIGIN&&url.origin!==env.ADMIN_ORIGIN)fail(404,'Administrator portal is not available on this host.');
   if(p[1]==='auth'&&p.length===3){
    if(p[2]==='status'&&m==='GET')return json({...await authStatus(env),siteKey:env.TURNSTILE_SITE_KEY||null});
    if(p[2]==='mfa'&&m==='GET')return json(await mfaStatus(request,env));
    if(p[2]==='logout'&&m==='POST'){await logoutAdmin(request,env);return json({ok:true},200,{'Set-Cookie':clearCookie()});}
    if(m==='POST'&&['setup','login','password','recover','mfa-begin','mfa-enable','mfa-disable'].includes(p[2])){
     const b=await body(request),challenge=()=>turnstile(request,env,b.turnstileToken);
     if(p[2]==='setup')return json(await setupAdmin(request,env,b,challenge),201);
     if(p[2]==='login'){const result=await loginAdmin(request,env,b,challenge);return json({username:result.username},200,{'Set-Cookie':result.setCookie});}
     if(p[2]==='recover'){await recoverAdmin(request,env,b,challenge);return json({ok:true},200,{'Set-Cookie':clearCookie()});}
     if(p[2]==='mfa-begin')return json(await beginMfa(request,env,b,challenge));
     if(p[2]==='mfa-enable')return json(await enableMfa(request,env,b,challenge),200,{'Set-Cookie':clearCookie()});
     if(p[2]==='mfa-disable'){await disableMfa(request,env,b,challenge);return json({ok:true},200,{'Set-Cookie':clearCookie()});}
     await changeAdminPassword(request,env,b,challenge);return json({ok:true},200,{'Set-Cookie':clearCookie()});
    }
    fail(404,'Not found.');
   }
   const actor=await adminIdentity(request,env);if(!actor)fail(401,'Please sign in to the dashboard.');
   if(p[1]==='me'&&p.length===2&&m==='GET')return json({username:actor,publicOrigin:env.PUBLIC_ORDER_ORIGIN||url.origin});
   if(p[1]==='settings'&&p.length===2&&m==='GET')return json(await settings(db));
   if(p[1]==='settings'&&p.length===2&&m==='PATCH')return await saveSettings(db,await body(request));
   if(p[1]==='catalogue'&&p.length===2&&m==='GET')return json(await catalogueState(db));
   if(p[1]==='catalogue'&&p.length===2&&m==='PATCH')return await changeCatalogue(db,await body(request),actor);
   if(p[1]==='catalogue'&&p[2]==='publish'&&p.length===3&&m==='POST')return await changeCatalogue(db,await body(request),actor,true);
   if(p[1]==='agenda'&&p.length===2&&m==='GET')return await agenda(db);
   if(p[1]==='financials'&&p.length===2&&m==='GET')return await financials(db);
   if(p[1]==='export'&&p.length===2&&m==='GET')return await exportOrders(db,url);
   if(p[1]!=='orders')fail(404,'Not found.');
   if(p.length===2&&m==='GET'){
    const page=Math.max(0,Math.min(10000,parseInt(url.searchParams.get('page')||'0',10)||0)),search=clean(url.searchParams.get('q'),200),status=clean(url.searchParams.get('status'),50);
    const unread="EXISTS(SELECT 1 FROM events e WHERE e.order_id=orders.id AND e.id>orders.last_seen_event_id AND e.actor='Customer' AND e.kind IN ('Message','Artwork','Quote accepted','Design approved'))";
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
    await db.batch([q(db,'INSERT INTO orders(id,token_hash,source,customer_name,email,phone,title,details_json,deposit_pence) VALUES(?,?,?,?,?,?,?,?,COALESCE((SELECT default_deposit_pence FROM business_settings WHERE id=1),0))',id,await hash(token),'Manual',name,email,phone,title,JSON.stringify(d)),event(db,id,actor,'Created','Enquiry received',1)]);return json({id,token},201);
   }
   if(!validReference(p[2]))fail(404,'Order not found.');const o=await get(db,p[2]);if(!o)fail(404,'Order not found.');
   if(p.length===3&&m==='GET')return await detail(env,o,true);
   if(p.length===3&&m==='PATCH')return await update(db,o,await body(request),actor);
   if(p[3]==='publish-quote'&&p.length===4&&m==='POST')return await publishQuote(db,o,request);
   if(p[3]==='publish-proof'&&p.length===4&&m==='POST')return await publishProof(ctx,o,actor);
   if(p[3]==='repeat'&&p.length===4&&m==='POST')return await duplicateOrder(db,o,actor);
   if(p[3]==='invoice'&&p.length===4&&m==='POST')return await issueInvoice(ctx,o);
   if(p.length===3&&m==='DELETE'){
    if(env.TEST_ORDER_DELETE_ENABLED!=='true'||!o.customer_name.startsWith('TEST - ')||!(/@example\.com$/i.test(o.email)||!o.email))fail(403,'Only explicitly enabled fictional test orders can be deleted.');
    const b=await body(request);if(b.confirm!==o.id||b.version!==o.version)fail(409,'Confirm the exact current order reference.');
    const deleted=await q(db,'DELETE FROM orders WHERE id=? AND version=? AND NOT EXISTS(SELECT 1 FROM attachments WHERE order_id=?) AND NOT EXISTS(SELECT 1 FROM invoices WHERE order_id=?)',o.id,o.version,o.id,o.id).run();
    if(!deleted.meta.changes)fail(409,'Order changed or has artwork. Developer cleanup is required.');return json({ok:true});
   }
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
   if(p[3]==='files'&&p.length===6&&p[5]==='review'&&m==='POST')return await reviewArtwork(ctx,o,p[4],actor);
   if(p[3]==='files'&&p.length===5&&m==='GET')return await download(env,o,p[4],true);
  }
  if(p[0]==='orders'&&validReference(p[1])){
   const token=(request.headers.get('Authorization')||'').replace(/^Bearer /,'');if(!validToken(token))fail(404,'Order link is invalid.');
   const o=await get(db,p[1]);if(!o||o.token_hash!==await hash(token))fail(404,'Order link is invalid or has been replaced.');
   if(p.length===2&&m==='GET')return await detail(env,o,false);
   if(p[2]==='accept-quote'&&p.length===3&&m==='POST')return await acceptQuote(db,o,request);
   if(p[2]==='approve-proof'&&p.length===3&&m==='POST')return await approveProof(db,o,request);
   if(p[2]==='message'&&p.length===3&&m==='POST')return await message(db,o,request,'Customer');
   if(p[2]==='files'&&p.length===3&&m==='POST')return await upload(ctx,o,'Customer');
   if(p[2]==='files'&&p.length===4&&m==='GET')return await download(env,o,p[3]);
  }
  fail(404,'Not found.');
 }catch(e){return (e instanceof Problem||e instanceof AuthError)?json({error:e.message},e.status):json({error:'Order service temporarily unavailable. Please try again.'},503);}
}
