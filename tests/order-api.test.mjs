import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {onRequest} from '../functions/api/[[path]].js';
import {randomHex} from '../src/orderWorkflow.js';

function database(){
 const sqlite=new DatabaseSync(':memory:');
 for(const path of ['0001_orders.sql','0002_order_history.sql','0003_quotes_and_actions.sql','0004_admin_auth.sql'])sqlite.exec(readFileSync(new URL('../migrations/'+path,import.meta.url),'utf8'));
 const wrap=(sql,args=[])=>({
  bind:(...values)=>wrap(sql,values),
  first:async()=>sqlite.prepare(sql).get(...args)||null,
  all:async()=>({results:sqlite.prepare(sql).all(...args)}),
  run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}})
 });
 return {prepare:wrap,batch:async stmts=>{sqlite.exec('BEGIN');try{const results=[];for(const s of stmts)results.push(await s.run());sqlite.exec('COMMIT');return results;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
}
test('order lifecycle, authorisation, duplicate submissions, deposits, messages and uploads',async()=>{
 const password='test-only-long-password-123456',newPassword='different-test-password-987654',setupToken=randomHex(),pepper=randomHex();
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async url=>String(url).includes('/siteverify')?Response.json({success:true,hostname:'test.example'}):(()=>{throw new Error('Unexpected network');})();
 const objects=new Map();
 const env={ORDER_SYSTEM_ENABLED:'true',DB:database(),ADMIN_AUTH_PEPPER:pepper,ADMIN_SETUP_TOKEN:setupToken,TURNSTILE_SITE_KEY:'test',TURNSTILE_SECRET:'test',ARTWORK:{put:async(k,v)=>objects.set(k,v),get:async k=>objects.has(k)?{body:objects.get(k)}:null,delete:async k=>objects.delete(k)}};
 const call=async(path,{method='GET',body,token,jwt,origin='https://test.example',raw,extra={},override=env}={})=>{
  const req=new Request('https://test.example/api/'+path,{method,headers:{Origin:origin,...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(jwt?{Cookie:jwt}:{}),...extra},body:raw??(body?JSON.stringify(body):undefined)});
  return onRequest({request:req,env:override,waitUntil:()=>{}});
 };
 try{
  assert.equal((await call('admin/orders')).status,401);
  assert.equal((await call('admin/orders',{extra:{'Cf-Access-Jwt-Assertion':'spoofed'}})).status,401);
  const auth='admin/auth/',setup={username:'niomi',password,setupToken,turnstileToken:'valid'};
  assert.equal((await (await call(auth+'status')).json()).setupAvailable,true);
  assert.equal((await call(auth+'setup',{method:'POST',body:{...setup,setupToken:randomHex()}})).status,403);
  assert.equal((await call(auth+'setup',{method:'POST',body:setup,origin:'https://evil.example'})).status,403);
  assert.equal((await call(auth+'setup',{method:'POST',body:setup})).status,201);
  assert.equal((await (await call(auth+'status')).json()).setupAvailable,false);
  assert.equal((await call(auth+'setup',{method:'POST',body:{...setup,username:'other'}})).status,409);
  const login={username:'niomi',password,turnstileToken:'valid'};
  assert.equal((await call(auth+'login',{method:'POST',body:{...login,password:'wrong'}})).status,401);
  assert.equal((await call(auth+'login',{method:'POST',body:{...login,username:'unknown'}})).status,401);
  const signed=await call(auth+'login',{method:'POST',body:login});assert.equal(signed.status,200);
  const cookie=signed.headers.get('Set-Cookie');assert.match(cookie,/HttpOnly/);assert.match(cookie,/Secure/);assert.match(cookie,/SameSite=Strict/);assert.match(cookie,/Path=\//);
  const admin=cookie.split(';')[0];
  assert.equal((await call('admin/orders',{jwt:'__Host-oss_admin='+randomHex()})).status,401);
  assert.equal((await call('admin/orders',{jwt:admin+'; '+admin})).status,401);
  assert.equal((await (await call('admin/me',{jwt:admin})).json()).username,'niomi');
  const stored=await env.DB.prepare('SELECT * FROM admin_users').first();assert.notEqual(stored.password_hash,password);
  const storedSession=await env.DB.prepare('SELECT * FROM admin_sessions').first();assert.notEqual(storedSession.token_hash,admin.split('=')[1]);
  assert.equal((await call('config',{override:{}})).status,200);
  assert.equal((await call('config',{override:{ORDER_SYSTEM_ENABLED:'true'}})).status,503);
  const token=randomHex(),request={submissionId:crypto.randomUUID(),token,source:'Kit builder',termsAccepted:true,turnstileToken:'valid',details:{Name:'Test Customer',Email:'customer@example.com','Item 1 — Product':'2x Kit','Estimated Total':'From £120'}};
  assert.equal((await call('enquiries',{method:'POST',body:request,origin:'https://evil.example'})).status,403);
  assert.equal((await call('enquiries',{method:'POST',body:{...request,termsAccepted:false}})).status,400);
  const created=await call('enquiries',{method:'POST',body:request});assert.equal(created.status,201);const {id}=await created.json();
  const duplicate=await call('enquiries',{method:'POST',body:request});assert.equal((await duplicate.json()).id,id);
  assert.equal((await call('orders/'+id,{token:randomHex()})).status,404);
  const path='admin/orders/'+id;
  const first=await (await call(path,{jwt:admin})).json();assert.equal(first.order.details['Item 1 — Product'],'2x Kit');
  const patch={version:first.order.version,status:'Designing',deposit_paid:false,quote_pence:15000,deposit_pence:5000,due_date:'',tracking:'',notes:'private supplier info'};
  assert.equal((await call(path,{method:'PATCH',jwt:admin,body:patch})).status,400);
  assert.equal((await call(path,{method:'PATCH',jwt:admin,body:{...patch,deposit_paid:true}})).status,200);
  assert.equal((await call(path,{method:'PATCH',jwt:admin,body:{...patch,deposit_paid:true}})).status,409);
  const view=await (await call('orders/'+id,{token})).json();assert.equal(view.order.status,'Designing');assert.equal(view.order.deposit_paid,1);assert.equal(view.order.notes,undefined);assert.equal(view.order.token_hash,undefined);assert.ok(!JSON.stringify(view).includes('private supplier info'));assert.ok(view.events.some(e=>e.kind==='Deposit'));
  assert.equal(view.order.quote_pence,undefined);assert.equal(view.order.published_quote_pence,null);
  assert.equal(view.order.details['Estimated Total'],'From £120');
  let latest=(await (await call(path,{jwt:admin})).json()).order;
  assert.equal((await call(path+'/publish-quote',{method:'POST',body:{version:latest.version}})).status,401);
  assert.equal((await call(path+'/publish-quote',{method:'POST',jwt:admin,body:{version:latest.version}})).status,200);
  let published=(await (await call('orders/'+id,{token})).json()).order;
  assert.equal(published.published_quote_pence,15000);assert.equal(published.quote_revision,1);
  assert.equal((await call('orders/'+id+'/accept-quote',{method:'POST',token,body:{revision:1}})).status,200);
  assert.equal((await call('orders/'+id+'/accept-quote',{method:'POST',token,body:{revision:1}})).status,200);
  latest=(await (await call(path,{jwt:admin})).json()).order;
  assert.equal(latest.quote_accepted_revision,1);
  const amended={...patch,version:latest.version,deposit_paid:true,quote_pence:17500,additional_paid_pence:2500,action_needed:'Chase logo',follow_up_date:'2020-01-01',due_date:'2020-01-05'};
  assert.equal((await call(path,{method:'PATCH',jwt:admin,body:amended})).status,200);
  published=(await (await call('orders/'+id,{token})).json()).order;
  assert.equal(published.published_quote_pence,15000);assert.equal(published.quote_accepted_revision,1);assert.equal(published.additional_paid_pence,2500);assert.equal(published.action_needed,undefined);
  latest=(await (await call(path,{jwt:admin})).json()).order;
  assert.equal((await call(path+'/publish-quote',{method:'POST',jwt:admin,body:{version:latest.version}})).status,200);
  assert.equal((await call('orders/'+id+'/accept-quote',{method:'POST',token,body:{revision:1}})).status,409);
  published=(await (await call('orders/'+id,{token})).json()).order;
  assert.equal(published.published_quote_pence,17500);assert.equal(published.quote_accepted_revision,null);
  assert.equal((await call('orders/'+id+'/accept-quote',{method:'POST',token,body:{revision:2}})).status,200);
  const followups=await (await call('admin/orders?status=__followup',{jwt:admin})).json();assert.equal(followups.orders[0].id,id);assert.equal(followups.attention.followups,1);assert.equal(followups.attention.deadlines,1);
  assert.equal((await call('orders/'+id+'/message',{method:'POST',token,body:{message:'Change colour to gold'}})).status,200);
  assert.equal((await call(path+'/message',{method:'POST',jwt:admin,body:{message:'Please send a logo'}})).status,200);
  const manual=await call('admin/orders',{method:'POST',jwt:admin,body:{name:'Manual Customer',title:'Rugby kit',description:'Test'}});assert.equal(manual.status,201);const second=await manual.json();
  assert.equal((await call('orders/'+second.id,{token})).status,404);
  const png=new Uint8Array([137,80,78,71,13,10,26,10,1]);
  const uploadId=crypto.randomUUID(),uploadOptions={method:'POST',token,raw:png,extra:{'Content-Type':'image/png','X-File-Name':'logo.png','X-Upload-Id':uploadId}};
  const uploaded=await call('orders/'+id+'/files',uploadOptions);assert.equal(uploaded.status,201);const file=await uploaded.json();
  const retry=await call('orders/'+id+'/files',uploadOptions);assert.equal((await retry.json()).id,file.id);
  const failedId=crypto.randomUUID(),failedOptions={...uploadOptions,extra:{...uploadOptions.extra,'X-Upload-Id':failedId}};
  const unavailable={...env,ARTWORK:{...env.ARTWORK,put:async()=>{throw new Error('storage unavailable');}}};
  assert.equal((await call('orders/'+id+'/files',{...failedOptions,override:unavailable})).status,503);
  const preserved=await (await call('orders/'+id,{token})).json();assert.equal(preserved.order.id,id);assert.equal(preserved.attachments.length,1);
  const recovered=await call('orders/'+id+'/files',failedOptions);assert.equal(recovered.status,201);
  const recoveredFile=await recovered.json();assert.equal((await (await call('orders/'+id+'/files',failedOptions)).json()).id,recoveredFile.id);
  assert.equal((await call('orders/'+id+'/files',{...failedOptions,override:{...env,ARTWORK:undefined}})).status,503);
  const unread=await (await call('admin/orders?status=__unread',{jwt:admin})).json();assert.equal(unread.attention.unread,1);assert.equal(unread.orders[0].id,id);
  const current=await (await call(path,{jwt:admin})).json();assert.equal(current.attachments.length,2);assert.equal(current.events.filter(e=>e.kind==='Quote accepted').length,2);
  assert.equal((await call(path+'/read',{method:'POST',jwt:admin,body:{eventId:Math.max(...current.events.map(e=>e.id))}})).status,200);
  assert.equal((await (await call('admin/orders?status=__unread',{jwt:admin})).json()).attention.unread,0);
  assert.equal((await call('orders/'+second.id+'/files/'+file.id,{token:second.token})).status,404);
  const downloaded=await call(path+'/files/'+file.id,{jwt:admin});assert.equal(downloaded.status,200);assert.equal(downloaded.headers.get('Content-Type'),'application/octet-stream');
  assert.equal((await call('orders/'+id+'/files',{method:'POST',token,raw:new Uint8Array([0]),extra:{'Content-Type':'image/png'}})).status,415);
  const rotated=await (await call(path+'/link',{method:'POST',jwt:admin,body:{}})).json();
  assert.equal((await call('orders/'+id,{token})).status,404);
  assert.equal((await call('orders/'+id,{token:rotated.token})).status,200);
  const list=await (await call('admin/orders?status=__active',{jwt:admin})).json();assert.equal(list.orders.length,2);
  const signedAgain=await call(auth+'login',{method:'POST',body:login});assert.equal(signedAgain.status,200);const secondCookie=signedAgain.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await call(auth+'password',{method:'POST',jwt:admin,body:{currentPassword:'wrong',newPassword,turnstileToken:'valid'}})).status,401);
  assert.equal((await call(auth+'password',{method:'POST',jwt:admin,body:{currentPassword:password,newPassword,turnstileToken:'valid'}})).status,200);
  assert.equal((await call('admin/orders',{jwt:admin})).status,401);assert.equal((await call('admin/orders',{jwt:secondCookie})).status,401);
  assert.equal((await call(auth+'login',{method:'POST',body:login})).status,401);
  const changed=await call(auth+'login',{method:'POST',body:{...login,password:newPassword}});assert.equal(changed.status,200);const changedCookie=changed.headers.get('Set-Cookie').split(';')[0];
  assert.equal((await call(auth+'logout',{method:'POST',jwt:changedCookie,body:{}})).status,200);assert.equal((await call('admin/orders',{jwt:changedCookie})).status,401);
  const finalSession=await call(auth+'login',{method:'POST',body:{...login,password:newPassword}});assert.equal(finalSession.status,200);
  await env.DB.prepare('UPDATE admin_sessions SET expires_at=0').run();assert.equal((await call('admin/orders',{jwt:finalSession.headers.get('Set-Cookie').split(';')[0]})).status,401);
  assert.equal((await call(auth+'login',{method:'POST',body:{...login,password:newPassword}})).status,429);
 }finally{globalThis.fetch=originalFetch;}
});
