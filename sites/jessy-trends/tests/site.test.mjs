import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, statSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../public');
const html=readFileSync(resolve(root,'index.html'),'utf8');
test('prelaunch is explicitly noindex and identifies illustrative content',()=>{assert.match(html,/<meta name="robots" content="noindex, nofollow">/);assert.match(html,/imagery is illustrative/);assert.match(html,/Contact details will be available after owner verification/);assert.doesNotMatch(html,/mailto:|wa\.me\/|mpesa|checkout/i)});
test('all same-page links resolve and local assets exist',()=>{const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));for(const match of html.matchAll(/\bhref="#([^"]+)"/g))assert.ok(ids.has(match[1]),match[1]);for(const match of html.matchAll(/(?:href|src)="([^"#]+)"/g)){const path=match[1];if(/^https:\/\//.test(path))continue;assert.ok(statSync(resolve(root,path)).size>0,path)}});
test('deployment points to the fixed tenant feed, forbids form submission and includes robots directives',()=>{const config=JSON.parse(readFileSync(resolve(root,'../vercel.json'),'utf8'));assert.deepEqual(config.rewrites,[{source:'/api/content',destination:'https://www.kitabuyetu.co.ke/api/public/enterprise-sites/jessytrends.ezzahcomm.co.ke'}]);const headers=config.headers[0].headers;assert.ok(headers.some(h=>h.key==='X-Robots-Tag'&&h.value==='noindex, nofollow'));assert.ok(headers.some(h=>h.key==='Content-Security-Policy'&&h.value.includes("form-action 'none'")))});

test('zero-backend mode is the shipped default with local imagery and a bounded mobile data budget',()=>{
  assert.match(html,/<html lang="en-KE" data-live-content="off">/);
  assert.match(html,/data-live-load hidden/);
  assert.match(html,/loading="lazy"/);
  assert.equal([...html.matchAll(/srcset="([^"]+)"/g)].length,2);
  for(const match of html.matchAll(/srcset="([^"]+)"/g)) for(const part of match[1].split(',')) assert.ok(statSync(resolve(root,part.trim().split(' ')[0])).size>0);
  const core=['index.html','styles.css','site.mjs','content.mjs','live-content.mjs'];
  const bytes=files=>files.reduce((sum,f)=>sum+statSync(resolve(root,f)).size,0);
  assert.ok(bytes([...core,'images/editorial-640.webp'])<60*1024,'mobile first-view budget');
  assert.ok(bytes([...core,'images/editorial-960.webp','images/community-960.webp'])<180*1024,'mobile full-page budget');
  assert.ok(bytes([...core,'images/editorial.webp','images/community.webp'])<300*1024,'desktop full-page budget');
  const headers=readFileSync(resolve(root,'_headers'),'utf8');
  assert.match(headers,/X-Robots-Tag: noindex, nofollow/);
  assert.match(headers,/\/images\/\*\n  Cache-Control: public, max-age=86400/);
});
