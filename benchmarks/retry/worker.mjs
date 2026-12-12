import {answer, query, readRoleFile} from './protocol.mjs';
const [role, localDirectory, ...surplus]=process.argv.slice(2);
try{
 if(!['producer','consumer'].includes(role)||!localDirectory||surplus.length)throw Error('Invalid local fixture invocation');
 if(role==='producer'){
  console.log(JSON.stringify(query(readRoleFile(localDirectory,role))));
 }else{
  // Read one capped stdin JSON frame. Peer never sets paths, commands or query selectors.
  let bytes=0; const parts=[];
  for await(const part of process.stdin){
   bytes+=part.length;if(bytes>256)throw Error('Request frame too large');parts.push(part);
  }
  const raw=Buffer.concat(parts).toString('utf8').trim();
  const req=query(JSON.parse(raw));
  if(raw!==JSON.stringify(req))throw Error('Noncanonical request');
  console.log(JSON.stringify(answer(req,readRoleFile(localDirectory,role))));
 }
}catch{console.error(JSON.stringify({status:'rejected'}));process.exitCode=1;}
