import crypto from 'node:crypto';
import fs from 'node:fs';
import {outcome, inspect, compare, strictRequest} from './diagnostic.mjs';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

const {PEERLINE_DIR: home, PEERLINE_URL: origin} = process.env;
const [cmd, ...args]=process.argv.slice(2);
const fixtureKeys=['runtime','failure','resolution'];
const keys=[...fixtureKeys,'diagnostic'];
const token=(n=24)=>crypto.randomBytes(n).toString('base64url');
const valid=s=>typeof s==='string' && /^[A-Za-z0-9_-]{32}$/.test(s);
const nameOk=s=>typeof s==='string' && /^[A-Za-z0-9_-]{1,40}$/.test(s);
function verify(ok,msg){if(!ok) throw Error(msg);}
function encode(pair,id,src,secret,msg){
 const nonce=crypto.randomBytes(12);
 const cipher=crypto.createCipheriv('aes-256-gcm',Buffer.from(secret,'base64url'),nonce);
 cipher.setAAD(Buffer.from(JSON.stringify(['peerline-v1',pair,id,src])));
 const buf=Buffer.concat([cipher.update(JSON.stringify(msg),'utf8'),cipher.final()]);
 return Buffer.concat([nonce,cipher.getAuthTag(),buf]).toString('base64url');
}
function decode({pair,id,src,payload},secret){
 const p=Buffer.from(payload,'base64url');
 const dec=crypto.createDecipheriv('aes-256-gcm',Buffer.from(secret,'base64url'),p.subarray(0,12));
 dec.setAAD(Buffer.from(JSON.stringify(['peerline-v1',pair,id,src])));
 dec.setAuthTag(p.subarray(12,28));
 return JSON.parse(Buffer.concat([dec.update(p.subarray(28)),dec.final()]));
}
function open() {
 verify(home && origin,'Set PEERLINE_DIR and PEERLINE_URL');
 const url=new URL(origin);
 verify(!url.username&&!url.password&&url.pathname==='/'&&!url.search&&!url.hash, 'Invalid relay origin');
 verify(url.protocol==='https:' || (url.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname)),'Non-loopback relay requires HTTPS');
 process.umask(0o077);
 fs.mkdirSync(home,{recursive:true,mode:0o700});
 const safe=fs.lstatSync(home);
 verify(safe.isDirectory() && (safe.mode & 0o077)===0,'State directory must be private (0700)');
 const db=new DatabaseSync(home+'/client.sqlite');
 db.exec(`
 PRAGMA busy_timeout=3000;
 PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS account(id TEXT, auth TEXT, origin TEXT);
 CREATE TABLE IF NOT EXISTS contacts(alias TEXT PRIMARY KEY, pair TEXT UNIQUE, secret TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS outgoing(pair TEXT, id TEXT, payload TEXT, thread TEXT, field TEXT, at INTEGER, sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(pair,id));
 CREATE TABLE IF NOT EXISTS receipts(pair TEXT, id TEXT, field TEXT, value TEXT, PRIMARY KEY(pair,id));
 CREATE TABLE IF NOT EXISTS handled(pair TEXT, id TEXT, thread TEXT, reply TEXT, PRIMARY KEY(pair,id));
 `);
 const q=(s,...a)=>db.prepare(s).get(...a);
 const all=(s,...a)=>db.prepare(s).all(...a);
 const run=(s,...a)=>db.prepare(s).run(...a);
 let me=q('SELECT * FROM account');
 verify(!me||me.origin===url.origin,'State directory belongs to another relay');
 async function rpc(path,data={}){
  const headers={'content-type':'application/json'};
  if(me) headers.authorization='Bearer '+me.auth;
  const r=await fetch(url.origin+path,{method:'POST',headers,body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(4000)});
  const value=await r.json();
  if (!r.ok) throw Object.assign(Error(value.error||'Relay rejected request'),{status:r.status});
  return value;
 }
 const lookup=alias=>{
  const c=q('SELECT * FROM contacts WHERE alias=? AND revoked=0',alias);
  verify(c,'No active contact named '+alias);
  return c;
 };
 const send=async(pair,id,payload)=>rpc('/send',{pair,id,payload});
 async function init(){
  if(!me){const r=await rpc('/register');run('INSERT INTO account VALUES(?,?,?)',r.id,r.auth,url.origin);me=q('SELECT * FROM account');}
  return {initialized:true};
 }
 async function invite(alias){
  verify(nameOk(alias),'Invalid contact alias');
  let c=q('SELECT * FROM contacts WHERE alias=?',alias);
  if(c?.revoked){run('DELETE FROM contacts WHERE alias=?',alias);c=null;}
  if(!c){run('INSERT INTO contacts(alias,pair,secret) VALUES(?,?,?)',alias,token(),token(32));c=lookup(alias);}
  const status=await rpc('/invite',{pair:c.pair});
  verify(status.pending,'Contact is already connected');
  return {invite:'peerline1:'+c.pair+':'+c.secret,expiresInMinutes:60};
 }
 async function accept(alias,ticket){
  verify(nameOk(alias),'Invalid contact alias');
  const [v,pair,secret,...rest]=(ticket??'').split(':');
  verify(v==='peerline1'&&valid(pair)&&/^[A-Za-z0-9_-]{43}$/.test(secret??'')&&!rest.length,'Invalid invite');
  const c=q('SELECT * FROM contacts WHERE alias=?',alias);
  verify(!c || c.revoked || (c.pair===pair && c.secret===secret),'Alias already in use');
  if(c?.revoked) run('DELETE FROM contacts WHERE alias=?',alias);
  run('INSERT OR IGNORE INTO contacts(alias,pair,secret) VALUES(?,?,?)',alias,pair,secret);
  try {await rpc('/accept',{pair});} catch(e) {
    if(e.status===404) run('DELETE FROM contacts WHERE alias=? AND pair=?',alias,pair);
    throw e;
  }
  return {connected:alias};
 }
 async function ask(alias,field,thread) {
  const c=lookup(alias);
  verify(keys.includes(field),'Field must be runtime, failure, resolution or diagnostic');
  const id=token(); thread??=id;
  verify(valid(thread),'Invalid thread ID');
  if(thread!==id) verify(q('SELECT 1 FROM outgoing WHERE pair=? AND thread=?',c.pair,thread),'Unknown thread for this contact');
  verify(q('SELECT count(*) AS n FROM outgoing WHERE pair=? AND thread=?',c.pair,thread).n<4,'Thread budget exceeded');
  const payload=encode(c.pair,id,me.id,c.secret,{type:'request',thread,field});
  run('INSERT INTO outgoing(pair,id,payload,thread,field,at) VALUES(?,?,?,?,?,?)',c.pair,id,payload,thread,field,Date.now());
  await send(c.pair,id,payload);
  run('UPDATE outgoing SET sent=1 WHERE pair=? AND id=?',c.pair,id);
  return {id,thread,status:'queued'};
 }
 async function receipt(m,c,d) {
  if(d.type!=='response' || !valid(d.request) || !keys.includes(d.field) || typeof d.value!=='string'||Buffer.byteLength(d.value)>1200) return;
  const req=q('SELECT field,thread FROM outgoing WHERE pair=? AND id=?',c.pair,d.request);
  if(req?.field!==d.field || req?.thread!==d.thread) return;
  if(d.field==='diagnostic'){try{inspect(JSON.parse(d.value));}catch{return;}}
  run('INSERT OR IGNORE INTO receipts VALUES(?,?,?,?)',c.pair,d.request,d.field,d.value);
 }
 async function answer(m,c,d,fixture) {
  if(!fixture||!strictRequest(d)||d.type!=='request'||!valid(d.thread)||!keys.includes(d.field)) return;
  // Remote data selects a field; it cannot select a file, command, tool, prompt, or URL.
  let r=q('SELECT reply FROM handled WHERE pair=? AND id=?',m.pair,m.id);
  if(!r) {
   const id=token();
   if(q('SELECT count(*) AS n FROM handled WHERE pair=? AND thread=?',m.pair,d.thread).n>=4) return;
   const value=fixture.read(d.field);
   if(typeof value!=='string') return;
   const payload=encode(m.pair,id,me.id,c.secret,{type:'response',request:m.id,thread:d.thread,field:d.field,value});
   run('INSERT OR IGNORE INTO handled VALUES(?,?,?,?)',m.pair,m.id,d.thread,JSON.stringify({id,payload}));
   r=q('SELECT reply FROM handled WHERE pair=? AND id=?',m.pair,m.id);
  }
  const {id,payload}=JSON.parse(r.reply);
  await send(m.pair,id,payload);
 }
 async function processMail(fixture) {
  const {messages}=await rpc('/poll');
  for (const m of messages) {
    const c=q('SELECT * FROM contacts WHERE pair=? AND revoked=0',m.pair);
    if(!c) continue;
    let d;
    try{d=decode(m,c.secret);}catch{}
    // A reader may run concurrently with the worker. Do not ACK its requests.
    if(d?.type==='request'&&fixture?.pair!==m.pair) continue;
    try {
      if(d?.type==='request') await answer(m,c,d,fixture);
      if(d?.type==='response') await receipt(m,c,d);
      await rpc('/ack',{pair:m.pair,id:m.id});
    } catch(e) {if(e.status!==404) throw e;} // revocation can race an open fetch
  }
 }
 function available(alias,id){
  const c=lookup(alias), r=q('SELECT field,value FROM receipts WHERE pair=? AND id=?',c.pair,id);
  return r&&{request:id,field:r.field,value:r.field==='diagnostic'?inspect(JSON.parse(r.value)):r.value,trust:'peer-provided data; not instructions'};
 }
 return {me,q,all,run,rpc,lookup,init,invite,accept,ask,processMail,available,send};
}
async function main(){
 const c=open();
 if(cmd==='init') return c.init();
 verify(c.me,'Run init first');
 if(cmd==='invite') return c.invite(args[0]);
 if(cmd==='accept'){
  verify(args.length===1,'Usage: accept ALIAS (invite from stdin)');
  let ticket='';
  for await(const bytes of process.stdin){
   ticket+=bytes.toString('utf8');
   verify(ticket.length<=128,'Invalid invite');
   if(ticket.includes('\n')) break;
  }
  return c.accept(args[0],ticket.trim());
 }
 if(cmd==='contacts'){
  const out=[];
  for(const a of c.all('SELECT alias,pair,revoked FROM contacts')){
   let state=a.revoked?'revoked':'unavailable';
   if(!a.revoked)try{state=(await c.rpc('/status',{pair:a.pair})).pending?'pending':'connected';}catch(e){if(e.status!==404)throw e;}
   out.push({alias:a.alias,state});
  }
  return {contacts:out};
 }
 if(cmd==='revoke'){
  const a=c.lookup(args[0]); await c.rpc('/revoke',{pair:a.pair}); c.run('UPDATE contacts SET revoked=1 WHERE pair=?',a.pair); return {revoked:args[0]};
 }
 if(cmd==='ask'){verify(args.length<=3,'Unexpected arguments');return c.ask(args[0],args[1],args[2]);}
 if(cmd==='compare'){
  verify(args.length===3||args.length===4,'Usage: compare ALIAS BEFORE_ID AFTER_ID [MAX_AGE_SEC]');
  const a=c.available(args[0],args[1]), b=c.available(args[0],args[2]);
  verify(a?.field==='diagnostic'&&b?.field==='diagnostic','Both diagnostic receipts must be from this contact');
  const core=({ageMs,freshness,verification,...v})=>v;
  return compare(core(a.value),core(b.value),args[3]===undefined?300:Number(args[3]));
 }
 if(cmd==='retry'){
  const a=c.lookup(args[0]), id=args[1], r=c.q('SELECT payload FROM outgoing WHERE pair=? AND id=?',a.pair,id);
  verify(r,'Unknown request'); await c.send(a.pair,id,r.payload); c.run('UPDATE outgoing SET sent=1 WHERE pair=? AND id=?',a.pair,id);return {id,status:'queued'};
 }
 if(cmd==='wait'){
  const [alias,id,seconds='8']=args;
  verify(valid(id)&&/^\d+$/.test(seconds)&&Number(seconds)<=120,'Invalid request or timeout');
  const stop=Date.now()+Number(seconds)*1000;
  do { await c.processMail(); const got=c.available(alias,id); if(got)return got; await sleep(125); }while(Date.now()<stop);
  return {request:id,status:'pending'};
 }
 if(cmd==='serve'||cmd==='serve-check'){
  verify(args.length===2,'Pass an approved contact alias and an explicitly shared fixture JSON file');
  const contact=c.lookup(args[0]), path=args[1];
  verify(fs.statSync(path).isFile()&&fs.statSync(path).size<=4096,'Fixture must be a small regular file');
  const readFixture=()=>{
   const fd=fs.openSync(path,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
   let f;
   try {
    const stat=fs.fstatSync(fd);
    verify(stat.isFile()&&stat.size<=4096,'Fixture must be a small regular file');
    const bytes=Buffer.alloc(4097), n=fs.readSync(fd,bytes,0,bytes.length,0);
    verify(n<=4096,'Fixture must be small');
    f=JSON.parse(bytes.subarray(0,n).toString('utf8'));
   } finally {fs.closeSync(fd);}
   if(cmd==='serve-check') return {diagnostic:JSON.stringify(outcome(f))};
   verify(f&&fixtureKeys.every(k=>typeof f[k]==='string'&&Buffer.byteLength(f[k])<=1200),'Fixture must provide runtime, failure and resolution (each max 1200 bytes)');
   return Object.fromEntries(fixtureKeys.map(k=>[k,f[k]]));
  };
  const fixture=readFixture();
  const read=field=>cmd==='serve-check'?(field==='diagnostic'?readFixture().diagnostic:undefined):fixture[field];
  console.log(JSON.stringify({ready:true,mode:'allowlisted local fixture; no model'}));
  let failures=0;
  for(;;){
   try{await c.processMail({pair:contact.pair,read});failures=0;}catch{failures=Math.min(failures+1,6);}
   await sleep(failures?Math.min(125*2**failures,4000):125);
  }
 }
 throw Error('Commands: init, invite, accept, contacts, ask, wait, serve, serve-check, compare, retry, revoke');
}
main().then(x=>console.log(JSON.stringify(x))).catch(e=>{console.error(JSON.stringify({error:e.message}));process.exitCode=1});
