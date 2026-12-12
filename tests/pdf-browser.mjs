import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const exec=promisify(execFile);
const dir=await mkdtemp(join(tmpdir(),'oss-pdf-'));
const port=4179,base='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(port),'--strictPort'],{stdio:'ignore'});
try{
 let ready=false;
 for(let i=0;i<100;i++){try{if((await fetch(base+'/tests/pdf-browser.html')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,150));}
 assert.ok(ready,'Isolated test server did not start');
 const {stdout}=await exec(process.env.CHROME_BIN||'google-chrome',['--headless','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--user-data-dir='+join(dir,'chrome'),'--dump-dom','--virtual-time-budget=20000',base+'/tests/pdf-browser.html'],{maxBuffer:24*1024*1024,timeout:90000});
 const match=stdout.match(/<pre id="result">([^<]*)<\/pre>/);assert.ok(match,'Browser did not return fixture results');
 const output=JSON.parse(match[1]);assert.ok(output.ok,output.error);assert.equal(output.data.length,2);
 const destination=process.env.PDF_FIXTURE_OUTPUT||join(dir,'pdfs');await mkdir(destination,{recursive:true});
 for(const [index,name] of ['quote','invoice'].entries()){
  const bytes=Buffer.from(output.data[index],'base64');assert.ok(bytes.length>1000);assert.equal(bytes.subarray(0,8).toString(),'%PDF-1.4');
  const file=join(destination,name+'.pdf');await writeFile(file,bytes);
  const {stdout:info}=await exec('pdfinfo',[file]);const pages=Number(info.match(/^Pages:\s+(\d+)/m)?.[1]);assert.ok(index===0?pages===1:pages>1,'Unexpected PDF page count');
  await exec('pdftoppm',['-r','72','-png',file,join(destination,name)]);
  console.log(name+': valid '+pages+'-page PDF generated and rendered by Poppler');
 }
}finally{server.kill();await rm(dir,{recursive:true,force:true});}
