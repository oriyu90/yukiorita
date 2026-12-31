import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { handle, jstDay, retryAfter, hashIp } from '../functions/api/contact.js';
const host='test.pages.dev', origin='https://'+host;
const t=Date.parse('2026-12-31T23:59:59+09:00');
const valid={name:'Tester',email:'test@example.com',category:'project',message:'Contact fixture',token:'mock',website:''};
function fixture({fail=false}={}){
 const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('../migrations/0001_contact_rate.sql',import.meta.url),'utf8'));
 let sent=0,verifications=0;
 const adapter={prepare(sql){return {bind(...args){return {async first(){return db.prepare(sql).get(...args)??null},async run(){return db.prepare(sql).run(...args)}}}}}};
 const env={CONTACT_DB:adapter,CONTACT_IP_SECRET:'synthetic-secret-for-unit-tests-only',TURNSTILE_SECRET:'mock-secret',TURNSTILE_SITEKEY:'mock-public',CONTACT_RELAY_SECRET:'synthetic-relay-key-test-only',CONTACT_RELAY_URL:'https://script.google.com/macros/s/TEST/exec'};
 const fetcher=async(url,opt)=>{
  const body=JSON.parse(opt.body);
  if(String(url).includes('siteverify')){verifications++;return Response.json({success:body.response!=='bad',hostname:body.response==='wrong-host'?'other.example':host,action:body.response==='wrong-action'?'other':'contact'})}
  sent++;assert.equal(new URL(url).origin,'https://script.google.com');assert.equal(typeof body.signature,'string');assert.equal(body.signature.length,64);assert.equal('recipient' in JSON.parse(body.payload),false);
  return fail?Response.json({ok:false}):Response.json({ok:true});
 };
 const send=(data=valid,ip='192.0.2.1',now=t,org=origin)=>handle(new Request(origin+'/api/contact',{method:'POST',headers:{'content-type':'application/json','origin':org,'CF-Connecting-IP':ip},body:JSON.stringify(data)}),env,{now,fetcher});
 return {db,env,send,get sent(){return sent},get verifications(){return verifications}};
}
test('actual SQLite conditional reservation accepts only ten concurrent valid requests',async()=>{
 const f=fixture();const res=await Promise.all(Array.from({length:32},()=>f.send()));
 assert.equal(res.filter(r=>r.status===200).length,10);assert.equal(res.filter(r=>r.status===429).length,22);assert.equal(f.sent,10);
 const row=f.db.prepare('SELECT * FROM contact_rate').get();assert.equal(row.attempts,10);assert.equal(row.day,'2026-12-31');assert.equal(row.ip_hash.length,64);assert.notEqual(row.ip_hash,'192.0.2.1');
 assert.equal((await f.send(valid,'192.0.2.2')).status,200);
 assert.equal((await f.send(valid,'192.0.2.1',t+1000)).status,200);
 assert.equal(f.db.prepare('SELECT count(*) n FROM contact_rate WHERE day=?').get('2026-12-31').n,0);
});
test('bad input, origin, honeypot, hostname, action and token consume no reservation',async()=>{
 const f=fixture();
 for(const [v,org] of [[{...valid,email:'bad'},origin],[{...valid,website:'bot'},origin],[{...valid,token:'bad'},origin],[{...valid,token:'wrong-host'},origin],[{...valid,token:'wrong-action'},origin],[valid,'https://other.example']])assert.ok((await f.send(v,'192.0.2.1',t,org)).status>=400);
 assert.equal(f.sent,0);assert.equal(f.db.prepare('SELECT count(*) n FROM contact_rate').get().n,0);
});
test('relay failure never returns false success and consumes reservation',async()=>{const f=fixture({fail:true});const r=await f.send();assert.equal(r.status,502);assert.equal((await r.json()).error,'delivery');assert.equal(f.db.prepare('SELECT attempts FROM contact_rate').get().attempts,1);});
test('JST midnight and keyed hash change',async()=>{assert.equal(jstDay(t),'2026-12-31');assert.equal(jstDay(t+1000),'2027-01-01');assert.equal(retryAfter(t),1);assert.notEqual(await hashIp('test','2026-12-31','192.0.2.1'),await hashIp('test','2027-01-01','192.0.2.1'));});
test('unconfigured endpoint reports unavailable and contains no secrets',async()=>{const res=await handle(new Request(origin+'/api/contact'),{});assert.deepEqual(await res.json(),{ready:false,sitekey:null});});
