import assert from 'node:assert/strict';
import iroh from '@number0/iroh';
export const { Endpoint, EndpointId, EndpointAddr, RelayMode, SecretKey } = iroh;
export const ALPN = Array.from(Buffer.from('peerline/loopback-probe/1'));
export const literals = /^(?:127\.0\.0\.1|\[::1\]):[1-9]\d*$/;
export async function bind(key,alpn=ALPN) {
 const b = Endpoint.builder();
 b.applyMinimal();                         // tagged Iroh 1.4.1 adds crypto, not address lookup
 b.relayMode(RelayMode.disabled());
 b.bindAddr('127.0.0.1:0');                 // replace default wildcard for both families
 b.bindAddr('[::1]:0');
 b.secretKey(key.toBytes());
 b.alpns([alpn]);
 const endpoint = await b.bind();
 try {
  const sockets=endpoint.boundSockets();
  assert.ok(sockets.length>0 && sockets.every(a=>literals.test(a)), 'not loopback-only');
  assert.equal(endpoint.addr().relayUrl(), null);
  assert.ok(endpoint.id().equals(key.public()));
  return endpoint;
 } catch(e) { await endpoint.close(); throw e; }
}
