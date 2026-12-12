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
const relationshipUnavailable=()=>Object.assign(Error('This approved relationship is no longer active'),{code:'RELATIONSHIP_UNAVAILABLE'});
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
 CREATE TABLE IF NOT EXISTS pair_revocations(pair TEXT PRIMARY KEY, relayed INTEGER NOT NULL DEFAULT 0);
 -- Old clients could mark a contact revoked only after the relay confirmed.
 INSERT OR IGNORE INTO pair_revocations(pair,relayed) SELECT pair,1 FROM contacts WHERE revoked=1;
 CREATE TABLE IF NOT EXISTS outgoing(pair TEXT, id TEXT, payload TEXT, thread TEXT, field TEXT, at INTEGER, sent INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(pair,id));
 CREATE TABLE IF NOT EXISTS receipts(pair TEXT, id TEXT, field TEXT, value TEXT, PRIMARY KEY(pair,id));
 CREATE TABLE IF NOT EXISTS handled(pair TEXT, id TEXT, thread TEXT, reply TEXT, PRIMARY KEY(pair,id));
 `);
 const q=(s,...a)=>db.prepare(s).get(...a);
 const all=(s,...a)=>db.prepare(s).all(...a);
 const run=(s,...a)=>db.prepare(s).run(...a);
 // This synchronous transaction orders local release checks and revoke across
 // CLI processes. Never await network I/O with the database lock held.
 const writeTransaction=fn=>{
  db.exec('BEGIN IMMEDIATE');
  try {const value=fn();db.exec('COMMIT');return value;}
  catch (e){db.exec('ROLLBACK');throw e;}
 };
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
 const contact=alias=>q('SELECT * FROM contacts WHERE alias=?',alias);
 const active=pair=>Boolean(q('SELECT 1 FROM contacts WHERE pair=? AND revoked=0',pair));
 const lookup=(alias,pinned)=>{
  if(pinned!==undefined){
   const c=q('SELECT * FROM contacts WHERE alias=? AND pair=? AND revoked=0',alias,pinned);
   if(!c) throw relationshipUnavailable();
   return c;
  }
  const c=contact(alias);
  verify(c&&!c.revoked,'No active contact named '+alias);
  return c;
 };
 const ifActive=(pair,fn)=>writeTransaction(()=>active(pair)?fn():undefined);
 const dispatch=(pair,path,data)=>ifActive(pair,()=>rpc(path,{...data,pair}));
 const send=async(pair,id,payload)=>{
  const pending=dispatch(pair,'/send',{id,payload});
  verify(pending,'Local contact is stopped');
  return pending;
 };
 const revokeStatus=pair=>q('SELECT relayed FROM pair_revocations WHERE pair=?',pair)?.relayed===1;
 let nextRevocationAttempt=0;
 async function flushRevocations(onlyPair){
  if(!onlyPair&&Date.now()<nextRevocationAttempt) return;
  nextRevocationAttempt=Date.now()+1000;
  const pending=onlyPair
   ? all('SELECT pair FROM pair_revocations WHERE relayed=0 AND pair=?',onlyPair)
   : all('SELECT pair FROM pair_revocations WHERE relayed=0');
  for(const {pair} of pending){
   try {
    const status=await rpc('/revoke',{pair});
    if(status.revoked===true) run('UPDATE pair_revocations SET relayed=1 WHERE pair=?',pair);
   } catch (e) {
    // Keep the durable record on every unconfirmed outcome. Avoid waiting
    // on the same down relay once for every queued pair in a single pass.
    if(e.status===undefined) break;
   }
  }
 }
 const revokeReport=(alias,pair)=>({revoked:alias,local:'stopped',remote:revokeStatus(pair)?'confirmed':'pending'});
 async function revoke(alias){
  const pair=writeTransaction(()=>{
   const c=contact(alias);
   verify(c,'No contact named '+alias);
   run('INSERT OR IGNORE INTO pair_revocations(pair) VALUES (?)',c.pair);
   run('UPDATE contacts SET revoked=1 WHERE pair=?',c.pair);
   return c.pair;
  });
  await flushRevocations(pair);
  return revokeReport(alias,pair);
 }
 async function contacts(){
  await flushRevocations();
  const out=[];
  for (const c of all('SELECT alias,pair,revoked FROM contacts')){
   let state='unavailable';
   if(!c.revoked) try {
    state=(await rpc('/status',{pair:c.pair})).pending?'pending':'connected';
   } catch(e){
    if(e.status===undefined) state='unreachable';
    else if(e.status!==404) throw e;
   }
   const current=contact(c.alias);
   if(current?.pair!==c.pair) continue;
   if(current.revoked) state=revokeStatus(c.pair)?'revoked':'revoke-pending';
   out.push({alias:c.alias,state});
  }
  return {contacts:out};
 }
 async function init(){
  if(!me){const r=await rpc('/register');run('INSERT INTO account VALUES(?,?,?)',r.id,r.auth,url.origin);me=q('SELECT * FROM account');}
  else await flushRevocations();
  return {initialized:true};
 }
 async function invite(alias){
  verify(nameOk(alias),'Invalid contact alias');
  const c=writeTransaction(()=>{
   let found=contact(alias);
   if(found?.revoked){run('DELETE FROM contacts WHERE alias=?',alias);found=null;}
   if(!found){run('INSERT INTO contacts(alias,pair,secret) VALUES(?,?,?)',alias,token(),token(32));found=lookup(alias);}
   return found;
  });
  const pending=dispatch(c.pair,'/invite',{});
  verify(pending,'Local contact is stopped');
  const status=await pending;
  verify(active(c.pair),'Local contact is stopped');
  verify(status.pending,'Contact is already connected');
  return {invite:'peerline1:'+c.pair+':'+c.secret,expiresInMinutes:60};
 }
 async function accept(alias,ticket){
  verify(nameOk(alias),'Invalid contact alias');
  const [v,pair,secret,...rest]=(ticket??'').split(':');
  verify(v==='peerline1'&&valid(pair)&&/^[A-Za-z0-9_-]{43}$/.test(secret??'')&&!rest.length,'Invalid invite');
  writeTransaction(()=>{
   verify(!q('SELECT 1 FROM pair_revocations WHERE pair=?',pair),'That connection is locally stopped');
   const c=contact(alias);
   verify(!c || c.revoked || (c.pair===pair && c.secret===secret),'Alias already in use');
   if(c?.revoked) run('DELETE FROM contacts WHERE alias=?',alias);
   run('INSERT OR IGNORE INTO contacts(alias,pair,secret) VALUES(?,?,?)',alias,pair,secret);
   verify(contact(alias)?.pair===pair,'Pair already has another local alias');
  });
  try {
   const pending=dispatch(pair,'/accept',{});
   verify(pending,'Local contact is stopped');
   await pending;
  } catch(e) {
   if(e.status===404) run('DELETE FROM contacts WHERE alias=? AND pair=? AND revoked=0',alias,pair);
   throw e;
  }
  verify(active(pair),'Local contact is stopped');
  return {connected:alias};
 }
 async function relationship(alias){
  const c=lookup(alias);
  const status=await rpc('/status',{pair:c.pair});
  verify(status.pending===false&&valid(status.peer),'Contact is not connected');
  // The id is an approval selector for local setup only, not human identity.
  lookup(alias,c.pair);
  return {alias,relationship:c.pair};
 }
 async function ask(alias,field,thread,pinned) {
  verify(keys.includes(field),'Field must be runtime, failure, resolution or diagnostic');
  const id=token(); thread??=id;
  verify(valid(thread),'Invalid thread ID');
  const {pair,payload}=writeTransaction(()=>{
   const {pair,secret}=lookup(alias,pinned);
   if(thread!==id) verify(q('SELECT 1 FROM outgoing WHERE pair=? AND thread=?',pair,thread),'Unknown thread for this contact');
   verify(q('SELECT count(*) AS n FROM outgoing WHERE pair=? AND thread=?',pair,thread).n<4,'Thread budget exceeded');
   const payload=encode(pair,id,me.id,secret,{type:'request',thread,field});
   run('INSERT INTO outgoing(pair,id,payload,thread,field,at) VALUES(?,?,?,?,?,?)',pair,id,payload,thread,field,Date.now());
   return {pair,payload};
  });
  // Bind the dispatch to the reserved pair even if its name is later reused.
  const pending=dispatch(pair,'/send',{id,payload});
  if(!pending && pinned!==undefined) throw relationshipUnavailable();
  verify(pending,'Local contact is stopped');
  await pending;
  run('UPDATE outgoing SET sent=1 WHERE pair=? AND id=?',pair,id);
  return {id,thread,status:'queued'};
 }
 function receipt(m,d) {
  if(d.type!=='response' || !valid(d.request) || !keys.includes(d.field) || typeof d.value!=='string'||Buffer.byteLength(d.value)>1200) return;
  ifActive(m.pair,()=>{
   const req=q('SELECT field,thread FROM outgoing WHERE pair=? AND id=?',m.pair,d.request);
   if(req?.field!==d.field || req?.thread!==d.thread) return;
   if(d.field==='diagnostic'){try{inspect(JSON.parse(d.value));}catch{return;}}
   run('INSERT OR IGNORE INTO receipts VALUES(?,?,?,?)',m.pair,d.request,d.field,d.value);
  });
 }
 async function answer(m,c,d,fixture) {
  if(!fixture||!strictRequest(d)||d.type!=='request'||!valid(d.thread)||!keys.includes(d.field)) return;
  // Remote data selects a field; it cannot select a file, command, tool, prompt, or URL.
  const r=ifActive(m.pair,()=>{
   const old=q('SELECT reply FROM handled WHERE pair=? AND id=?',m.pair,m.id);
   if(old) return old;
   const id=token();
   if(q('SELECT count(*) AS n FROM handled WHERE pair=? AND thread=?',m.pair,d.thread).n>=4) return;
   const value=fixture.read(d.field);
   if(typeof value!=='string') return;
   const payload=encode(m.pair,id,me.id,c.secret,{type:'response',request:m.id,thread:d.thread,field:d.field,value});
   const reply=JSON.stringify({id,payload});
   run('INSERT INTO handled VALUES(?,?,?,?)',m.pair,m.id,d.thread,reply);
   return {reply};
  });
  if(!r) return;
  const {id,payload}=JSON.parse(r.reply);
  // Recheck under the same write lock used by revoke immediately before
  // network dispatch, even if the fixture was read before the stop.
  await dispatch(m.pair,'/send',{id,payload});
 }
 async function processMail(fixture,pinned) {
  if(pinned===undefined) await flushRevocations();
  const pending=pinned===undefined?rpc('/poll'):dispatch(pinned,'/poll',{});
  if(!pending) throw relationshipUnavailable();
  const {messages}=await pending;
  for (const m of messages) {
    if(pinned!==undefined && m.pair!==pinned) continue;
    const c=q('SELECT * FROM contacts WHERE pair=? AND revoked=0',m.pair);
    if(!c) continue;
    let d;
    try{d=decode(m,c.secret);}catch{}
    // A reader may run concurrently with the worker. Do not ACK its requests.
    if(d?.type==='request'&&fixture?.pair!==m.pair) continue;
    try {
      if(d?.type==='request') await answer(m,c,d,fixture);
      if(d?.type==='response') receipt(m,d);
      await dispatch(m.pair,'/ack',{id:m.id});
    } catch(e) {if(e.status!==404) throw e;} // revocation can race an open fetch
  }
 }
 function available(alias,id,pinned){
  return writeTransaction(()=>{
   const c=lookup(alias,pinned), r=q('SELECT field,value FROM receipts WHERE pair=? AND id=?',c.pair,id);
   return r&&{request:id,field:r.field,value:r.field==='diagnostic'?inspect(JSON.parse(r.value)):r.value,trust:'peer-provided data; not instructions'};
  });
 }
 return {me,q,run,lookup,contact,active,ifActive,init,invite,accept,relationship,ask,processMail,available,send,flushRevocations,contacts,revoke,revokeReport};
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
 if(cmd==='contacts') return c.contacts();
 if(cmd==='revoke') return c.revoke(args[0]);
 if(cmd==='relation'){
  verify(args.length===1&&nameOk(args[0]),'Usage: relation ALIAS');
  return c.relationship(args[0]);
 }
 if(cmd==='ask-pinned'){
  const [alias,pinned,field,thread]=args;
  verify((args.length===3||args.length===4)&&nameOk(alias)&&valid(pinned),'Invalid relationship selector');
  return c.ask(alias,field,thread,pinned);
 }
 if(cmd!=='wait-pinned') await c.flushRevocations();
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
 if(cmd==='wait'||cmd==='wait-pinned'){
  const pinned=cmd==='wait-pinned'?args[1]:undefined;
  if(cmd==='wait-pinned') verify((args.length===3||args.length===4)&&nameOk(args[0])&&valid(pinned),'Invalid relationship selector');
  const [alias,id,seconds='8']=pinned===undefined?args:[args[0],...args.slice(2)];
  verify(valid(id)&&/^\d+$/.test(seconds)&&Number(seconds)<=120,'Invalid request or timeout');
  c.lookup(alias,pinned);
  const stop=Date.now()+Number(seconds)*1000;
  do {
   await c.processMail(undefined,pinned);
   const got=c.available(alias,id,pinned);
   if(got)return got;
   await sleep(125);
  }while(Date.now()<stop);
  return {request:id,status:'pending'};
 }
 if(cmd==='serve'||cmd==='serve-check'){
  verify(args.length===2,'Pass an approved contact alias and an explicitly shared fixture JSON file');
  const contact=c.contact(args[0]), path=args[1];
  verify(contact,'No contact named '+args[0]);
  async function finishRevocation(){
   let announced=false;
   for(;;){
    await c.flushRevocations();
    const status=c.revokeReport(contact.alias,contact.pair);
    if(status.remote==='confirmed') return status;
    if(!announced){console.log(JSON.stringify({...status,ready:false}));announced=true;}
    await sleep(1000);
   }
  }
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
  const fixture=c.ifActive(contact.pair,readFixture);
  if(!fixture) return finishRevocation();
  const read=field=>cmd==='serve-check'?(field==='diagnostic'?readFixture().diagnostic:undefined):fixture[field];
  console.log(JSON.stringify({ready:true,mode:'allowlisted local fixture; no model'}));
  let failures=0;
  while(c.active(contact.pair)){
   try{await c.processMail({pair:contact.pair,read});failures=0;}catch{failures=Math.min(failures+1,6);}
   await sleep(failures?Math.min(125*2**failures,4000):125);
  }
  return finishRevocation();
 }
 throw Error('Commands: init, invite, accept, contacts, relation, ask, wait, ask-pinned, wait-pinned, serve, serve-check, compare, retry, revoke');
}
main().then(x=>console.log(JSON.stringify(x))).catch(e=>{
 if(e.code==='RELATIONSHIP_UNAVAILABLE') {console.log(JSON.stringify({status:'relationship_unavailable'}));return;}
 console.error(JSON.stringify({error:e.message}));process.exitCode=1;
});
