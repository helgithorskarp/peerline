import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';
import {randomBytes} from 'node:crypto';
import {ALPN,literals,bind,SecretKey,EndpointId,EndpointAddr} from './local-iroh.mjs';
const key=SecretKey.fromBytes(Array.from(randomBytes(32)));
const ep=await bind(key);
const show=o=>process.stdout.write(JSON.stringify(o)+'\n');
const serializeId=id=>Buffer.from(id.toBytes()).toString('hex');
const asEndpoint=hex=>{
 assert.match(hex,/^[a-f0-9]{64}$/);
 return EndpointId.fromBytes(Array.from(Buffer.from(hex,'hex')));
};
const selectedPaths=connection=>{
 const paths=connection.paths().filter(p=>p.isSelected);
 assert.ok(paths.length && paths.every(p=>p.isIp&&!p.isRelay&&literals.test(p.remoteAddr)));
 return paths.map(p=>p.remoteAddr);
};
const inbox=createInterface({input:process.stdin});
const next=inbox[Symbol.asyncIterator]();
try {
 show({state:'bound',identity:serializeId(ep.id()),addresses:ep.boundSockets(),relays:false});
 const cmd=JSON.parse((await next.next()).value);
 if(cmd.listen===true){
  const allow=asEndpoint(cmd.identity);
  for(let i=0;i<2;i++){
   const incoming=await ep.acceptNext(); assert.ok(incoming);
   const conn=await (await incoming.accept()).connect();
   assert.deepEqual(conn.alpn(),ALPN);
   const origin=serializeId(conn.remoteId());
   // Match before opening a stream or seeing any diagnostic request.
   if (!conn.remoteId().equals(allow)){
    show({state:'refused',origin,parsedRequests:0,paths:selectedPaths(conn)});
    conn.close(1n,[]);
    continue;
   }
   const stream=await conn.acceptBi();
   const x=Buffer.from(await stream.recv.readToEnd(64));
   assert.equal(x.toString(),'peerline probe');
   await stream.send.writeAll(Array.from(x));
   await stream.send.finish();
   await stream.send.stopped();
   show({state:'answered',origin,parsedRequests:1,paths:selectedPaths(conn)});
  }
 } else {
  assert.ok(Array.isArray(cmd.addresses)&&cmd.addresses.length&&cmd.addresses.every(s=>literals.test(s)));
  const expected=asEndpoint(cmd.identity);
  const start=performance.now();
  const conn=await ep.connect(new EndpointAddr(expected,null,cmd.addresses),ALPN);
  assert.ok(conn.remoteId().equals(expected));
  show({state:'authenticated',origin:serializeId(conn.remoteId()),handshakeMs:+(performance.now()-start).toFixed(2),paths:selectedPaths(conn)});
  if(cmd.request===true){
   const stream=await conn.openBi(), rt=performance.now();
   await stream.send.writeAll(Array.from(Buffer.from('peerline probe')));
   await stream.send.finish();
   assert.equal(Buffer.from(await stream.recv.readToEnd(64)).toString(),'peerline probe');
   show({state:'received',roundTripMs:+(performance.now()-rt).toFixed(2)});
  }
 }
} finally {
 inbox.close();
 await ep.close();
}
