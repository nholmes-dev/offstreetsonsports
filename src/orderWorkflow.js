export const STAGES=['New enquiry','Awaiting information','Quote sent','Awaiting deposit','Designing','Awaiting approval','Ordered / In production','Ready to dispatch','Dispatched','Completed','Cancelled'];
export const FINISHED=['Completed','Cancelled'];
export const DEPOSIT_REQUIRED=STAGES.slice(4,10);
export const validReference=v=>typeof v==='string'&&/^OSS-[A-F0-9]{16}$/.test(v);
export const validToken=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const randomHex=(bytes=32)=>Array.from(crypto.getRandomValues(new Uint8Array(bytes)),b=>b.toString(16).padStart(2,'0')).join('');
export const orderLink=(origin,id,token)=>origin+'/order/'+id+'#'+token;
export const pounds=v=>v==null?'Not quoted':new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(v/100);
