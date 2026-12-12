import { test } from 'node:test';
import assert from 'node:assert/strict';
import {EndpointAddr,SecretKey,ALPN,literals,bind} from './local-iroh.mjs';
import { randomBytes } from 'node:crypto';

async function exchange(a,b,payload) {
 // Deliberately construct addresses only from confirmed bound literals; no relay URL or endpoint lookup.
 const target=new EndpointAddr(b.id(),null,b.boundSockets());
 const acceptTask=(async()=>{
   const accepted=await b.acceptNext();
   assert.ok(accepted);
   return (await accepted.accept()).connect();
 })();
 const t=performance.now(), [conn,server]=await Promise.all([a.connect(target,ALPN),acceptTask]);
 const handshakeMs=performance.now()-t;
 assert.ok(conn.remoteId().equals(b.id()));
 try {
  assert.ok(server.remoteId().equals(a.id()));
  assert.deepEqual(server.alpn(),ALPN);
  const timings=[];
  for(let i=0;i<4;i++){
   const msg=Array.from(Buffer.from(payload+i)), st=performance.now();
   const out=await conn.openBi();
   await out.send.writeAll(msg);
   await out.send.finish();
   const inc=await server.acceptBi();
   assert.deepEqual(await inc.recv.readToEnd(64),msg);
   await inc.send.writeAll(msg);
   await inc.send.finish();
   assert.deepEqual(await out.recv.readToEnd(64),msg);
   timings.push(+(performance.now()-st).toFixed(2));
  }
  const selected=conn.paths().filter(p=>p.isSelected);
  assert.ok(selected.length && selected.every(p=>p.isIp&&!p.isRelay&&literals.test(p.remoteAddr)), 'expected selected direct loopback path');
  return {handshakeMs:+handshakeMs.toFixed(2),streamRoundTripsMs:timings,selectedPaths:selected.map(p=>p.remoteAddr)};
 } finally {
  conn.close(0n,[]);
  server.close(0n,[]);
 }
}
test('Iroh 1.2.0 N-API, authenticated direct loopback and endpoint key reuse', {timeout:12000},async t=>{
 const keyA=SecretKey.fromBytes(Array.from(randomBytes(32))), keyB=SecretKey.fromBytes(Array.from(randomBytes(32)));
 const a=await bind(keyA);
 t.after(()=>a.close());
 let b=await bind(keyB);
 t.after(()=>b.close());
 const first=await exchange(a,b,'probe-');
 const oldId=b.id(), oldAddress=b.boundSockets();
 await b.close();
 b=await bind(SecretKey.fromBytes(keyB.toBytes()));
 assert.ok(b.id().equals(oldId));
 const second=await exchange(a,b,'restart-');
 t.diagnostic(JSON.stringify({first,second,reboundToNewSockets:JSON.stringify(oldAddress)!==JSON.stringify(b.boundSockets()),network:'literal loopback only, disabled relays, no address lookup preset'}));
});

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

test('independent keys and allowlist holds across real processes; only direct loopback', {timeout:12000}, async t=>{
 const file=fileURLToPath(new URL('local-iroh-worker.mjs',import.meta.url));
 const peers=[];
 t.after(()=>Promise.all(peers.map(p=>{p.stdin.destroy(); if(p.exitCode===null&&p.signalCode===null) p.kill('SIGTERM');})));
 async function worker(){
  const child=spawn(process.execPath,[file],{stdio:['pipe','pipe','pipe'],env:{LANG:'C',HOME:'/nonexistent'}});
  const out=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const ended=once(child,'close');
  const errors=[];
  child.stderr.on('data',c=>errors.push(c));
  peers.push(child);
  const receive=async()=>{
   const {value,done}=await out.next();
   assert.ok(!done,'worker ended early: '+Buffer.concat(errors).toString());
   return JSON.parse(value);
  };
  return {bound:await receive(),send:o=>child.stdin.end(JSON.stringify(o)+'\n'),receive,ended};
 }
 const [server,approved,refused]=await Promise.all([worker(),worker(),worker()]);
 const states=[server.bound,approved.bound,refused.bound];
 assert.equal(new Set(states.map(p=>p.identity)).size,3);
 assert.ok(states.every(p=>p.state==='bound'&&p.relays===false&&p.addresses.every(a=>literals.test(a))));
 server.send({listen:true,identity:approved.bound.identity});
 const route={addresses:server.bound.addresses,identity:server.bound.identity};
 // The unchecked key can finish its TLS handshake; it never reaches request parsing.
 refused.send({...route,request:false});
 const denied=await server.receive();
 assert.deepEqual({state:denied.state,origin:denied.origin,parsed:denied.parsedRequests},{state:'refused',origin:refused.bound.identity,parsed:0});
 approved.send({...route,request:true});
 const proof=await approved.receive(), reply=await approved.receive(), accepted=await server.receive();
 assert.equal(proof.state,'authenticated');assert.equal(proof.origin,server.bound.identity);
 assert.equal(accepted.state,'answered');assert.equal(accepted.origin,approved.bound.identity);
 assert.equal(accepted.parsedRequests,1);assert.equal(reply.state,'received');
 assert.ok([...proof.paths,...accepted.paths,...denied.paths].every(a=>literals.test(a)));
 for(const p of [server,approved,refused]) assert.equal((await p.ended)[0],0);
 t.diagnostic(JSON.stringify({separateProcesses:3,distinctEndpointKeys:3,deniedPeerParsedRequests:0,handshakeMs:proof.handshakeMs,roundTripMs:reply.roundTripMs,path:proof.paths[0]}));
});
