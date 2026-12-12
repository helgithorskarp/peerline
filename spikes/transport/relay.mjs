import http from 'node:http';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const [dbPath, port='0'] = process.argv.slice(2);
if (!dbPath) throw Error('Usage: node relay.mjs PATH [PORT]');
process.umask(0o077);
const db = new DatabaseSync(dbPath);
db.exec(`
 PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, auth TEXT NOT NULL UNIQUE);
 CREATE TABLE IF NOT EXISTS pairs(id TEXT PRIMARY KEY, a TEXT NOT NULL, b TEXT, exp INTEGER NOT NULL, banned INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE IF NOT EXISTS mail(pair TEXT NOT NULL, id TEXT NOT NULL, src TEXT NOT NULL, dst TEXT NOT NULL, payload TEXT NOT NULL, time INTEGER NOT NULL, ack INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(pair,id));
`);
const get = (s,...a) => db.prepare(s).get(...a);
const rows = (s,...a) => db.prepare(s).all(...a);
const run = (s,...a) => db.prepare(s).run(...a);
const fail = (status, message) => {throw Object.assign(Error(message), {status});};
const token = (n=24) => crypto.randomBytes(n).toString('base64url');
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const valid = s=>typeof s==='string' && /^[A-Za-z0-9_-]{32}$/.test(s);
const minute = 60_000;
const pairFor = (pair, me) => {
 if (!valid(pair)) fail(400,'Invalid pair');
 const p = get('SELECT * FROM pairs WHERE id=? AND (a=? OR b=?)',pair,me,me);
 if (!p || p.banned) fail(404,'Pair is unavailable');
 return p;
};
async function body(req) {
  let bytes=0; const parts=[];
  for await (const part of req) {
    bytes+=part.length;
    if (bytes>8192) fail(413,'Message too large');
    parts.push(part);
  }
  try {const x=JSON.parse(Buffer.concat(parts)); if (!x || typeof x!=='object' || Array.isArray(x)) throw Error(); return x;}
  catch {fail(400,'Invalid JSON');}
}
const server = http.createServer(async (req,res)=>{
  try {
    if (req.method!=='POST') fail(405,'POST required');
    const d=await body(req), now=Date.now();
    run('DELETE FROM mail WHERE time < ?',now-24*60*minute);
    let out={};
    if (req.url==='/register') {
      if (get('SELECT count(*) AS n FROM accounts').n>=64) fail(429,'Prototype account cap reached');
      const id=token(), auth=token(32);
      run('INSERT INTO accounts VALUES(?,?)',id,hash(auth));
      out={id,auth};
    } else {
      const raw=req.headers.authorization;
      const me=typeof raw==='string' && /^Bearer [A-Za-z0-9_-]{43}$/.test(raw) && get('SELECT id FROM accounts WHERE auth=?',hash(raw.slice(7)))?.id;
      if (!me) fail(401,'Sign in required');
      if (req.url==='/invite') {
        if (!valid(d.pair)) fail(400,'Invalid pair');
        if (get('SELECT COUNT(*) AS n FROM pairs WHERE a=? AND banned=0 AND (b IS NOT NULL OR exp>?)',me,now).n>=16) fail(429,'Contact limit reached');
        run('INSERT OR IGNORE INTO pairs(id,a,exp) VALUES(?,?,?)',d.pair,me,now+60*minute);
        const p=pairFor(d.pair,me);
        if (p.a!==me || p.exp<=now) fail(409,'Invite unavailable');
        out={pending:!p.b};
      } else if(req.url==='/accept') {
        if (!valid(d.pair)) fail(400,'Invalid pair');
        let p=get('SELECT * FROM pairs WHERE id=?',d.pair);
        if (!p || p.banned || p.a===me || (p.b && p.b!==me) || (!p.b && p.exp<=now)) fail(404,'Invite unavailable');
        run('UPDATE pairs SET b=? WHERE id=? AND b IS NULL',me,d.pair);
        out={self:me, peer:p.a};
      } else if (req.url==='/status') {
        const p=pairFor(d.pair,me);
        out={self:me,peer:p.a===me?p.b:p.a,pending:!p.b};
      } else if (req.url==='/revoke') {
        if (!valid(d.pair)) fail(400,'Invalid pair');
        // Either participant can confirm the ban even if an earlier attempt
        // committed before its response was lost. No outsider gets that receipt.
        const p=get('SELECT id,banned FROM pairs WHERE id=? AND (a=? OR b=?)',d.pair,me,me);
        if (!p) fail(404,'Pair is unavailable');
        if (!p.banned) {
          db.exec('BEGIN');
          try { run('UPDATE pairs SET banned=1 WHERE id=?',d.pair); run('DELETE FROM mail WHERE pair=?',d.pair); db.exec('COMMIT'); }
          catch(e) {db.exec('ROLLBACK');throw e;}
        }
        out={revoked:true};
      } else if (req.url==='/send') {
        const p=pairFor(d.pair,me), dst=p.a===me?p.b:p.a;
        if (!dst) fail(409,'Awaiting acceptance');
        if (!valid(d.id) || typeof d.payload!=='string' || d.payload.length>4096 || !/^[A-Za-z0-9_-]+$/.test(d.payload)) fail(400,'Invalid envelope');
        const prev=get('SELECT src,payload FROM mail WHERE pair=? AND id=?',d.pair,d.id);
        if (prev && (prev.src!==me || prev.payload!==d.payload)) fail(409,'ID conflict');
        if (!prev) {
          if (get('SELECT count(*) AS n FROM mail WHERE pair=? AND (time>? OR ack=0)',d.pair,now-10*minute).n>=32) fail(429,'Contact send budget exceeded');
          run('INSERT INTO mail(pair,id,src,dst,payload,time) VALUES(?,?,?,?,?,?)',d.pair,d.id,me,dst,d.payload,now);
        }
        out={queued:true};
      } else if (req.url==='/poll') {
        const prefix='SELECT mail.pair,mail.id,mail.src,mail.payload FROM mail JOIN pairs ON mail.pair=pairs.id WHERE dst=? AND ack=0 AND banned=0';
        const order=' ORDER BY mail.time,mail.id LIMIT 32';
        if (d.pair===undefined) out={messages:rows(prefix+order,me)};
        else {
          pairFor(d.pair,me);
          out={messages:rows(prefix+' AND mail.pair=?'+order,me,d.pair)};
        }
      } else if (req.url==='/ack') {
        pairFor(d.pair,me);
        if (!valid(d.id)) fail(400,'Invalid id');
        run('UPDATE mail SET ack=1 WHERE pair=? AND id=? AND dst=?',d.pair,d.id,me);
        out={acked:true};
      } else fail(404,'Unknown endpoint');
    }
    res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify(out));
  } catch(e) {
    res.writeHead(e.status??500,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify({error:e.status?e.message:'Relay internal error'}));
  }
});
server.requestTimeout=5000;
server.listen(Number(port),'127.0.0.1',()=>console.log(JSON.stringify({relay:'http://127.0.0.1:'+server.address().port})));
