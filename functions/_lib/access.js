import {randomHex} from '../../src/orderWorkflow.js';
const enc=new TextEncoder(),COOKIE='__Host-oss_admin',TTL=28800;
const stamp=()=>Math.floor(Date.now()/1000);
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const hex=b=>Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join('');
const unhex=v=>Uint8Array.from(v.match(/../g),s=>parseInt(s,16));
const digest=async v=>hex(await crypto.subtle.digest('SHA-256',enc.encode(v)));
const validSecret=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const usernameOf=v=>typeof v==='string'?v.trim().toLowerCase():'';
const validUsername=v=>/^[a-z0-9][a-z0-9_.-]{2,39}$/.test(v);
const validPassword=v=>typeof v==='string'&&v.length>=20&&v.length<=128;
export class AuthError extends Error{constructor(status,message){super(message);this.status=status;}}
const fail=(status,msg)=>{throw new AuthError(status,msg);};
export const authConfigured=env=>validSecret(env.ADMIN_AUTH_PEPPER);
async function hmacKey(env){return crypto.subtle.importKey('raw',unhex(env.ADMIN_AUTH_PEPPER),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);}
async function mac(env,value){return hex(await crypto.subtle.sign('HMAC',await hmacKey(env),enc.encode(value)));}
async function equals(env,expected,value){if(!validSecret(expected))return false;return crypto.subtle.verify('HMAC',await hmacKey(env),unhex(expected),enc.encode(value));}
// Workers caps native PBKDF2 at 100k. Independent secret pepper and a strong
// generated password mitigate this constraint; test actual free-tier CPU limits.
async function passwordInput(env,password,salt){
 const pre=await crypto.subtle.sign('HMAC',await hmacKey(env),enc.encode('password:'+password));
 const key=await crypto.subtle.importKey('raw',pre,'PBKDF2',false,['deriveBits']);
 const bits=await crypto.subtle.deriveBits({name:'PBKDF2',salt:unhex(salt),iterations:100000,hash:'SHA-256'},key,256);
 return 'verifier:'+hex(bits);
}
const passwordHash=async(env,password,salt)=>mac(env,await passwordInput(env,password,salt));
const verifyPassword=async(env,password,user)=>equals(env,user.password_hash,await passwordInput(env,password,user.salt));
function sessionToken(request){
 const c=(request.headers.get('Cookie')||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(COOKIE+'='));
 if(c.length!==1)return null;const t=c[0].slice(COOKIE.length+1);return validSecret(t)?t:null;
}
const cookie=(value,age)=>COOKIE+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+age;
export const clearCookie=()=>cookie('',0);
async function sessionRecord(request,env){
 if(!authConfigured(env))return null;
 const token=sessionToken(request);if(!token)return null;
 return q(env.DB,'SELECT s.token_hash,s.username,s.credential_version FROM admin_sessions s JOIN admin_users u ON u.username=s.username AND u.credential_version=s.credential_version WHERE s.token_hash=? AND s.expires_at>?',await digest(token),stamp()).first();
}
export async function adminIdentity(request,env){return (await sessionRecord(request,env))?.username||null;}
async function createSession(env,username,version){
 const token=randomHex(),now=stamp();
 await env.DB.batch([q(env.DB,'DELETE FROM admin_sessions WHERE expires_at<=?',now),q(env.DB,'INSERT INTO admin_sessions(token_hash,username,credential_version,expires_at) VALUES(?,?,?,?)',await digest(token),username,version,now+TTL)]);
 return cookie(token,TTL);
}
async function audit(env,username,kind){await q(env.DB,'INSERT INTO admin_auth_events(username,kind,created_at) VALUES(?,?,?)',username,kind,stamp()).run();}
async function throttle(env,request,username){
 const now=stamp(),window=Math.floor(now/900)*900,ip=request.headers.get('CF-Connecting-IP')||'unknown';
 for(const [raw,max] of [['ip:'+ip,20],['user:'+username,10],['global',100]]){
  const bucket=await mac(env,'limit:'+raw);
  const row=await q(env.DB,'INSERT INTO admin_login_limits(bucket,window_start,attempts) VALUES(?,?,1) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN window_start=excluded.window_start THEN attempts+1 ELSE 1 END,window_start=excluded.window_start WHERE window_start<>excluded.window_start OR attempts<? RETURNING attempts',bucket,window,max).first();
  if(!row)fail(429,'Too many attempts. Try again in 15 minutes.');
 }
 await q(env.DB,'DELETE FROM admin_login_limits WHERE window_start<?',window-86400).run();
}
export async function authStatus(env){
 if(!authConfigured(env))return {configured:false,setupAvailable:false};
 const row=await env.DB.prepare('SELECT COUNT(*) AS count FROM admin_users').first();
 return {configured:true,setupAvailable:row.count===0&&validSecret(env.ADMIN_SETUP_TOKEN)};
}
export async function setupAdmin(request,env,b,challenge){
 if(!authConfigured(env)||!validSecret(env.ADMIN_SETUP_TOKEN))fail(403,'Initial setup is disabled.');
 const username=usernameOf(b.username);
 if(!validUsername(username)||!validPassword(b.password))fail(400,'Use a username of 3–40 letters/numbers and a strong password of 20–128 characters.');
 await challenge();await throttle(env,request,username);
 if(!validSecret(b.setupToken)||!(await equals(env,await mac(env,'setup:'+env.ADMIN_SETUP_TOKEN),'setup:'+b.setupToken)))fail(403,'Invalid setup code.');
 const salt=randomHex(16),hash=await passwordHash(env,b.password,salt);
 const result=await q(env.DB,'INSERT INTO admin_users(username,salt,password_hash,created_at) SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM admin_users)',username,salt,hash,stamp()).run();
 if(!result.meta.changes)fail(409,'An administrator already exists.');
 await audit(env,username,'Account created');return {username};
}
export async function loginAdmin(request,env,b,challenge){
 if(!authConfigured(env))fail(503,'Administrator login is not configured.');
 const username=usernameOf(b.username);
 if(!validUsername(username)||typeof b.password!=='string'||b.password.length>128)fail(401,'Incorrect username or password.');
 await challenge();await throttle(env,request,username);
 const user=await q(env.DB,'SELECT * FROM admin_users WHERE username=?',username).first();
 const candidate=user||{salt:'00000000000000000000000000000000',password_hash:'0'.repeat(64)};
 const ok=await verifyPassword(env,b.password,candidate);
 if(!user||!ok){await audit(env,username,'Sign-in failed');fail(401,'Incorrect username or password.');}
 if(user.mfa_secret){if(!await consumeFactor(env,user,b.factor)){await audit(env,username,'Second factor failed');fail(401,'Enter a valid, unused authenticator or recovery code.');}}
 const setCookie=await createSession(env,user.username,user.credential_version);await audit(env,username,'Signed in');return {username,setCookie};
}
export async function logoutAdmin(request,env){
 const token=sessionToken(request);if(token)await q(env.DB,'DELETE FROM admin_sessions WHERE token_hash=?',await digest(token)).run();
}
export async function changeAdminPassword(request,env,b,challenge){
 const session=await sessionRecord(request,env);if(!session)fail(401,'Sign in again.');
 if(!validPassword(b.newPassword)||typeof b.currentPassword!=='string'||b.currentPassword.length>128||b.newPassword===b.currentPassword)fail(400,'Use a different strong password of 20–128 characters.');
 await challenge();await throttle(env,request,session.username);
 const user=await q(env.DB,'SELECT * FROM admin_users WHERE username=?',session.username).first();
 if(!user||user.credential_version!==session.credential_version||!(await verifyPassword(env,b.currentPassword,user)))fail(401,'Current password is incorrect.');
 if(user.mfa_secret&&!await consumeFactor(env,user,b.factor))fail(401,'Enter a valid, unused authenticator or recovery code.');
 const salt=randomHex(16),hash=await passwordHash(env,b.newPassword,salt);
 const updated=await q(env.DB,'UPDATE admin_users SET salt=?,password_hash=?,credential_version=credential_version+1 WHERE username=? AND credential_version=?',salt,hash,user.username,user.credential_version).run();
 if(!updated.meta.changes)fail(409,'Credentials changed. Sign in again.');
 await q(env.DB,'DELETE FROM admin_sessions WHERE username=?',user.username).run();
 await audit(env,user.username,'Password changed');
}

