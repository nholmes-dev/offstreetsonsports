import logoUrl from './logo.png';
import {pounds} from './orderWorkflow.js';
const enc=new TextEncoder();
// A4 raster PDF. Canvas preserves browser Unicode text and the existing logo.
// No popup, remote renderer, or customer data sent to a third party.
export function packPdf(pages){
 const parts=[],offsets=[0];let length=0;
 const add=v=>{const b=typeof v==='string'?enc.encode(v):v;parts.push(b);length+=b.length;};
 const obj=(id,body)=>{offsets[id]=length;add(id+' 0 obj\n');for(const p of body)add(p);add('\nendobj\n');};
 add('%PDF-1.4\n');obj(1,['<< /Type /Catalog /Pages 2 0 R >>']);
 obj(2,['<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+i*3)+' 0 R').join(' ')+'] >>']);
 pages.forEach((page,i)=>{
  const id=3+i*3;const stream=enc.encode('q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n');
  obj(id,['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 '+(id+1)+' 0 R >> >> /Contents '+(id+2)+' 0 R >>']);
  obj(id+1,['<< /Type /XObject /Subtype /Image /Width '+page.width+' /Height '+page.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+page.data.length+' >>\nstream\n',page.data,'\nendstream']);
  obj(id+2,['<< /Length '+stream.length+' >>\nstream\n',stream,'endstream']);
 });
 const xref=length;add('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');for(const o of offsets.slice(1))add(String(o).padStart(10,'0')+' 00000 n \n');
 add('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
 return new Blob(parts,{type:'application/pdf'});
}
const loadLogo=()=>new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(new Error('Unable to load the document logo. Please retry.'));img.src=logoUrl;});
export async function downloadDocument(kind,record){
 const isInvoice=kind==='invoice',o=record,ref=isInvoice?'OSS-DASH-'+o.id:o.id+'-Q'+o.quote_revision;
 const total=isInvoice?o.total_pence:o.published_quote_pence,paid=isInvoice?o.paid_pence:(o.deposit_paid?o.deposit_pence:0)+o.additional_paid_pence;
 if(!Number.isSafeInteger(total)||!Number.isSafeInteger(paid))throw Error('Document amount is unavailable.');
 const logo=await loadLogo(),pages=[],W=1240,H=1754,M=92;let canvas,ctx,y;
 const text=(v,x,yy,size=27,bold=false,colour='#171717')=>{ctx.fillStyle=colour;ctx.font=(bold?'bold ':'')+size+'px Arial, sans-serif';ctx.fillText(String(v),x,yy);};
 function page(){
  canvas=document.createElement('canvas');canvas.width=W;canvas.height=H;ctx=canvas.getContext('2d');if(!ctx)throw Error('Unable to generate PDF on this device.');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,W,H);ctx.fillStyle='#171717';ctx.fillRect(0,0,W,240);ctx.fillStyle='#b68332';ctx.fillRect(0,240,W,10);
  const scale=Math.min(180/logo.naturalWidth,160/logo.naturalHeight),lw=logo.naturalWidth*scale,lh=logo.naturalHeight*scale;
  ctx.drawImage(logo,M,40+(160-lh)/2,lw,lh);
  text('OFF STREETS ON SPORTS',M+210,90,34,true,'#fff');text(isInvoice?'INVOICE':'QUOTE & PAYMENT SUMMARY',M+210,147,32,true,'#e1b668');text(ref,M+210,195,24,false,'#fff');
  y=320;
 }
 function finish(){text('Off Streets On Sports  |  '+ref,M,H-65,21,false,'#555');text('Page '+(pages.length+1),W-190,H-65,21,false,'#555');
  const data=Uint8Array.from(atob(canvas.toDataURL('image/jpeg',0.94).split(',')[1]),c=>c.charCodeAt(0));pages.push({width:W,height:H,data});canvas.width=1;canvas.height=1;}
 function space(n){if(y+n>H-125){finish();page();}}
 function line(v,size=28,bold=false,colour='#171717'){space(size+18);text(v,M,y,size,bold,colour);y+=size+14;}
 function block(label,value){space(100);line(label,22,true,'#80581f');ctx.font='28px Arial, sans-serif';
  for(const paragraph of String(value??'').split(/\r?\n/)){let l='';for(const ch of paragraph){const next=l+ch;if(ctx.measureText(next).width>W-2*M&&l){line(l);l=ch;}else l=next;}line(l||' ');}y+=18;}
 page();
 if(isInvoice){block('ISSUE DATE / SUPPLY DATE',o.issue_date+' / '+o.supply_date);block('SUPPLIER',[o.seller_name,o.seller_address,o.seller_contact].join('\n'));block('BILL TO',[o.buyer_name,o.buyer_address].join('\n'));block('ORDER / ACCEPTED QUOTE',o.order_id+' / Revision '+o.quote_revision);block('GOODS AND SERVICES',o.description);}
 else{block('CUSTOMER',o.customer_name);block('ORDER',o.title);block('QUOTE STATUS',o.quote_accepted_revision===o.quote_revision?'Accepted':'Awaiting acceptance');}
 block(isInvoice?'INVOICE TOTAL':'PUBLISHED QUOTE',pounds(total));block(isInvoice?'PAYMENTS RECORDED AT ISSUE':'RECORDED PAID',pounds(paid));block(paid>total?'OVERPAYMENT':'OUTSTANDING BALANCE',pounds(Math.abs(total-paid)));
 block('DOCUMENT NOTE',isInvoice?'No VAT charged. Payments are shown as recorded at issue.':'Quote and payment summary only; not an invoice or payment receipt. Contact offstreetsonsports@gmail.com.');
 finish();const url=URL.createObjectURL(packPdf(pages)),a=document.createElement('a');a.href=url;a.download=ref+'.pdf';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
