import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {SecretKey} from './local-iroh.mjs';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const flags=fs.constants;
const assert=(ok,msg)=>{if(!ok)throw Error(msg);};
export const hex=id=>Buffer.from(id.toBytes()).toString('hex');
export const isPeer=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export function ownedState(dir){
 if(typeof dir!=='string'||!dir)throw Error('State directory required');
 process.umask(0o077);
 try{fs.mkdirSync(dir,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
 const d=fs.lstatSync(dir);
 assert(d.isDirectory()&&d.uid===process.getuid()&&(d.mode&0o777)===0o700,'Expected owned 0700 state directory');
 return dir;
}
function readKey(path){
 const fd=fs.openSync(path,flags.O_RDONLY|flags.O_NOFOLLOW|flags.O_NONBLOCK);
 try{
  const s=fs.fstatSync(fd);
  assert(s.isFile()&&s.uid===process.getuid()&&(s.mode&0o777)===0o600&&s.size===32,'Expected owned 0600 local endpoint secret');
  const bytes=Buffer.alloc(33);
  assert(fs.readSync(fd,bytes,0,bytes.length,0)===32,'Invalid local endpoint secret length');
  const key=SecretKey.fromBytes(Array.from(bytes.subarray(0,32)));
  bytes.fill(0);
  return key;
 }finally{fs.closeSync(fd);}
}
export function endpointKey(dir,existingOnly=false){
 ownedState(dir);
 const permanent=join(dir,'endpoint.key');
 try{return readKey(permanent);}catch(e){if(e.code!=='ENOENT'||existingOnly)throw e;}
 const tmp=join(dir,'.new-key-'+randomBytes(16).toString('hex'));
 const fd=fs.openSync(tmp,flags.O_CREAT|flags.O_EXCL|flags.O_WRONLY|flags.O_NOFOLLOW,0o600);
 const generated=Buffer.from(SecretKey.generate().toBytes());
 try{
  try{fs.writeFileSync(fd,generated);fs.fsyncSync(fd);}finally{fs.closeSync(fd);generated.fill(0);}
  try{ // Atomic no-clobber publication; unlike rename it cannot replace a competing identity.
   fs.linkSync(tmp,permanent);
  }catch(e){if(e.code!=='EEXIST')throw e;}
 }finally{fs.unlinkSync(tmp);}
 const parent=fs.openSync(dir,flags.O_RDONLY|flags.O_DIRECTORY|flags.O_NOFOLLOW);
 try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}
 return readKey(permanent);
}
export function registry(dir){
 ownedState(dir);
 const path=join(dir,'contacts.sqlite');
 try{
  const s=fs.lstatSync(path);
  assert(s.isFile()&&s.uid===process.getuid()&&(s.mode&0o777)===0o600&&s.nlink===1,'Expected owned 0600 contact database');
 }catch(e){if(e.code!=='ENOENT')throw e;}
 const db=new DatabaseSync(path);
 db.exec(`
  PRAGMA busy_timeout=2500;
  PRAGMA journal_mode=DELETE;
  PRAGMA synchronous=FULL;
  CREATE TABLE IF NOT EXISTS contacts(alias TEXT PRIMARY KEY, peer TEXT NOT NULL UNIQUE, state TEXT NOT NULL CHECK(state IN ('pending','approved','revoked')));
 `);
 const lookup=alias=>db.prepare('SELECT alias,peer,state FROM contacts WHERE alias=?').get(alias);
 const auth=peer=>db.prepare("SELECT 1 FROM contacts WHERE peer=? AND state='approved'").get(peer)!==undefined;
 function stage(alias,peer){
  requireAlias(alias);assert(isPeer(peer),'Expected exact out-of-band EndpointId (64 lowercase hex)');
  db.prepare("INSERT OR IGNORE INTO contacts VALUES(?,?,'pending')").run(alias,peer);
  const r=lookup(alias);
  assert(r?.peer===peer,'Alias or identity already assigned; no implicit rebind');
  assert(r.state!=='revoked','Revoked aliases cannot be reused in this spike');
  return r;
 }
 function approve(alias,peer){
  requireAlias(alias);assert(isPeer(peer),'Expected exact out-of-band EndpointId');
  const r=lookup(alias);
  assert(r?.peer===peer&&r.state!=='revoked','Staged alias/identity mismatch or revoked');
  db.prepare("UPDATE contacts SET state='approved' WHERE alias=? AND peer=? AND state='pending'").run(alias,peer);
  const confirmed=lookup(alias);
  assert(confirmed.state==='approved','Not approved');
  return confirmed;
 }
 function revoke(alias){
  requireAlias(alias);
  const status=db.prepare("UPDATE contacts SET state='revoked' WHERE alias=?").run(alias);
  assert(status.changes,'Unknown alias');return lookup(alias);
 }
 return {lookup,auth,stage,approve,revoke,close:()=>db.close()};
}
function requireAlias(s){assert(typeof s==='string'&&/^[A-Za-z0-9_-]{1,24}$/.test(s),'Invalid owner alias');}
const [dir,op,alias,peer]=process.argv.slice(2);
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(op==='id')console.log(JSON.stringify({publicEndpointId:hex(endpointKey(dir).public())}));
  else{
   const r=registry(dir);
   try{assert(['stage','approve','revoke','lookup'].includes(op),'Expected id, stage, approve, revoke or lookup');console.log(JSON.stringify(r[op](alias,peer)??{state:'unknown'}));}
   finally{r.close();}
  }
 }catch(e){console.error(JSON.stringify({error:e.message}));process.exitCode=1;}
}
