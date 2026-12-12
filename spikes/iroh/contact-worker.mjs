import assert from 'node:assert/strict';
import {createInterface} from 'node:readline';
import {bind,literals,EndpointAddr,EndpointId} from './local-iroh.mjs';
import {endpointKey,hex,registry,isPeer} from './enrollment.mjs';
const [dir,mode]=process.argv.slice(2);
assert.ok(mode==='sender'||mode==='receiver');
const c=registry(dir);
const alpn=Array.from(Buffer.from('peerline/contact-probe/1'));
const ep=await bind(endpointKey(dir),alpn);
const self=hex(ep.id());
const send=obj=>process.stdout.write(JSON.stringify(obj)+'\n');
const input=createInterface({input:process.stdin});
const bytes=s=>Array.from(Buffer.from(s));
const str=b=>Buffer.from(b).toString();
const acceptReady='peerline-contact-v1:approved';
const diagnostic='peerline-contact-v1:fixture';
const reply='fixture_result:approved';
let parsedRequests=0, requestWritten=false;
send({status:'bound',identity:self,sockets:ep.boundSockets()});
try{
 if(mode==='receiver'){
  const incoming=await ep.acceptNext();
  assert.ok(incoming);
  const conn=await (await incoming.accept()).connect();
  const origin=hex(conn.remoteId());
  if(!c.auth(origin)){
   send({status:'peer_not_approved',origin,parsedRequests});
   conn.close(1n,[]);
  }else{
   const control=await conn.acceptBi();
   assert.equal(str(await control.recv.readToEnd(64)),'contact-approval?');
   assert.ok(c.auth(origin),'Contact no longer approved');
   await control.send.writeAll(bytes(acceptReady));
   await control.send.finish();
   const payload=await conn.acceptBi();
   assert.ok(c.auth(origin),'Contact no longer approved');
   assert.equal(str(await payload.recv.readToEnd(64)),diagnostic);
   parsedRequests++;
   assert.ok(c.auth(origin),'Contact no longer approved');
   await payload.send.writeAll(bytes(reply));
   await payload.send.finish();
   await payload.send.stopped();
   send({status:'delivered',origin,parsedRequests});
  }
 }else{
  const line=await input[Symbol.asyncIterator]().next();
  const cfg=JSON.parse(line.value);
  const contact=c.lookup(cfg.alias);
  if(contact?.state!=='approved'){
   send({status:'local_not_approved',connectAttempts:0,requestWritten});
  }else{
   assert.ok(isPeer(contact.peer));
   assert.ok(Array.isArray(cfg.sockets)&&cfg.sockets.length&&cfg.sockets.every(x=>literals.test(x)));
   const expected=EndpointId.fromBytes(Array.from(Buffer.from(contact.peer,'hex')));
   const conn=await ep.connect(new EndpointAddr(expected,null,cfg.sockets),alpn);
   assert.ok(conn.remoteId().equals(expected));
   let remoteApproved=false;
   try{
    const control=await conn.openBi();
    await control.send.writeAll(bytes('contact-approval?'));
    await control.send.finish();
    remoteApproved=str(await control.recv.readToEnd(64))===acceptReady;
   }catch{}
   if(!remoteApproved){
    send({status:'peer_approval_not_confirmed',origin:hex(conn.remoteId()),requestWritten});
   }else{
    assert.ok(c.auth(contact.peer),'Contact no longer approved');
    const payload=await conn.openBi();
    await payload.send.writeAll(bytes(diagnostic));
    requestWritten=true;
    await payload.send.finish();
    assert.equal(str(await payload.recv.readToEnd(64)),reply);
    const paths=conn.paths().filter(p=>p.isSelected);
    assert.ok(paths.length && paths.every(p=>!p.isRelay&&p.isIp&&literals.test(p.remoteAddr)));
    send({status:'answered',origin:hex(conn.remoteId()),requestWritten,paths:paths.map(p=>p.remoteAddr)});
   }
  }
 }
}finally{input.close();await ep.close();c.close();}
