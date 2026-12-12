import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {createInterface} from 'node:readline';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

const here=path.dirname(fileURLToPath(import.meta.url));
const defer=()=>Promise.withResolvers();
const withDeadline=async(p)=>{
 let tid;
 const failure=new Promise((_,r)=>{tid=setTimeout(()=>r(Error('Timed out waiting for test event')),9000);});
 try {return await Promise.race([p,failure]);}
 finally {clearTimeout(tid);}
};
const children=()=>{
 const active=new Set();
 const started=(file,args,env)=>{
  const child=spawn(process.execPath,['--disable-warning=ExperimentalWarning',path.join(here,file),...args],{env:{...process.env,...env},stdio:['pipe','pipe','pipe']});
  active.add(child);
  child.once('close',()=>active.delete(child));
  return child;
 };
 const terminate=async child=>{
  if(child&&!child.killed&&child.exitCode===null&&child.signalCode===null){
   const exit=once(child,'exit');
   child.kill();
   await withDeadline(exit);
  }
 };
 return {started,terminate,cleanup:()=>Promise.all([...active].map(terminate))};
};
async function line(child){
 const lines=createInterface({input:child.stdout});
 try{
  for await(const text of lines) return JSON.parse(text);
  throw Error('Child emitted no report');
 } finally {lines.close();}
}
function sqliteCount(dbPath,table){
 assert.match(table,/^(mail|handled)$/);
 const db=new DatabaseSync(dbPath,{readOnly:true});
 try {return db.prepare('SELECT count(*) AS n FROM '+table).get().n;}
 finally {db.close();}
}
async function setup(t,{proxy}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'peerline-revoke-'));
 const kids=children();
 t.after(async()=>{await kids.cleanup();fs.rmSync(dir,{recursive:true,force:true});});
 const relayDb=path.join(dir,'relay.sqlite');
 let relay, relayOrigin, port;
 async function startRelay(){
  relay=kids.started('relay.mjs',[relayDb,String(port??0)]);
  ({relay:relayOrigin}=await withDeadline(line(relay)));
  port=new URL(relayOrigin).port;
  return relayOrigin;
 }
 await startRelay();
 const origin=proxy?await proxy(()=>relayOrigin):relayOrigin;
 const env=alias=>({PEERLINE_DIR:path.join(dir,alias),PEERLINE_URL:origin});
 const run=(alias,...args)=>kids.started('client.mjs',args,env(alias));
 const call=async(alias,args,input)=>{
  const child=run(alias,...args), done=once(child,'close');
  let out='',err='';
  child.stdout.setEncoding('utf8').on('data',s=>{out+=s;});
  child.stderr.setEncoding('utf8').on('data',s=>{err+=s;});
  child.stdin.end(input);
  const [code]=await withDeadline(done);
  if(code!==0)throw Error(JSON.parse(err.trim()).error);
  return JSON.parse(out.trim());
 };
 const good=(alias,...args)=>call(alias,args);
 await good('a','init');
 await good('b','init');
 const {invite}=await good('a','invite','b');
 await call('b',['accept','a'],invite+'\n');
 return {dir,relayDb,startRelay,stopRelay:()=>kids.terminate(relay),run,call,good,invite};
}

for(const owner of ['a','b']) {
 test(`offline revoke by ${owner} persists and a restarted worker synchronizes without opening its fixture`,{timeout:30000},async t=>{
  const {dir,relayDb,startRelay,stopRelay,run,good}=await setup(t);
  const other=owner==='a'?'b':'a';
  await good(other,'ask',owner,'diagnostic');
  assert.equal(sqliteCount(relayDb,'mail'),1);
  await stopRelay();
  assert.deepEqual(await good(owner,'revoke',other),{revoked:other,local:'stopped',remote:'pending'});
  assert.deepEqual((await good(owner,'contacts')).contacts,[{alias:other,state:'revoke-pending'}]);
  await assert.rejects(good(owner,'wait',other,'a'.repeat(32),'0'),/No active contact/);
  const runner=run(owner,'serve-check',other,path.join(dir,'must-not-open.json'));
  const exit=once(runner,'close');
  assert.deepEqual(await withDeadline(line(runner)),{revoked:other,local:'stopped',remote:'pending',ready:false});
  await startRelay();
  assert.equal((await withDeadline(exit))[0],0);
  assert.deepEqual((await good(owner,'contacts')).contacts,[{alias:other,state:'revoked'}]);
  assert.equal(sqliteCount(relayDb,'mail'),0);
  assert.equal(sqliteCount(path.join(dir,owner,'client.sqlite'),'handled'),0);
  await assert.rejects(good(other,'ask',owner,'diagnostic'),/Pair is unavailable/);
  // Both participants can confirm an earlier, already committed ban.
  assert.deepEqual(await good(other,'revoke',owner),{revoked:owner,local:'stopped',remote:'confirmed'});
 });
}

