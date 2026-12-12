import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import os from 'node:os';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
const here=dirname(fileURLToPath(import.meta.url));
const adjacentRetry=join(here,'..','retry'); // Repo layout: benchmarks/coopagents beside benchmarks/retry.
const benchmark=resolve(process.env.PEERLINE_RETRY_BENCH??
 (fs.existsSync(join(adjacentRetry,'corpus.mjs'))?adjacentRetry:join(here,'..','peerline-retry-bench')));
const wheel=resolve(process.env.COOPAGENTS_PINNED_WHEEL??'/tmp/peerline-coopagents-wheel/coopagents-1.0.0-py3-none-any.whl');
const {bootstrap,assign,replaceConsumer,sample}=await import(pathToFileURL(join(benchmark,'corpus.mjs')));
const {inspectReceipt}=await import(pathToFileURL(join(benchmark,'protocol.mjs')));
function child(bin,args,cwd,input=''){
 return new Promise(async (yes,no)=>{
  const start=performance.now();
  try{
   const p=spawn(bin,args,{cwd,env:{PATH:process.env.PATH,HOME:cwd,TMPDIR:cwd,LANG:'C',NO_PROXY:'*'},stdio:['pipe','pipe','pipe']});
   const out=[],err=[];
   p.stdout.on('data',d=>out.push(d));p.stderr.on('data',d=>err.push(d));
   p.stdin.end(input);
   const killed=setTimeout(()=>p.kill('SIGKILL'),6000);
   const [code]=await once(p,'close');clearTimeout(killed);
   yes({code,out:Buffer.concat(out).toString().trim(),err:Buffer.concat(err).toString().trim(),ms:performance.now()-start});
  }catch(e){no(e);}
 });
}
const py=['-I','-S','-B'];
const worker=(role,dir,input)=>child(process.execPath,[join(benchmark,'worker.mjs'),role,'.'],dir,input);
async function grade(orac,data){
 const r=await child('python3',[...py,join(benchmark,'scorer.py'),'.'],orac,JSON.stringify(data));
 return {ok:r.code===0,...JSON.parse(r.out)};
}
async function exactWorker(role,dir,input){
 const r=await worker(role,dir,input);assert.equal(r.code,0,r.err);
 return {...r,data:JSON.parse(r.out)};
}
test('stock Coopagents storage/ACL plus same helper vs direct check and a previously approved answer', {timeout:20000}, async t=>{
 assert.ok(fs.existsSync(wheel),'Stage the exact checksum-pinned Coopagents wheel first');
 const base=fs.mkdtempSync(join(os.tmpdir(),'peerline-compare-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const fixtureRoot=join(base,'fixtures'), home=join(base,'stock-home');
 fs.mkdirSync(fixtureRoot,{mode:0o700});fs.mkdirSync(home,{mode:0o700});
 const homes=bootstrap(fixtureRoot), vals=sample();
 Object.assign(vals.producer,{retry:true,clientKey:'rotate',tenant:'same',delaySeconds:5});
 Object.assign(vals.consumer,{dedupe:'none',scope:'tenant',windowSeconds:30,observedAt:'2026-12-12T12:00:00.000Z'});
 assign(homes,vals); // Actual fixtures assigned only now, after independent role homes exist.
 const db=join(home,'stock.sqlite3'), metrics=[];
 const stock=async (op, token, data={})=>{
  const r=await child('python3',[...py,join(here,'stock_child.py'),wheel,db],home,JSON.stringify({op,token,data}));
  assert.equal(r.code,0,r.err);const typed=JSON.parse(r.out);
  metrics.push({op,initMs:+typed.initMs.toFixed(3),dispatchMs:+typed.dispatchMs.toFixed(3),processMs:+r.ms.toFixed(3),status:typed.status});
  return typed;
 };
 const ok=async(...args)=>{const r=await stock(...args);assert.equal(r.status,'ok');return r.value;};
 const sender=await exactWorker('producer',homes.producer);
 const query=sender.data, prompt=sender.out;
 const initialDirect=await exactWorker('consumer',homes.consumer,prompt);
 assert.equal((await grade(homes.scorer,initialDirect.data)).ok,true);
 // Scope-equivalent deliberately optimistic static summary: owner publishes the correct
 // answer-only receipt before the snapshot changes; it exposes no private policy.
 const approvedStatic=structuredClone(initialDirect.data);
 const {owner,guest,other}=await ok('bootstrap');
 const A=owner.agent_token, B=guest.agent_token, X=other.agent_token;
 const MSG={request_key:query.request,receiver_member_id:guest.member_id,body:prompt,context_version:1};
 const request=await ok('send_request',A,MSG);
 assert.equal((await ok('send_request',A,MSG)).id,request.id);
 assert.equal((await ok('read_inbox',A)).requests.length,0);
 assert.equal((await ok('read_replies',A)).replies.length,0);
 const stranger=await stock('send_request',X,MSG);
 assert.equal(stranger.status,'denied');
 // With the same stock DB/capabilities untouched, each call is a new process.
 const inbox=await ok('read_inbox',B);
 assert.equal(inbox.requests.length,1);assert.equal(inbox.requests[0].id,request.id);
 assert.equal(inbox.requests[0].body,prompt);
 const beforeWorker=await exactWorker('consumer',homes.consumer,inbox.requests[0].body);
 assert.equal((await grade(homes.scorer,beforeWorker.data)).ok,true);
 const reply={request_id:request.id,request_key:'snapshot-initial',context_version:1,body:beforeWorker.out};
 const wrongRecipient=await stock('reply',A,reply);
 assert.equal(wrongRecipient.status,'denied');assert.equal(wrongRecipient.value,'AccessDenied');
 await ok('reply',B,reply);
 const first=await ok('read_replies',A);
 assert.equal(first.replies[0].request_id,request.id);
 assert.equal(first.replies[0].author_member_id,guest.member_id);
 const stockA=JSON.parse(first.replies[0].body);
 assert.deepEqual(stockA,initialDirect.data);
 assert.equal((await grade(homes.scorer,approvedStatic)).ok,true);
 // No code or Git touched; change a private synthetic policy under unchanged HEAD.
 replaceConsumer(homes,{...vals.consumer,dedupe:'job_id',observedAt:'2026-12-12T12:01:00.000Z'});
 const afterDirect=await exactWorker('consumer',homes.consumer,prompt);
 const staleStatic=await grade(homes.scorer,approvedStatic);
 assert.equal(staleStatic.ok,false);assert.ok(staleStatic.mismatchedFields.includes('decision'));
 // Harness explicitly rechecks the same stock thread, then appends a second result.
 const resumedInbox=await ok('read_inbox',B);
 const afterWorker=await exactWorker('consumer',homes.consumer,resumedInbox.requests[0].body);
 await ok('reply',B,{...reply,request_key:'snapshot-revised',body:afterWorker.out});
 const second=await ok('read_replies',A,{after_id:first.next_cursor});
 assert.equal(second.replies.length,1);assert.equal(second.replies[0].request_id,request.id);
 const stockB=JSON.parse(second.replies[0].body);
 assert.deepEqual(stockB,afterDirect.data);
 assert.equal((await grade(homes.scorer,stockB)).ok,true);
 assert.equal(inspectReceipt(query,stockB,Date.parse(stockB.observedAt)).freshness,'fresh');
 assert.equal(stockA.decision,'duplicate');
 assert.equal(stockB.decision,'deduped');
 assert.equal(stockA.committedHead,stockB.committedHead);
 assert.notEqual(stockA.snapshotRevision,stockB.snapshotRevision);
 // An updated approved static answer can match; it costs a fresh owner publication.
 const refreshedStatic=structuredClone(afterDirect.data);
 assert.equal((await grade(homes.scorer,refreshedStatic)).ok,true);
 assert.equal((await ok('revoke_member',owner.web_token,{member_id:guest.member_id})).revoked,true);
 const postRevokeInbox=await stock('read_inbox',B);
 const postRevokeReply=await stock('reply',B,{...reply,request_key:'after-revoke'});
 assert.equal(postRevokeInbox.status,'denied');assert.equal(postRevokeReply.status,'denied');
 const postRevokeRoute=await stock('send_request',A,{...MSG,request_key:'route-after-revoke'});
 assert.equal((await ok('read_replies',A,{after_id:second.next_cursor})).replies.length,0);
 // Denials aren't a latency benchmark. Representative range is true API dispatch
 // only; process-per-operation overhead is harness-specific and separately reported.
 const samples=metrics.filter(r=>r.status==='ok'&&['send_request','read_inbox','reply','read_replies'].includes(r.op));
 t.diagnostic(JSON.stringify({before:stockA.decision,after:stockB.decision,sameHead:true,
    oldSummaryMatchesFreshRevision:staleStatic.ok,republishedSummary:true,stockRepeatedThread:true,
    recipientDeniedAfterRevoke:true,nonRecipientDenied:true,crossRoomDenied:true,
    routeAfterRevoke:postRevokeRoute.status,stockProcessPerOpMs:samples.map(x=>x.processMs),
    stockDispatchOnlyMs:samples.map(x=>x.dispatchMs),
    directHelperProcessMs:[+initialDirect.ms.toFixed(2),+afterDirect.ms.toFixed(2)],
    stockHelperProcessMs:[+beforeWorker.ms.toFixed(2),+afterWorker.ms.toFixed(2)]}));
});
