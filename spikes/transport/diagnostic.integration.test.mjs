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


test('paired diagnostic checks are bounded, fresh on demand and revocable',{timeout:30000},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'peerline-diagnostic-'));
 const jobs=[];
 t.after(async()=>{for(const child of jobs.toReversed()) await end(child);fs.rmSync(dir,{recursive:true,force:true});});
 const privateFile=path.join(dir,'local-diagnostic.json');
 const fixture={check:'node_major_compatible',revision:'a'.repeat(40),observedAt:new Date(Date.now()-600000).toISOString(),actualMajor:20,minimumMajor:22};
 const write=f=>{const tmp=privateFile+'.next';fs.writeFileSync(tmp,JSON.stringify(f),{mode:0o600});fs.renameSync(tmp,privateFile);};
 write(fixture);
 const relay=invoke('relay.mjs',[path.join(dir,'relay.db')]);jobs.push(relay);
 const {relay:href}=await line(relay);
 const env=who=>({PEERLINE_DIR:path.join(dir,who),PEERLINE_URL:href});
 async function client(who,...args){
  const accepting=args[0]==='accept';const ticket=accepting?args.pop():null;
  const p=invoke('client.mjs',args,env(who));
  const out=[],err=[];
  p.stdout.on('data',d=>out.push(d));p.stderr.on('data',d=>err.push(d));p.stdin.end(ticket?ticket+'\n':'');
  const [code]=await once(p,'close');
  return {code,json:JSON.parse(Buffer.concat(code===0?out:err).toString())};
 }
 const good=async(who,...args)=>{const r=await client(who,...args);assert.equal(r.code,0,JSON.stringify(r));return r.json;};
 await Promise.all(['a','b','c'].map(w=>good(w,'init')));
 const ap=await good('a','invite','b'), cp=await good('c','invite','b');
 await good('b','accept','a',ap.invite); await good('b','accept','c',cp.invite);
 const worker=invoke('client.mjs',['serve-check','a',privateFile],env('b'));jobs.push(worker);
 assert.equal((await line(worker)).ready,true);
 const ask=async(w='a')=>good(w,'ask','b','diagnostic');
 const read=async(r,w='a',delay='5')=>good(w,'wait','b',r.id,delay);
 const [def,unapproved]=await Promise.all([ask(),ask('c')]);
 const stale=await read(def);
 assert.equal(stale.value.result,'fail');assert.equal(stale.value.freshness,'stale');
 assert.equal((await read(unapproved,'c','0')).status,'pending');
 const extra=await client('a','ask','b','diagnostic',def.thread,'./unexpected.json');
 assert.equal(extra.code,1);assert.match(extra.json.error,/Unexpected/);
 write({...fixture,revision:'b'.repeat(40),observedAt:new Date().toISOString()});
 const revision=await ask(), revised=await read(revision);
 assert.equal(revised.value.freshness,'fresh');
 const cmp=await good('a','compare','b',def.id,revision.id);
 assert.ok(cmp.revisionChanged&&cmp.snapshotChanged&&!cmp.resultChanged&&!cmp.inputsChanged);
 write({...fixture,revision:'c'.repeat(40),observedAt:new Date().toISOString(),actualMajor:22});
 const corrected=await ask(), correctedResponse=await read(corrected);
 assert.equal(correctedResponse.value.result,'pass');
 const delta=await good('a','compare','b',revision.id,corrected.id);
 assert.ok(delta.resultChanged&&delta.inputsChanged);
 await good('b','revoke','a');
 const rejected=await client('a','ask','b','diagnostic');
 assert.equal(rejected.code,1);assert.match(rejected.json.error,/unavailable/);
});
