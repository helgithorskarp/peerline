import {createHash} from 'node:crypto';

const check='node_major_compatible';
const exact=(o,keys)=>o && !Array.isArray(o)&&typeof o==='object' && Object.keys(o).length===keys.length && keys.every(k=>Object.hasOwn(o,k));
const major=n=>Number.isInteger(n)&&n>=1&&n<=999;
const canonicalDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const hash=(...fields)=>createHash('sha256').update(JSON.stringify(fields)).digest('hex');
const inputKeys=['check','revision','observedAt','actualMajor','minimumMajor'];

export function outcome(fixture){
 if(!exact(fixture,inputKeys)||fixture.check!==check||!(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(fixture.revision??''))||typeof fixture.revision!=='string'||!canonicalDate(fixture.observedAt)||!major(fixture.actualMajor)||!major(fixture.minimumMajor)) throw Error('Invalid local diagnostic fixture');
 const {revision,observedAt,actualMajor,minimumMajor}=fixture;
 const result=actualMajor>=minimumMajor?'pass':'fail';
 const resultDigest=hash('peerline-check-v1',check,actualMajor,minimumMajor,result);
 const snapshotDigest=hash('peerline-snapshot-v1',revision,observedAt,resultDigest);
 return {version:1,check,revision,observedAt,actualMajor,minimumMajor,result,resultDigest,snapshotDigest};
}
export function inspect(claim,maxAgeSec=300,now=Date.now()){
 if(!Number.isInteger(maxAgeSec)||maxAgeSec<1||maxAgeSec>604800) throw Error('Invalid freshness threshold (1–604800 seconds)');
 if(!exact(claim,[...inputKeys,'version','result','resultDigest','snapshotDigest'])) throw Error('Invalid diagnostic response');
 const fixture=Object.fromEntries(inputKeys.map(k=>[k,claim[k]]));
 const verified=outcome(fixture);
 if(!Object.keys(verified).every(k=>claim[k]===verified[k])) throw Error('Inconsistent diagnostic response');
 const ageMs=now-Date.parse(claim.observedAt);
 return {...verified,ageMs,freshness:ageMs < -30000 ? 'future' : ageMs>maxAgeSec*1000 ? 'stale' : 'fresh',
  verification:'predicate and hashes consistent; revision, timestamp and inputs are peer assertions'};
}
export function compare(before,after,maxAgeSec=300,now=Date.now()){
 const a=inspect(before,maxAgeSec,now), b=inspect(after,maxAgeSec,now);
 return {resultChanged:a.result!==b.result,inputsChanged:a.resultDigest!==b.resultDigest,revisionChanged:a.revision!==b.revision,snapshotChanged:a.snapshotDigest!==b.snapshotDigest,earlierFreshness:a.freshness,laterFreshness:b.freshness,newerObservation:Date.parse(b.observedAt)>Date.parse(a.observedAt),earlierResult:a.result,laterResult:b.result,
  verification:'comparison of two peer assertions, no continuous watcher'};
}
export const strictRequest=d=>exact(d,['type','thread','field']);
