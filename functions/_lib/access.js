const decoder=new TextDecoder();
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
let cache;
export async function adminIdentity(request,env){
 const domain=env.ACCESS_TEAM_DOMAIN,audience=env.ACCESS_AUD,allowed=(env.ADMIN_EMAILS||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
 if(!domain||!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(domain)||!audience||!allowed.length)return null;
 const token=request.headers.get('Cf-Access-Jwt-Assertion');if(!token||token.length>16000)return null;
 try{
  const [h,p,s,...extra]=token.split('.');if(!s||extra.length)return null;
  const header=JSON.parse(decoder.decode(decode(h))),claims=JSON.parse(decoder.decode(decode(p))),now=Math.floor(Date.now()/1000);
  if(header.alg!=='RS256'||typeof header.kid!=='string'||claims.iss!=='https://'+domain||!Array.isArray(claims.aud)||!claims.aud.includes(audience)||!Number.isFinite(claims.exp)||claims.exp<=now||(claims.nbf!=null&&(!Number.isFinite(claims.nbf)||claims.nbf>now))||typeof claims.email!=='string'||!allowed.includes(claims.email.toLowerCase()))return null;
  if(!cache||cache.domain!==domain||cache.until<Date.now()||!cache.keys.some(k=>k.kid===header.kid)){
   const res=await fetch('https://'+domain+'/cdn-cgi/access/certs');if(!res.ok)return null;
   const data=await res.json();if(!Array.isArray(data.keys))return null;
   cache={domain,keys:data.keys,until:Date.now()+300000};
  }
  const jwk=cache.keys.find(k=>k.kid===header.kid&&k.kty==='RSA');if(!jwk)return null;
  const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
  return await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(s),new TextEncoder().encode(h+'.'+p))?claims.email.toLowerCase():null;
 }catch{return null;}
}