// Recovery is only enabled by a trusted Cloudflare administrator temporarily.
// Consumption and credential change are atomic; a reused recovery code cannot work.
export async function recoverAdmin(request,env,b,challenge){
 if(!authConfigured(env)||!validSecret(env.ADMIN_RECOVERY_TOKEN))fail(403,'Password recovery is not enabled. Contact your website administrator.');
 const username=usernameOf(b.username);
 if(!validUsername(username)||!validPassword(b.newPassword))fail(400,'Enter your username and a strong new password of 20–128 characters.');
 await challenge();await throttle(env,request,username);
 if(!validSecret(b.recoveryToken)||!(await equals(env,await mac(env,'recovery:'+env.ADMIN_RECOVERY_TOKEN),'recovery:'+b.recoveryToken)))fail(403,'Invalid recovery code.');
 const user=await q(env.DB,'SELECT * FROM admin_users WHERE username=?',username).first();
 if(!user)fail(403,'Invalid recovery details.');
 const tokenHash=await digest(env.ADMIN_RECOVERY_TOKEN),salt=randomHex(16),hash=await passwordHash(env,b.newPassword,salt);
 try{
 await env.DB.batch([
  q(env.DB,'INSERT INTO admin_recovery_used(token_hash,used_at) VALUES(?,?)',tokenHash,stamp()),
  q(env.DB,'UPDATE admin_users SET salt=?,password_hash=?,credential_version=credential_version+1,mfa_secret=NULL,mfa_last_step=-1 WHERE username=?',salt,hash,username),
  q(env.DB,'DELETE FROM admin_mfa_codes WHERE username=?',username),
  q(env.DB,'DELETE FROM admin_mfa_pending WHERE username=?',username),
  q(env.DB,'DELETE FROM admin_sessions WHERE username=?',username),
  q(env.DB,'INSERT INTO admin_auth_events(username,kind,created_at) VALUES(?,?,?)',username,'Password recovered',stamp())
 ]);
 }catch{fail(409,'Recovery code already used or recovery failed. Contact your website administrator.');}
}

