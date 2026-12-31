const CATEGORIES = new Set(['project','business','collaboration','other']);
const UPSERT = "INSERT INTO contact_rate(day,ip_hash,attempts) VALUES(?,?,1) ON CONFLICT(day,ip_hash) DO UPDATE SET attempts=attempts+1 WHERE contact_rate.attempts < 10 RETURNING attempts";
const encoder = new TextEncoder();
const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u;
const ready = e => Boolean(e.CONTACT_DB && e.CONTACT_IP_SECRET && e.TURNSTILE_SECRET && e.TURNSTILE_SITEKEY && e.CONTACT_RELAY_URL && e.CONTACT_RELAY_SECRET);
function json(body, status=200, headers={}) {
  return Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
}
export function jstDay(now=Date.now()) { return new Date(now+9*3600_000).toISOString().slice(0,10); }
export function retryAfter(now=Date.now()) {
  return Math.max(1, Math.ceil((Date.parse(jstDay(now)+'T00:00:00+09:00')+86400_000-now)/1000));
}
export async function hashIp(secret, day, ip) {
  const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(day+'|'+ip))),x=>x.toString(16).padStart(2,'0')).join('');
}
async function limitedJson(request) {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw Error('invalid');
  if (!request.body) throw Error('invalid');
  const reader=request.body.getReader(); let bytes=0, text=''; const decoder=new TextDecoder();
  try { while (true) {const {done,value}=await reader.read(); if(done)break; bytes+=value.byteLength; if(bytes>30000){await reader.cancel();throw Error('size')}; text+=decoder.decode(value,{stream:true});} text+=decoder.decode(); return JSON.parse(text); }
  finally {reader.releaseLock();}
}
function parse(input) {
  if(!input || typeof input!=='object' || Array.isArray(input)) return null;
  const values={};
  for(const [key,max] of Object.entries({name:100,email:254,category:32,message:5000,token:2048})){
    if(typeof input[key]!=='string'||input[key].length>max||!input[key].trim())return null;
    values[key]=input[key].trim();
  }
  if(!emailPattern.test(values.email)||/[\r\n]/.test(values.email)||!CATEGORIES.has(values.category)||/[\r\n]/.test(values.name))return null;
  return values;
}
async function send(env, data, fetcher, now) {
  const url=new URL(env.CONTACT_RELAY_URL);
  if(url.origin!=='https://script.google.com'||!/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url.pathname))return false;
  const payload=JSON.stringify({at:now,id:crypto.randomUUID(),name:data.name,email:data.email,category:data.category,message:data.message});
  const key=await crypto.subtle.importKey('raw',encoder.encode(env.CONTACT_RELAY_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const signature=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(payload))),b=>b.toString(16).padStart(2,'0')).join('');
  const response=await fetcher(url.href,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({payload,signature}),redirect:'follow'});
  if(!response.ok)return false;
  const result=await response.json().catch(()=>null);
  return result?.ok===true;
}
export async function handle(request, env, {fetcher=fetch, now=Date.now()}={}) {
  if(request.method==='GET')return json({ready:ready(env),sitekey:ready(env)?env.TURNSTILE_SITEKEY:null});
  if(request.method!=='POST')return json({error:'method'},405,{'Allow':'GET, POST'});
  if(!ready(env))return json({error:'unavailable'},503);
  const url=new URL(request.url);
  if(request.headers.get('origin')!==url.origin)return json({error:'origin'},403);
  const ip=request.headers.get('CF-Connecting-IP');
  if(!ip || ip.length>64 || !/^[0-9a-f:.]+$/i.test(ip))return json({error:'unavailable'},503);
  let input; try{input=await limitedJson(request)}catch{return json({error:'invalid'},400)}
  if(typeof input?.website==='string'&&input.website.trim())return json({error:'invalid'},400);
  const data=parse(input); if(!data)return json({error:'invalid'},400);
  try{
    const verified=await fetcher('https://challenges.cloudflare.com/turnstile/v0/siteverify',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:env.TURNSTILE_SECRET,response:data.token,remoteip:ip})});
    if(!verified.ok)return json({error:'verification'},400);
    const token=await verified.json();
    if(token.success!==true||token.hostname!==url.hostname||token.action!=='contact')return json({error:'verification'},400);
    const day=jstDay(now),hash=await hashIp(env.CONTACT_IP_SECRET,day,ip);
    // One atomic reservation before calling the provider. Failed delivery still consumes a reservation.
    const reservation=await env.CONTACT_DB.prepare(UPSERT).bind(day,hash).first();
    if(!reservation)return json({error:'limit'},429,{'Retry-After':String(retryAfter(now))});
    // Old counters are useless after midnight; no raw IP or message saved.
    await env.CONTACT_DB.prepare('DELETE FROM contact_rate WHERE day < ?').bind(day).run();
    if(!await send(env,data,fetcher,now))return json({error:'delivery'},502);
    return json({ok:true});
  }catch{return json({error:'unavailable'},503)}
}
export const onRequest = ({request,env}) => handle(request,env);
