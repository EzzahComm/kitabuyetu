import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../public');

test('public shell and local assets remain reachable from an independent static host when the API is down', async()=>{
  const allowed=new Map([['/','index.html'],['/styles.css','styles.css'],['/images/editorial-640.webp','images/editorial-640.webp'],['/images/community-640.webp','images/community-640.webp']]);
  const server=createServer(async(req,res)=>{
    if(req.url==='/api/content'){res.writeHead(503);res.end('Simulated outage');return}
    const asset=allowed.get(req.url);
    if(!asset){res.writeHead(404);res.end();return}
    res.writeHead(200);res.end(await readFile(resolve(root,asset)));
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
  try{
    const base=`http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${base}/api/content`)).status,503);
    const page=await fetch(base);assert.equal(page.status,200);const html=await page.text();assert.match(html,/Style with <em>purpose/);assert.match(html,/Marketing/);assert.match(html,/Humanitarian work/);assert.match(html,/data-live-content="off"/);
    for(const path of [...allowed.keys()].slice(1)){const res=await fetch(base+path);assert.equal(res.status,200);assert.ok((await res.arrayBuffer()).byteLength>0)}
  }finally{await new Promise(resolve=>server.close(resolve))}
});
