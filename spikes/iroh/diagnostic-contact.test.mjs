import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
const here=path.dirname(fileURLToPath(import.meta.url));
function exec(file,args){
 return spawn(process.execPath,['--disable-warning=ExperimentalWarning',path.join(here,file),...args],{env:{HOME:'/nonexistent',LANG:'C'},stdio:['pipe','pipe','pipe']});
}
async function command(...args){
 const p=exec('enrollment.mjs',args);
 let data='',error='';
 p.stdout.on('data',b=>data+=b);p.stderr.on('data',b=>error+=b);
 const [code]=await once(p,'close');
 return {code,result:JSON.parse(code===0?data:error)};
}
import {decodeRequest} from './diagnostic-contact.mjs';
const ref='v'.repeat(32);
const goodRequest={type:'check',request:ref,check:'node_major_compatible'};
test('diagnostic wire request is fixed, canonical, strict and bounded',()=>{
 assert.deepEqual(decodeRequest(Buffer.from(JSON.stringify(goodRequest))),goodRequest);
 for(const invalid of [
  {...goodRequest,file:'example.log'}, {...goodRequest,check:'anything_else'},
  {...goodRequest,type:'exec'}, {...goodRequest,request:''},
  {request:ref,type:'check',check:goodRequest.check},
 ])assert.throws(()=>decodeRequest(Buffer.from(JSON.stringify(invalid))));
 assert.throws(()=>decodeRequest(Buffer.from('{"type":"check","type":"check","request":"'+ref+'","check":"node_major_compatible"}')),/canonical/);
 assert.throws(()=>decodeRequest(Buffer.alloc(129)),/large/);
});

function verifyExistingMcpParser(receipt){
 return new Promise(async(resolve,reject)=>{
  try{
   const parser=process.env.PEERLINE_DIAGNOSTIC_PARSER??path.join(here,'..','hosts','diagnostic_sender.py');
   const script=[
    'import importlib.util,json,sys',
    'spec=importlib.util.spec_from_file_location("peerline_stock_parser",sys.argv[1])',
    'module=importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(module)',
    'receipt=json.load(sys.stdin)',
    'v=module.parse_answer(receipt,receipt["request"])',
    'assert v is not None',
    'print(json.dumps(v))',
   ].join('\n');
   const p=spawn('python3',['-B','-c',script,parser],{env:{PATH:process.env.PATH,HOME:'/nonexistent',LANG:'C'},stdio:['pipe','pipe','pipe']});
   let out='',err='';
   p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);
   p.stdin.end(JSON.stringify(receipt));
   const [code]=await once(p,'close');
   assert.equal(code,0,err);
   resolve(JSON.parse(out));
  }catch(e){reject(e);}
 });
}

test('real independent Iroh workers carry stock diagnostic evidence only with bilateral consent', {timeout:18000}, async t=>{
 const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'peerline-iroh-diagnostic-'));
 const a=path.join(scratch,'a'), b=path.join(scratch,'b'), c=path.join(scratch,'c');
 const jobs=[];
 t.after(async ()=>{
  for(const p of jobs)if(p.exitCode===null&&p.signalCode===null)p.kill('SIGKILL');
  fs.rmSync(scratch,{recursive:true,force:true});
 });
 const owner=async (...args)=>{const r=await command(...args);assert.equal(r.code,0,JSON.stringify(r));return r.result;};
 async function launch(...args){
  const p=exec('diagnostic-contact.mjs',args);jobs.push(p);
  let err='';p.stderr.on('data',d=>err+=d);
  const items=createInterface({input:p.stdout})[Symbol.asyncIterator]();
  const done=once(p,'close');
  const next=async()=>{const x=await items.next();assert.ok(!x.done,'Worker exited: '+err);return JSON.parse(x.value);};
  const addr=await next();
  assert.equal(addr.status,'bound');
  return {p,addr,done,next};
 }
 const [sender,receiver,newcomer]=await Promise.all([owner(a,'id'),owner(b,'id'),owner(c,'id')]);
 assert.notEqual(sender.publicEndpointId,receiver.publicEndpointId);
 await owner(a,'stage','bob',receiver.publicEndpointId);
 await owner(b,'stage','alice',sender.publicEndpointId);
 const unapproved=await launch(a,'ask','bob');
 unapproved.p.stdin.end('{"sockets":["127.0.0.1:1"]}\n');
 assert.deepEqual(await unapproved.next(),{status:'relationship_unavailable',connectAttempts:0,requestWritten:false});
 assert.equal((await unapproved.done)[0],0);
 await owner(a,'approve','bob',receiver.publicEndpointId);
 async function probe(fixture){
  // Actual separated requester and responder. The runner gives the caller only approved route metadata.
  const s=await launch(b,'serve','alice',fixture), r=await launch(a,'ask','bob');
  assert.equal(s.addr.identity,receiver.publicEndpointId);
  assert.equal(r.addr.identity,sender.publicEndpointId);
  r.p.stdin.end(JSON.stringify({sockets:s.addr.sockets})+'\n');
  const [response,audit]=await Promise.all([r.next(),s.next()]);
  assert.equal((await r.done)[0],0);
  assert.equal((await s.done)[0],0);
  return {response,audit};
 }
 const pending=await probe('initial');
 assert.deepEqual(pending.response,{status:'peer_approval_not_confirmed',requestWritten:false});
 assert.deepEqual(pending.audit,{status:'relationship_unavailable',parsedRequests:0});
 await owner(b,'approve','alice',sender.publicEndpointId);
 const {response:first,audit:firstAudit}=await probe('initial');
 assert.deepEqual(firstAudit,{status:'answered',parsedRequests:1});
 const initial=await verifyExistingMcpParser(first);
 assert.equal(initial.result,'fail');assert.equal(initial.freshness,'stale');assert.equal(initial.revision,'a'.repeat(40));
 const {response:second,audit:secondAudit}=await probe('revised');
 assert.deepEqual(secondAudit,{status:'answered',parsedRequests:1});
 const changed=await verifyExistingMcpParser(second);
 assert.equal(changed.actualMajor,22);assert.equal(changed.minimumMajor,22);
 assert.equal(changed.result,'pass');assert.equal(changed.freshness,'fresh');
 assert.equal(changed.revision,'b'.repeat(40));
 assert.notEqual(initial.resultDigest,changed.resultDigest);
 assert.notEqual(initial.snapshotDigest,changed.snapshotDigest);
 assert.match(first.request,/^[A-Za-z0-9_-]{32}$/);
 assert.notEqual(first.request,second.request);
 const rebind=await command(a,'stage','bob',newcomer.publicEndpointId);
 assert.equal(rebind.code,1);
 assert.equal((await owner(a,'lookup','bob')).peer,receiver.publicEndpointId);
 await owner(b,'revoke','alice');
 const revoked=await probe('revised');
 assert.deepEqual(revoked.response,{status:'peer_approval_not_confirmed',requestWritten:false});
 assert.deepEqual(revoked.audit,{status:'relationship_unavailable',parsedRequests:0});
 assert.equal((await command(b,'approve','alice',sender.publicEndpointId)).code,1);
 t.diagnostic('Existing Python MCP evidence parser accepted stale initial and fresh revised observations from independent real Iroh workers; no artifact or model contents were used.');
});
