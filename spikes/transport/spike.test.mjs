import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
function invoke(name, args=[], env={}){
 return spawn(process.execPath,['--disable-warning=ExperimentalWarning',path.join(here,name),...args],{env:{...process.env,...env},stdio:['pipe','pipe','pipe']});
}
async function line(child){
 let fail='';
 child.stderr.on('data', d=>fail+=d);
 const r=createInterface({input:child.stdout});
 const next=await r[Symbol.asyncIterator]().next();
 r.close();
 if(next.done) throw Error('No ready line: '+fail);
 return JSON.parse(next.value);
}
async function end(child){
 if(child.exitCode!==null || child.signalCode!==null)return;
 const p=once(child,'exit');
 child.kill('SIGTERM'); await p;
}

test('private peers persist, deliver scoped ciphertext, follow up, restart, reconnect and revoke', {timeout:45000}, async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'peerline-test-'));
 const jobs=[];
 t.after(async()=>{for(const child of jobs.toReversed()) await end(child);fs.rmSync(dir,{recursive:true,force:true});});
 const dbPath=path.join(dir,'relay.db'), runnerPath=path.join(dir,'worker-private.json');
 const sample={runtime:'Private build worker uses Node 22.15.0',failure:'Only the local precommit scanner knows: fixture omitted a UTF-8 BOM',resolution:'Read-only guidance: strip BOM in parse step; do not issue any commands.'};
 fs.writeFileSync(runnerPath,JSON.stringify(sample),{mode:0o600});
 let relay=invoke('relay.mjs',[dbPath]);
 jobs.push(relay);
 let {relay:href}=await line(relay);
 async function client(who,...args){
  const p=invoke('client.mjs',args[0]==='accept'?args.slice(0,-1):args,{PEERLINE_DIR:path.join(dir,who),PEERLINE_URL:href});
  p.stdin.end(args[0]==='accept'?args.pop()+'\n':'');
  const out=[],err=[];
  p.stdout.on('data',d=>out.push(d));p.stderr.on('data',d=>err.push(d));
  const [code]=await once(p,'close');
  return {code,json:JSON.parse(Buffer.concat(code===0?out:err).toString())};
 }
 const good=async (who,...args)=>{const r=await client(who,...args);assert.equal(r.code,0,JSON.stringify(r));return r.json;};
 const bad=async (who,...args)=>{const r=await client(who,...args);assert.equal(r.code,1);return r.json.error;};
 const humanSetup=performance.now();
 await Promise.all([good('alice','init'),good('bob','init'),good('charlie','init')]);
 const {invite}=await good('alice','invite','bob');
 assert.equal((await good('alice','contacts')).contacts[0].state,'pending');
 assert.match(await bad('alice','ask','bob','runtime'),/Awaiting acceptance/);
 await good('bob','accept','alice',invite);
 t.diagnostic('Local 3-client init, invitation and acceptance: '+(performance.now()-humanSetup).toFixed(1)+'ms of machine time; not human setup timing.');
 assert.match(await bad('charlie','accept','alice',invite),/unavailable/);
 assert.equal((await good('alice','contacts')).contacts[0].state,'connected');
 assert.match(await bad('alice','ask','bob','file:///etc/passwd'),/Field must/);
 let worker=invoke('client.mjs',['serve','alice',runnerPath],{PEERLINE_DIR:path.join(dir,'bob'),PEERLINE_URL:href});jobs.push(worker);
 assert.equal((await line(worker)).ready,true);
 const inviteToCharlie=await good('bob','invite','charlie');
 await good('charlie','accept','bob',inviteToCharlie.invite);
 const blocked=await good('charlie','ask','bob','runtime');
 assert.equal((await good('charlie','wait','bob',blocked.id,'1')).status,'pending');
 const start=performance.now();
 const r1=await good('alice','ask','bob','runtime');
 assert.equal((await good('alice','wait','bob',r1.id)).value,sample.runtime);
 const db=new DatabaseSync(dbPath,{readOnly:true});
 const messages=db.prepare('SELECT payload FROM mail').all();
 assert.equal(messages.length,3);
 assert.ok(messages.every(x=>/^[A-Za-z0-9_-]+$/.test(x.payload)&&!x.payload.includes('Node')));
 assert.ok(!JSON.stringify(db.prepare('SELECT * FROM pairs').all()).includes(invite.split(':')[2]));
 db.close();
 t.diagnostic('Online elapsed ask/wait incl. client starts: '+(performance.now()-start).toFixed(1)+'ms.');
 const samples=[];
 for(let i=0;i<6;i++){
  const started=performance.now();
  const q=await good('alice','ask','bob','runtime');
  assert.equal((await good('alice','wait','bob',q.id)).value,sample.runtime);
  samples.push(performance.now()-started);
 }
 t.diagnostic('Six further online round trips (ms, CLI startups included): '+samples.map(n=>n.toFixed(1)).join(', '));
 await end(worker);
 const r2=await good('alice','ask','bob','failure',r1.thread);
 assert.equal((await good('alice','wait','bob',r2.id,'0')).status,'pending');
 const savedPort=new URL(href).port;
 await end(relay);
 relay=invoke('relay.mjs',[dbPath,savedPort]);jobs.push(relay);
 assert.equal((await line(relay)).relay,href);
 const restarted=performance.now();
 worker=invoke('client.mjs',['serve','alice',runnerPath],{PEERLINE_DIR:path.join(dir,'bob'),PEERLINE_URL:href});jobs.push(worker);
 await line(worker);
 assert.equal((await good('alice','wait','bob',r2.id)).value,sample.failure);
 t.diagnostic('Worker restart to offline-request recovery: '+(performance.now()-restarted).toFixed(1)+'ms.');
 const r3=await good('alice','ask','bob','resolution',r1.thread);
 assert.equal((await good('alice','wait','bob',r3.id)).value,sample.resolution);
 assert.equal((await good('alice','retry','bob',r3.id)).id,r3.id);
 const r4=await good('alice','ask','bob','runtime',r1.thread);
 assert.equal((await good('alice','wait','bob',r4.id)).value,sample.runtime);
 assert.match(await bad('alice','ask','bob','runtime',r1.thread),/budget/);
 await end(worker);
 const r5=await good('alice','ask','bob','resolution');
 await good('bob','revoke','alice');
 assert.match(await bad('alice','retry','bob',r5.id),/unavailable/);
 assert.match(await bad('alice','ask','bob','runtime'),/unavailable/);
 assert.equal((await good('alice','contacts')).contacts[0].state,'unavailable');
});