test('the pending ban survives explicit alias reuse and the stopped ticket stays refused',{timeout:30000},async t=>{
 const {invite,startRelay,stopRelay,good,call}=await setup(t);
 await stopRelay();
 assert.equal((await good('b','revoke','a')).remote,'pending');
 await assert.rejects(call('b',['accept','old-a'],invite+'\n'),/locally stopped/);
 await assert.rejects(good('b','invite','a'),/fetch failed/); // saves a distinct local invitation
 await startRelay();
 assert.equal((await good('b','contacts')).contacts[0].alias,'a'); // flushes old pair despite alias reuse
 await assert.rejects(good('a','ask','b','runtime'),/Pair is unavailable/);
 const renewed=(await good('b','invite','a')).invite;
 assert.notEqual(renewed,invite);
 await good('a','revoke','b');
 await call('a',['accept','b'],renewed+'\n');
 assert.equal((await good('b','contacts')).contacts[0].state,'connected');
});

test('a poll fetched before revoke cannot trigger fresh work when it arrives after the local stop',{timeout:30000},async t=>{
 const polled=defer(), release=defer();
 let delayed=false, denyRevoke=false, replyDispatches=0;
 const {dir,run,good}=await setup(t,{
  async proxy(relayOrigin){
   const server=http.createServer(async(req,res)=>{
    try{
     const body=[];
     for await(const part of req)body.push(part);
     if(req.url==='/revoke'&&denyRevoke){res.writeHead(503,{'content-type':'application/json'}).end('{"error":"Test relay unavailable"}');return;}
     if(req.url==='/send'&&delayed)replyDispatches++;
     const answer=await fetch(relayOrigin()+req.url,{
      method:req.method,headers:{
       'content-type':'application/json',
       ...(req.headers.authorization?{authorization:req.headers.authorization}:{})
      },body:Buffer.concat(body)
     });
     const data=await answer.json();
     if(req.url==='/poll'&&data.messages?.length&&!delayed){
      delayed=true;
      polled.resolve();
      await release.promise;
     }
     res.writeHead(answer.status,{'content-type':'application/json'}).end(JSON.stringify(data));
    }catch{res.destroy();}
   });
   server.listen(0,'127.0.0.1');
   await once(server,'listening');
   t.after(()=>{release.resolve();server.closeAllConnections();server.close();});
   return 'http://127.0.0.1:'+server.address().port;
  }
 });
 const fixture=path.join(dir,'fixture.json');
 fs.writeFileSync(fixture,JSON.stringify({check:'node_major_compatible',revision:'c'.repeat(40),observedAt:new Date().toISOString(),actualMajor:22,minimumMajor:24}));
 await good('a','ask','b','diagnostic');
 const worker=run('b','serve-check','a',fixture);
 const exit=once(worker,'close');
 assert.equal((await withDeadline(line(worker))).ready,true);
 await withDeadline(polled.promise);
 denyRevoke=true;
 assert.equal((await good('b','revoke','a')).remote,'pending');
 release.resolve();
 await sleep(350);
 assert.equal(replyDispatches,0);
 assert.equal(sqliteCount(path.join(dir,'b','client.sqlite'),'handled'),0);
 denyRevoke=false;
 assert.equal((await withDeadline(exit))[0],0);
 assert.equal((await good('b','contacts')).contacts[0].state,'revoked');
});
