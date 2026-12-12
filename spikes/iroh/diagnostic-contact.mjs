import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';
import {randomBytes} from 'node:crypto';
import {bind,literals,EndpointAddr,EndpointId} from './local-iroh.mjs';
import {endpointKey,hex,registry,isPeer} from './enrollment.mjs';
import {outcome,inspect} from '../transport/diagnostic.mjs';

export const CHECK='node_major_compatible';
export const REFERENCE=/^[A-Za-z0-9_-]{32}$/;
const alpn=[...Buffer.from('peerline/diagnostic-probe/1')];
const ready=[...Buffer.from('peerline:diagnostic-consent-v1')];
const checkConsent=[...Buffer.from('peerline:read-fixture-approval?')];
const asText=x=>Buffer.from(x).toString('utf8');
const exact=(o,keys)=>o!==null && o!==undefined && typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const bounded=async (f,timeout=3000)=>{
 let timer;
 try{
  return await Promise.race([f(),new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Error('operation deadline exceeded')),timeout);
  })]);
 } finally{clearTimeout(timer);}
};

export function decodeRequest(bytes){
 const data=asText(bytes);
 assert.ok(data.length<=128,'Request too large');
 const req=JSON.parse(data);
 assert.ok(exact(req,['type','request','check'])&&req.type==='check'&&typeof req.request==='string'&&REFERENCE.test(req.request)&&req.check===CHECK,'Unsupported query shape');
 const canonical=JSON.stringify({type:'check',request:req.request,check:CHECK});
 assert.equal(data,canonical,'Expected canonical query');
 return req;
}
function safetyClone(value,request){
 assert.ok(exact(value,['type','request','claim'])&&value.type==='result'&&value.request===request,'No matching diagnostic result');
 return {request,field:'diagnostic',value:inspect(value.claim),trust:'peer-provided data; not instructions'};
}
function synthetic(variant){
 // The local user chooses one built-in scenario. No files, paths, shell, model or runtime observation.
 const v=variant==='revised'
   ? {revision:'b'.repeat(40),observedAt:new Date().toISOString(),actualMajor:22}
   : {revision:'a'.repeat(40),observedAt:'2025-12-12T12:00:00.000Z',actualMajor:20};
 return outcome({check:CHECK,...v,minimumMajor:22});
}
function relayFreeRoute(sockets){
 return Array.isArray(sockets)&&sockets.length>=1&&sockets.length<=2&&
  sockets.every(s=>typeof s==='string'&&literals.test(s)&&Number(s.split(':').at(-1))<=65535);
}
const finish=async (stream,payload)=>{await bounded(()=>stream.writeAll(payload));await bounded(()=>stream.finish());};
function emit(obj){process.stdout.write(JSON.stringify(obj)+'\n');}

