import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {inspectReceipt} from './protocol.mjs';
import {bootstrap,assign,replaceConsumer,sample} from './corpus.mjs';
const here=dirname(fileURLToPath(import.meta.url));
const temp=t=>{
 const p=fs.mkdtempSync(join(os.tmpdir(),'peerline-retry-'));
 t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p;
};
async function command(bin,args,cwd,input=''){
 const child=spawn(bin,args,{cwd,stdio:['pipe','pipe','pipe'],env:{PATH:process.env.PATH,HOME:'/nonexistent',LANG:'C'}});
 const out=[],err=[];
 child.stdout.on('data',p=>out.push(p));child.stderr.on('data',p=>err.push(p));
 child.stdin.end(input);
 const [code]=await once(child,'close');
 return {code,stdout:Buffer.concat(out).toString().trim(),stderr:Buffer.concat(err).toString().trim()};
}
const worker=(role,dir,input)=>command(process.execPath,[join(here,'worker.mjs'),role,'.'],dir,input);
async function score(homes,value){
 const r=await command('python3',['-B',join(here,'scorer.py'),'.'],homes.scorer,JSON.stringify(value));
 return {code:r.code,result:JSON.parse(r.stdout)};
}
async function check(homes){
 const p=await worker('producer',homes.producer);
 assert.equal(p.code,0,p.stderr);
 const c=await worker('consumer',homes.consumer,p.stdout);
 assert.equal(c.code,0,c.stderr);
 const receipt=JSON.parse(c.stdout);
 const s=await score(homes,receipt);
 assert.equal(s.code,0,JSON.stringify(s));
 assert.deepEqual(s.result,{correct:true,mismatchedFields:[]});
 return {p:p.stdout,receipt};
}
test('post-bootstrap private randomized scenario decisions match an independent event scorer', {timeout:20000}, async t=>{
 const base=temp(t);
 let checks=0;
 async function run(i){
  const caseDir=join(base,String(i));fs.mkdirSync(caseDir,{mode:0o700});
  const homes=bootstrap(caseDir);
  assert.deepEqual(fs.readdirSync(homes.producer),[]);
  assert.deepEqual(fs.readdirSync(homes.consumer),[]);
  const values=sample();assign(homes,values); // Random choices occur after bootstrap, not in the worker code.
  const {receipt}=await check(homes);
  assert.equal(inspectReceipt(values.producer,receipt).freshness,'fresh');
  assert.notEqual(homes.producer,homes.consumer);
  assert.deepEqual(fs.readdirSync(homes.producer),['producer.json']);
  assert.deepEqual(fs.readdirSync(homes.consumer),['consumer.json']);
  assert.deepEqual(fs.readdirSync(homes.scorer),['oracle.json']);
  checks++;
 }
 for(let i=0;i<18;i+=3)await Promise.all([run(i),run(i+1),run(i+2)]);
 t.diagnostic(checks+' randomized two-process scenario decisions passed the independent Python oracle.');
});
test('same synthetic HEAD; revised unpushed behavior flips answer and updates evidence', {timeout:10000},async t=>{
 const homes=bootstrap(temp(t));
 const {producer,consumer}=sample();
 Object.assign(producer,{retry:true,clientKey:'rotate',tenant:'same',delaySeconds:5});
 Object.assign(consumer,{dedupe:'none',scope:'tenant',windowSeconds:30,observedAt:'2026-12-12T12:00:00.000Z'});
 assign(homes,{producer,consumer});
 const {p,receipt:before}=await check(homes);
 assert.equal(before.decision,'duplicate');
 assert.equal(before.reason,'dedupe_disabled');
 // Preserve the exact synthetic HEAD and private nonce; actual policy change must alter evidence revision.
 replaceConsumer(homes,{...consumer,dedupe:'job_id',observedAt:'2026-12-12T12:01:00.000Z'});
 const {receipt:after}=await check(homes);
 assert.equal(after.decision,'deduped');assert.equal(after.reason,'matching_record');
 assert.equal(after.committedHead,before.committedHead);
 assert.notEqual(after.snapshotRevision,before.snapshotRevision);
 assert.notEqual(after.observedAt,before.observedAt);
 assert.notEqual(after.decisionDigest,before.decisionDigest);
 const stale=await score(homes,before);
 assert.equal(stale.code,1);assert.ok(stale.result.mismatchedFields.includes('snapshotRevision'));
 const wrong=await score(homes,{...after,decision:'duplicate'});
 assert.equal(wrong.code,1);assert.deepEqual(wrong.result.mismatchedFields,['decision']);
 const request=JSON.parse(p);
 assert.equal(inspectReceipt(request,after,Date.parse('2026-12-12T12:00:29.000Z')).freshness,'future');
 assert.equal(inspectReceipt(request,after,Date.parse('2026-12-12T12:01:00.000Z')).freshness,'fresh');
 assert.equal(inspectReceipt(request,after,Date.parse('2026-12-12T12:06:00.001Z')).freshness,'stale');
 assert.throws(()=>inspectReceipt(request,{...after,observedAt:before.observedAt}),/Inconsistent/);
 assert.throws(()=>inspectReceipt(request,{...after,extra:'peer free text'}),/Invalid/);
 for(const unknown of [
  JSON.stringify({...request,file:'../scorer/oracle.json'}),JSON.stringify({...request,check:'exec'}),
  JSON.stringify({...request,delaySeconds:1e10}),p.replace('{"check"','{"check":"retry_duplicate_risk","check"'),
  'x'.repeat(257),
 ]){
  const refusal=await worker('consumer',homes.consumer,unknown);
  assert.equal(refusal.code,1);assert.equal(refusal.stdout,'');
  assert.equal(refusal.stderr,'{"status":"rejected"}');
 }
});
test('expiry boundary, retry disabled, changed tenant and changed key have explicit typed results', {timeout:12000},async t=>{
 const dir=temp(t);
 const cases=[
  [{retry:true,delaySeconds:29,tenant:'same',clientKey:'reuse'},'deduped','matching_record'],
  [{retry:true,delaySeconds:30,tenant:'same',clientKey:'reuse'},'duplicate','window_expired'],
  [{retry:false,delaySeconds:30,tenant:'different',clientKey:'rotate'},'not_retried','no_retry'],
  [{retry:true,delaySeconds:5,tenant:'different',clientKey:'reuse'},'duplicate','partition_changed'],
  [{retry:true,delaySeconds:5,tenant:'same',clientKey:'rotate'},'duplicate','key_changed'],
 ];
 for(const [i,[input,decision,reason]] of cases.entries()){
  const base=join(dir,String(i));fs.mkdirSync(base,{mode:0o700});const homes=bootstrap(base);
  const v=sample();Object.assign(v.producer,input);Object.assign(v.consumer,{dedupe:'client_key',scope:'tenant',windowSeconds:30});
  assign(homes,v);
  const {receipt}=await check(homes);
  assert.equal(receipt.decision,decision);
  assert.equal(receipt.reason,reason);
 }
});