// RFC 6238 (30 seconds, 6 digits, HMAC-SHA1). Secret encrypted using a
// domain-separated AES-GCM key derived from the existing independent pepper.
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(bytes){
 let n=0,bits=0,out='';for(const byte of bytes){bits=(bits<<8)|byte;n+=8;while(n>=5){n-=5;out+=alphabet[(bits>>>n)&31];}}if(n)out+=alphabet[(bits<<(5-n))&31];return out;
}
export async function totp(secret,step,digits=6){
 const input=new Uint8Array(8);new DataView(input.buffer).setBigUint64(0,BigInt(step));
 const key=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-1'},false,['sign']);
 const h=new Uint8Array(await crypto.subtle.sign('HMAC',key,input)),offset=h[h.length-1]&15;
 return String((new DataView(h.buffer).getUint32(offset)&0x7fffffff)%(10**digits)).padStart(digits,'0');
}
async function encryptionKey(env){return crypto.subtle.importKey('raw',unhex(await mac(env,'oss-mfa-encryption-v1')),'AES-GCM',false,['encrypt','decrypt']);}
async function encryptSecret(env,username,secret){
 const iv=crypto.getRandomValues(new Uint8Array(12)),encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(username)},await encryptionKey(env),secret);
 return hex(iv)+':'+hex(encrypted);
}
async function decryptSecret(env,username,value){
 const [iv,cipher]=value.split(':');
 return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:unhex(iv),additionalData:enc.encode(username)},await encryptionKey(env),unhex(cipher)));
}
async function matchStep(secret,code){
 if(typeof code!=='string'||!/^\d{6}$/.test(code))return null;
 const current=Math.floor(stamp()/30);for(const step of [current,current-1,current+1])if(await totp(secret,step)===code)return step;
 return null;
}
async function consumeFactor(env,user,factor){
 if(typeof factor!=='string'||factor.length>80)return false;
 const code=factor.trim().toLowerCase();
 if(/^[a-f0-9]{32}$/.test(code)){
  const result=await q(env.DB,'DELETE FROM admin_mfa_codes WHERE username=? AND code_hash=? AND EXISTS(SELECT 1 FROM admin_users WHERE username=? AND credential_version=? AND mfa_secret IS NOT NULL)',user.username,await mac(env,'recovery-code:'+user.username+':'+code),user.username,user.credential_version).run();
  return !!result.meta.changes;
 }
 const step=await matchStep(await decryptSecret(env,user.username,user.mfa_secret),code);
 if(step===null)return false;
 const updated=await q(env.DB,'UPDATE admin_users SET mfa_last_step=? WHERE username=? AND credential_version=? AND mfa_secret=? AND mfa_last_step<?',step,user.username,user.credential_version,user.mfa_secret,step).run();
 return !!updated.meta.changes;
}
export async function mfaStatus(request,env){
 const session=await sessionRecord(request,env);if(!session)fail(401,'Sign in again.');
 const user=await q(env.DB,'SELECT mfa_secret FROM admin_users WHERE username=?',session.username).first();
 return {enabled:!!user?.mfa_secret,enrollmentAvailable:env.ADMIN_MFA_ENROLLMENT_ENABLED==='true'};
}
async function verifyOwner(request,env,b,challenge){
 const session=await sessionRecord(request,env);if(!session)fail(401,'Sign in again.');
 if(typeof b.password!=='string'||b.password.length>128)fail(400,'Enter your current password.');
 await challenge();await throttle(env,request,session.username);
 const user=await q(env.DB,'SELECT * FROM admin_users WHERE username=?',session.username).first();
 if(!user||user.credential_version!==session.credential_version||!await verifyPassword(env,b.password,user))fail(403,'Current password is incorrect.');
 return user;
}
export async function beginMfa(request,env,b,challenge){
 if(env.ADMIN_MFA_ENROLLMENT_ENABLED!=='true')fail(403,'Authenticator enrollment is not enabled yet. Contact your website administrator.');
 const user=await verifyOwner(request,env,b,challenge);
 if(user.mfa_secret)fail(409,'Two-factor authentication is already enabled.');
 const secret=crypto.getRandomValues(new Uint8Array(20)),encrypted=await encryptSecret(env,user.username,secret);
 await q(env.DB,'INSERT INTO admin_mfa_pending(username,encrypted_secret,credential_version,expires_at) VALUES(?,?,?,?) ON CONFLICT(username) DO UPDATE SET encrypted_secret=excluded.encrypted_secret,credential_version=excluded.credential_version,expires_at=excluded.expires_at',user.username,encrypted,user.credential_version,stamp()+600).run();
 return {secret:base32(secret),account:user.username,issuer:'Off Streets On Sports'};
}
export async function enableMfa(request,env,b,challenge){
 if(env.ADMIN_MFA_ENROLLMENT_ENABLED!=='true')fail(403,'Authenticator enrollment is not enabled yet.');
 const user=await verifyOwner(request,env,b,challenge);if(user.mfa_secret)fail(409,'Two-factor authentication is already enabled.');
 const pending=await q(env.DB,'SELECT * FROM admin_mfa_pending WHERE username=? AND credential_version=? AND expires_at>?',user.username,user.credential_version,stamp()).first();
 if(!pending)fail(409,'Setup expired. Start again.');
 const step=await matchStep(await decryptSecret(env,user.username,pending.encrypted_secret),b.factor);
 if(step===null)fail(403,'Authenticator code is incorrect. Try a fresh code.');
 const codes=Array.from({length:8},()=>randomHex(16));
 const next=user.credential_version+1,guard='EXISTS(SELECT 1 FROM admin_users WHERE username=? AND credential_version=? AND mfa_secret=?)',args=[user.username,next,pending.encrypted_secret];
 const changes=await env.DB.batch([
 q(env.DB,'UPDATE admin_users SET mfa_secret=?,mfa_last_step=?,credential_version=credential_version+1 WHERE username=? AND credential_version=? AND mfa_secret IS NULL AND EXISTS(SELECT 1 FROM admin_mfa_pending WHERE username=? AND encrypted_secret=? AND expires_at>?)',pending.encrypted_secret,step,user.username,user.credential_version,user.username,pending.encrypted_secret,stamp()),
 q(env.DB,'DELETE FROM admin_mfa_pending WHERE username=? AND '+guard,user.username,...args),
 q(env.DB,'DELETE FROM admin_mfa_codes WHERE username=? AND '+guard,user.username,...args),
 ...await Promise.all(codes.map(async code=>q(env.DB,'INSERT INTO admin_mfa_codes(username,code_hash) SELECT ?,? WHERE '+guard,user.username,await mac(env,'recovery-code:'+user.username+':'+code),...args))),
 q(env.DB,'DELETE FROM admin_sessions WHERE username=? AND '+guard,user.username,...args),
 q(env.DB,'INSERT INTO admin_auth_events(username,kind,created_at) SELECT ?,?,? WHERE '+guard,user.username,'MFA enabled',stamp(),...args)
 ]);
 if(!changes[0].meta.changes)fail(409,'Setup changed. Sign in again.');
 return {codes};
}
export async function disableMfa(request,env,b,challenge){
 const user=await verifyOwner(request,env,b,challenge);
 if(!user.mfa_secret)fail(409,'Two-factor authentication is not enabled.');
 if(!await consumeFactor(env,user,b.factor))fail(403,'Enter a valid, unused authenticator or recovery code.');
 const changed=await q(env.DB,'UPDATE admin_users SET mfa_secret=NULL,mfa_last_step=-1,credential_version=credential_version+1 WHERE username=? AND credential_version=?',user.username,user.credential_version).run();
 if(!changed.meta.changes)fail(409,'Credentials changed. Sign in again.');
 await env.DB.batch([q(env.DB,'DELETE FROM admin_mfa_codes WHERE username=?',user.username),q(env.DB,'DELETE FROM admin_mfa_pending WHERE username=?',user.username),q(env.DB,'DELETE FROM admin_sessions WHERE username=?',user.username)]);
 await audit(env,user.username,'MFA disabled');
}