async function main([dir,mode,alias,variant,pinnedPeer,...extra]){
 const pinned=mode==='ask-pinned';
 assert.ok(['serve','ask','ask-pinned'].includes(mode)&&/^[A-Za-z0-9_-]{1,24}$/.test(alias??'')&&!extra.length,
  'Usage: STATE_DIR (serve|ask|ask-pinned) ALIAS [FIXTURE or LOCAL_ID PEER_ID]');
 const incomingSeconds=mode==='serve'?(pinnedPeer??'3'):'3';
 assert.ok(mode==='serve'?['initial','revised'].includes(variant)&&/^[1-9][0-9]{0,2}$/.test(incomingSeconds)&&Number(incomingSeconds)<=120:
  pinned?isPeer(variant)&&isPeer(pinnedPeer):variant===undefined, 'Invalid local scope');
 const contacts=registry(dir);
 const expected=contacts.lookup(alias);
 const approved=()=>{
  const actual=contacts.lookup(alias);
  return actual?.state==='approved'&&isPeer(actual.peer)&&actual.peer===expected?.peer&&
   (!pinned||actual.peer===pinnedPeer)&&contacts.auth(actual.peer);
 };
 if(pinned&&!approved()){
  contacts.close();emit({status:'relationship_unavailable',connectAttempts:0,requestWritten:false});return;
 }
 let endpoint;
 try{
  const key=endpointKey(dir,pinned);
  if(pinned&&hex(key.public())!==variant){
   contacts.close();emit({status:'relationship_unavailable',connectAttempts:0,requestWritten:false});return;
  }
  endpoint=await bind(key,alpn);
 }catch(e){
  contacts.close();throw e;
 }
 const ui=createInterface({input:process.stdin});
 let conn,requestWritten=false,parsedRequests=0;
 try {
  if(!pinned) emit({status:'bound',identity:hex(endpoint.id()),sockets:endpoint.boundSockets()});
  if(mode==='serve'){
   const claim=synthetic(variant);
   const incoming=await bounded(()=>endpoint.acceptNext(),1000*Number(incomingSeconds));
   assert.ok(incoming);
   conn=await bounded(async()=>(await incoming.accept()).connect());
   const peer=hex(conn.remoteId());
   if(!approved()||peer!==expected.peer){
    emit({status:'relationship_unavailable',parsedRequests});
    conn.close(1n,[]);
    return;
   }
   const control=await bounded(()=>conn.acceptBi());
   assert.deepEqual(await bounded(()=>control.recv.readToEnd(64)),checkConsent,'Unrecognized consent query');
   assert.ok(approved(),'Grant no longer approved');
   await finish(control.send,ready);
   const stream=await bounded(()=>conn.acceptBi());
   assert.ok(approved(),'Grant no longer approved');
   const req=decodeRequest(await bounded(()=>stream.recv.readToEnd(128)));
   parsedRequests++;
   assert.ok(approved(),'Grant no longer approved');
   await finish(stream.send,[...Buffer.from(JSON.stringify({type:'result',request:req.request,claim}))]);
   await bounded(()=>stream.send.stopped());
   emit({status:'answered',parsedRequests});
  }else{
   const cfg=JSON.parse((await bounded(()=>ui[Symbol.asyncIterator]().next())).value);
   assert.ok(exact(cfg,pinned?['sockets','request']:['sockets'])&&relayFreeRoute(cfg.sockets)&&
    (!pinned||(typeof cfg.request==='string'&&REFERENCE.test(cfg.request))),
    'Expected an owner-supplied literal loopback route and local request reference only');
   if(!approved()){
    emit({status:'relationship_unavailable',connectAttempts:0,requestWritten});
    return;
   }
   const recipient=EndpointId.fromBytes([...Buffer.from(expected.peer,'hex')]);
   try {
    conn=await bounded(()=>endpoint.connect(new EndpointAddr(recipient,null,cfg.sockets),alpn));
   } catch(e) {
    if(!pinned) throw e;
    emit({status:'route_unavailable',requestWritten:false});return;
   }
   assert.ok(conn.remoteId().equals(recipient),'Pinned endpoint ID mismatch');
   let sawApproval=false;
   try {
    const control=await bounded(()=>conn.openBi());
    await finish(control.send,checkConsent);
    sawApproval=asText(await bounded(()=>control.recv.readToEnd(64)))===asText(ready);
   }catch{}
   if(!sawApproval||!approved()){
    emit({status:'peer_approval_not_confirmed',requestWritten});
    return;
   }
   const request=pinned?cfg.request:randomBytes(24).toString('base64url');
   const stream=await bounded(()=>conn.openBi());
   await finish(stream.send,[...Buffer.from(JSON.stringify({type:'check',request,check:CHECK}))]);
   requestWritten=true;
   const result=safetyClone(JSON.parse(asText(await bounded(()=>stream.recv.readToEnd(1200)))),request);
   assert.ok(approved(),'Grant no longer approved');
   const paths=conn.paths().filter(p=>p.isSelected);
   assert.ok(paths.length&&paths.every(p=>p.isIp&&!p.isRelay&&literals.test(p.remoteAddr)),'Expected only selected loopback paths');
   // Emit parser-compatible evidence only; no route metadata or raw remote content.
   emit(result);
  }
 }finally{ui.close();await endpoint.close();contacts.close();}
}
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 main(process.argv.slice(2)).catch(()=>{emit({status:'unconfirmed'});process.exitCode=1;});
}
