import test from 'node:test';
import assert from 'node:assert/strict';
import { requestPublishedFeed } from '../public/live-content.mjs';
import { hostname } from '../public/content.mjs';

const valid = { hostname, brand: {name:'Jessy Trends'}, site: {headline:'Latest collection', products:[], events:[], campaign:''} };
test('static mode makes zero backend requests', async () => {
  let calls = 0;
  assert.deepEqual(await requestPublishedFeed({fetcher:()=>{calls++;throw new Error('offline')}}),{status:'static'});
  assert.equal(calls,0);
});
test('optional live content is requested only once without storage or credentials', async () => {
  let calls=0;
  const result=await requestPublishedFeed({enabled:true,fetcher:async (url, init)=>{
    calls++; assert.equal(url,'/api/content'); assert.equal(init.cache,'no-store'); assert.equal(init.credentials,'omit'); assert.ok(init.signal); return {ok:true,status:200,json:async()=>valid};
  }});
  assert.equal(calls,1);assert.equal(result.status,'ready');assert.equal(result.feed.headline,'Latest collection');
});
test('down, missing, malformed and wrong-tenant upstream fail without stale data or retry', async () => {
  const cases=[
    [async()=>{throw new Error('offline')},'unavailable'],
    [async()=>({ok:false,status:503}),'unavailable'],
    [async()=>({ok:false,status:404}),'unpublished'],
    [async()=>({ok:true,status:200,json:async()=>{throw new Error('invalid json')}}),'unavailable'],
    [async()=>({ok:true,status:200,json:async()=>({...valid,hostname:'other.example.com'})}),'unavailable'],
  ];
  for(const [fetcher,status] of cases){let calls=0;const actual=await requestPublishedFeed({enabled:true,fetcher:async()=>{calls++;return fetcher()}});assert.deepEqual(actual,{status});assert.equal(calls,1)}
});

test('Truehost direct mode uses only the fixed central HTTPS published feed without a paid proxy', async () => {
  let calls = 0;
  const result = await requestPublishedFeed({ enabled: true, direct: true, fetcher: async (url, init) => {
    calls++; assert.equal(url, `https://www.kitabuyetu.co.ke/api/public/enterprise-sites/${hostname}`);
    assert.equal(init.credentials, 'omit'); assert.equal(init.redirect, 'error');
    return { ok: true, status: 200, json: async () => valid };
  }});
  assert.equal(calls, 1); assert.equal(result.status, 'ready');
});
