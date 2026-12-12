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
test('private disk keys and bilateral consent gate a real Iroh connection', {timeout:12000}, async t=>{
 const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'peerline-enroll-'));
 const primary=path.join(scratch,'a'), recipient=path.join(scratch,'b'), other=path.join(scratch,'c');
 const workers=[];
 t.after(()=>{for(const c of workers)if(c.exitCode===null&&c.signalCode===null)c.kill('SIGKILL');fs.rmSync(scratch,{recursive:true,force:true});});
 const ok=async (...args)=>{const r=await command(...args);assert.equal(r.code,0,JSON.stringify(r));return r.result;};
 async function newWorker(dir,mode){
  const p=exec('contact-worker.mjs',[dir,mode]);workers.push(p);
  let err='';p.stderr.on('data',b=>err+=b);
  const lines=createInterface({input:p.stdout})[Symbol.asyncIterator](), ended=once(p,'close');
  const next=async()=>{const {done,value}=await lines.next();assert.ok(!done,'No output: '+err);return JSON.parse(value);};
  const data=await next();
  return {data,next,ended,send:d=>p.stdin.end(JSON.stringify(d)+'\n')};
 }
 const [a, b, c, a2]=await Promise.all([ok(primary,'id'),ok(recipient,'id'),ok(other,'id'),ok(primary,'id')]);
 assert.equal(a.publicEndpointId,a2.publicEndpointId,'concurrent creation replaced an endpoint key');
 assert.equal(new Set([a.publicEndpointId,b.publicEndpointId,c.publicEndpointId]).size,3);
 const realKeyPath=path.join(primary,'endpoint.key');
 assert.equal(fs.statSync(realKeyPath).mode&0o777,0o600);
 assert.deepEqual(Object.keys(a),['publicEndpointId']);
 fs.chmodSync(realKeyPath,0o644);
 assert.equal((await command(primary,'id')).code,1);
 fs.chmodSync(realKeyPath,0o600);
 await ok(primary,'stage','bob',b.publicEndpointId);
 await ok(recipient,'stage','alice',a.publicEndpointId);
 const pending=await newWorker(primary,'sender');
 pending.send({alias:'bob',sockets:['127.0.0.1:1']});
 assert.deepEqual(await pending.next(),{status:'local_not_approved',connectAttempts:0,requestWritten:false});
 assert.equal((await pending.ended)[0],0);
 await ok(primary,'approve','bob',b.publicEndpointId);
 async function exchange(){
  const r=await newWorker(recipient,'receiver'), p=await newWorker(primary,'sender');
  assert.equal(r.data.identity,b.publicEndpointId);assert.equal(p.data.identity,a.publicEndpointId);
  p.send({alias:'bob',sockets:r.data.sockets});
  const [x,y]=await Promise.all([p.next(),r.next()]);
  assert.equal((await p.ended)[0],0);assert.equal((await r.ended)[0],0);
  return {x,y,sockets:r.data.sockets};
 }
 const oneSided=await exchange();
 assert.deepEqual(oneSided.x,{status:'peer_approval_not_confirmed',origin:b.publicEndpointId,requestWritten:false});
 assert.deepEqual(oneSided.y,{status:'peer_not_approved',origin:a.publicEndpointId,parsedRequests:0});
 const wrong=await command(recipient,'approve','alice',c.publicEndpointId);
 assert.equal(wrong.code,1);assert.match(wrong.result.error,/mismatch/);
 await ok(recipient,'approve','alice',a.publicEndpointId);
 const approved=await exchange();
 assert.equal(approved.x.status,'answered');assert.equal(approved.x.requestWritten,true);
 assert.equal(approved.y.parsedRequests,1);
 const restart=await exchange();
 assert.equal(restart.x.status,'answered');
 assert.notDeepEqual(restart.sockets,approved.sockets);
 const rebind=await command(primary,'stage','bob',c.publicEndpointId);
 assert.equal(rebind.code,1);assert.match(rebind.result.error,/no implicit rebind/);
 assert.equal((await ok(primary,'lookup','bob')).peer,b.publicEndpointId);
 await ok(recipient,'revoke','alice');
 const revoked=await exchange();
 assert.equal(revoked.x.requestWritten,false);
 assert.equal(revoked.y.parsedRequests,0);
 assert.equal((await command(recipient,'stage','alice',c.publicEndpointId)).code,1);
 assert.equal((await command(recipient,'approve','alice',a.publicEndpointId)).code,1);
 t.diagnostic('No request before bilateral approval; accepted after fresh processes repopulated bound addresses; refused after revocation. Concurrent identity creation and same-alias rebind checked.');
});
