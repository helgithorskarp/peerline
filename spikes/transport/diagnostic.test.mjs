import {test} from 'node:test';
import assert from 'node:assert/strict';
import {outcome,inspect,compare,strictRequest} from './diagnostic.mjs';
const now=Date.parse('2026-12-12T23:00:00.000Z');
const fixture={check:'node_major_compatible',revision:'a'.repeat(40),observedAt:'2026-12-12T22:59:00.000Z',actualMajor:20,minimumMajor:22};
test('predicate, snapshot integrity and freshness are independently checked',()=>{
 const snap=outcome(fixture);
 assert.equal(snap.result,'fail');
 assert.equal(inspect(snap,300,now).freshness,'fresh');
 assert.equal(inspect(snap,15,now).freshness,'stale');
 assert.equal(inspect(outcome({...fixture,observedAt:'2026-12-12T23:01:00.000Z'}),300,now).freshness,'future');
 assert.throws(()=>inspect({...snap,result:'pass'},300,now),/Inconsistent/);
 assert.throws(()=>inspect({...snap,transcript:'private'},300,now),/Invalid/);
 assert.throws(()=>outcome({...fixture,command:'synthetic forbidden extra field'}),/Invalid/);
 assert.throws(()=>outcome({...fixture,observedAt:'2026-02-30T23:00:00.000Z'}),/Invalid/);
 assert.equal(strictRequest({type:'request',thread:'fixture',field:'diagnostic',file:'not authorized'}),false);
});
test('new revision and timestamp do not imply that the result changed',()=>{
 const before=outcome(fixture), revised=outcome({...fixture,revision:'b'.repeat(40),observedAt:'2026-12-12T23:00:00.000Z'});
 const actual=compare(before,revised,300,now);
 assert.ok(actual.revisionChanged&&actual.snapshotChanged&&actual.newerObservation);
 assert.equal(actual.resultChanged,false);assert.equal(actual.inputsChanged,false);
 const improved=outcome({...fixture,actualMajor:22});
 const changed=compare(revised,improved,300,now);
 assert.ok(changed.resultChanged&&changed.inputsChanged);
 assert.equal(changed.laterResult,'pass');
});
