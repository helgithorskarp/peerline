import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {join} from 'node:path';

export const CHECK='retry_duplicate_risk';
export const exact=(x,keys)=>x!==null && typeof x==='object' && !Array.isArray(x) && Object.keys(x).length===keys.length && keys.every(k=>Object.hasOwn(x,k));
export const digest=(...xs)=>createHash('sha256').update(JSON.stringify(xs)).digest('hex');
const id=/^[a-f0-9]{32}$/;
const revision=/^[a-f0-9]{40}$/;
const times=[5,29,30,31,90,119,120,121];
export function query(q){
 if(!exact(q,['check','request','retry','clientKey','tenant','delaySeconds'])
    || q.check!==CHECK || typeof q.request!=='string'||!id.test(q.request)
    ||typeof q.retry!=='boolean'||!['reuse','rotate'].includes(q.clientKey)||!['same','different'].includes(q.tenant)
    ||!times.includes(q.delaySeconds))throw Error('Unsupported synthetic typed query');
 return {check:CHECK,request:q.request,retry:q.retry,clientKey:q.clientKey,tenant:q.tenant,delaySeconds:q.delaySeconds};
}
export function fixture(c){
 if(!exact(c,['committedHead','worktreeNonce','observedAt','dedupe','scope','windowSeconds'])
    ||typeof c.committedHead!=='string'||!revision.test(c.committedHead)||typeof c.worktreeNonce!=='string'||!id.test(c.worktreeNonce)
    ||typeof c.observedAt!=='string'||!Number.isFinite(Date.parse(c.observedAt))||new Date(c.observedAt).toISOString()!==c.observedAt
    ||!['none','client_key','job_id'].includes(c.dedupe)||!['tenant','global'].includes(c.scope)||![30,120].includes(c.windowSeconds))
   throw Error('Invalid local synthetic consumer snapshot');
 return c;
}
export function answer(input,local){
 const q=query(input), c=fixture(local);
 let reason='matching_record';
 if (!q.retry) reason='no_retry';
 else if (c.dedupe==='none') reason='dedupe_disabled';
 else if(c.dedupe==='client_key' && q.clientKey==='rotate')reason='key_changed';
 else if(c.scope==='tenant' && q.tenant==='different')reason='partition_changed';
 else if(q.delaySeconds>=c.windowSeconds)reason='window_expired';
 const decision=reason==='no_retry'?'not_retried':reason==='matching_record'?'deduped':'duplicate';
 // Private random worktreeNonce prevents templated enumeration, but this is not machine attestation.
 const snapshotRevision=digest('retry-worktree-v1',c.committedHead,c.worktreeNonce,c.dedupe,c.scope,c.windowSeconds);
 const decisionDigest=digest('retry-answer-v1',q.request,q.retry,q.clientKey,q.tenant,q.delaySeconds,decision,reason,c.committedHead,snapshotRevision,c.observedAt);
 return {check:CHECK,request:q.request,decision,reason,committedHead:c.committedHead,snapshotRevision,observedAt:c.observedAt,decisionDigest,synthetic:true};
}
export function inspectReceipt(input,receipt,now=Date.now()){
 const q=query(input);
 const fields=['check','request','decision','reason','committedHead','snapshotRevision','observedAt','decisionDigest','synthetic'];
 const decisions={no_retry:'not_retried',matching_record:'deduped',dedupe_disabled:'duplicate',key_changed:'duplicate',partition_changed:'duplicate',window_expired:'duplicate'};
 if(!exact(receipt,fields)||receipt.check!==CHECK||receipt.request!==q.request||receipt.synthetic!==true||
    typeof receipt.reason!=='string'||!Object.hasOwn(decisions,receipt.reason)||decisions[receipt.reason]!==receipt.decision||
    (q.retry===(receipt.decision==='not_retried'))||typeof receipt.committedHead!=='string'||!revision.test(receipt.committedHead)||
    typeof receipt.snapshotRevision!=='string'||! /^[a-f0-9]{64}$/.test(receipt.snapshotRevision)||
    typeof receipt.observedAt!=='string'||!Number.isFinite(Date.parse(receipt.observedAt))||new Date(receipt.observedAt).toISOString()!==receipt.observedAt||
    !Number.isSafeInteger(now))throw Error('Invalid synthetic receipt');
 const got=digest('retry-answer-v1',q.request,q.retry,q.clientKey,q.tenant,q.delaySeconds,receipt.decision,receipt.reason,receipt.committedHead,receipt.snapshotRevision,receipt.observedAt);
 if(got!==receipt.decisionDigest)throw Error('Inconsistent synthetic receipt');
 const ageMs=now-Date.parse(receipt.observedAt);
 return {...receipt,ageMs,freshness:ageMs < -30_000?'future':ageMs>300_000?'stale':'fresh',verification:'integrity and typed consistency checked; private policy and observation remain peer assertions'};
}
export function readRoleFile(localDir,role){
 if(!['producer','consumer'].includes(role))throw Error('Invalid local role');
 const f=fs.openSync(join(localDir,role+'.json'),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
 try{
  const stat=fs.fstatSync(f);
  if(!stat.isFile()||stat.size>1024)throw Error('Expected small local fixture');
  const b=Buffer.alloc(1025), n=fs.readSync(f,b,0,b.length,0);
  if(n>1024)throw Error('Fixture too large');
  return JSON.parse(b.subarray(0,n).toString('utf8'));
 }finally{fs.closeSync(f);}
}
