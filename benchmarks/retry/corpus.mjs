import {randomBytes,randomInt} from 'node:crypto';
import fs from 'node:fs';
import {join} from 'node:path';
const uuid=()=>randomBytes(16).toString('hex');
const choose=xs=>xs[randomInt(xs.length)];
const mk=dir=>fs.mkdirSync(dir,{mode:0o700});
const create=(dir,id,o)=>fs.writeFileSync(join(dir,id),JSON.stringify(o),{mode:0o600,flag:'wx'});
export const HEAD='9'.repeat(40); // A synthetic constant, not any repository's HEAD.
export function bootstrap(root){
 const homes={producer:join(root,'producer'),consumer:join(root,'consumer'),scorer:join(root,'scorer')};
 for(const dir of Object.values(homes))mk(dir);
 return homes;
}
export function sample(){ // Called only after isolated fixture slots exist.
 return {
  producer:{check:'retry_duplicate_risk',request:uuid(),retry:choose([false,true,true]),clientKey:choose(['reuse','rotate']),
   tenant:choose(['same','different']),delaySeconds:choose([5,29,30,31,90,119,120,121])},
  consumer:{committedHead:HEAD,worktreeNonce:uuid(),observedAt:new Date().toISOString(),dedupe:choose(['none','client_key','job_id']),
   scope:choose(['tenant','global']),windowSeconds:choose([30,120])}
 };
}
export function assign(homes,{producer,consumer}){
 create(homes.producer,'producer.json',producer);
 create(homes.consumer,'consumer.json',consumer);
 // Independent scorer receives a private answer-key input copy, not a worker policy import.
 create(homes.scorer,'oracle.json',{producer,consumer});
}
export function replaceConsumer(homes,consumer){
 const old=JSON.parse(fs.readFileSync(join(homes.scorer,'oracle.json')));
 create(homes.consumer,'consumer.next',consumer);fs.renameSync(join(homes.consumer,'consumer.next'),join(homes.consumer,'consumer.json'));
 create(homes.scorer,'oracle.next',{producer:old.producer,consumer});fs.renameSync(join(homes.scorer,'oracle.next'),join(homes.scorer,'oracle.json'));
}
