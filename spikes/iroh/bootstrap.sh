#!/bin/bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
test "$(node -p 'process.platform+"-"+process.arch')" = linux-x64
node -e 'if (!process.report.getReport().header.glibcVersionRuntime) process.exit(1)'
root=https://registry.npmjs.org/@number0
fetch(){
 curl -q --silent --show-error --fail --proto =https --connect-timeout 5 --max-time 30 --max-filesize 30000000 "$1" -o "$2"
}
fetch "$root/iroh/-/iroh-1.2.0.tgz" iroh-1.2.0.tgz
fetch "$root/iroh-linux-x64-gnu/-/iroh-linux-x64-gnu-1.2.0.tgz" iroh-linux-x64-gnu-1.2.0.tgz
node --input-type=module <<'PIN'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const pins={
 'iroh-1.2.0.tgz':'pZoVnL+8nK4DQG3owF5UQ/LcIjg7m2Ue1oeEUEhLsNt9RHtEFxiASNSPopOdsRfjRimJ/e6zjQ0k3iYE6N1hZQ==',
 'iroh-linux-x64-gnu-1.2.0.tgz':'SkZUe/dqv7J1kY3Af0Cu07ldfdstEDOz6F3yIKwMw/EpabhaE3fvdDbiDQoiMxbwgIiJMspChHRMZeC88Td3QQ=='
};
for(const [name,pin] of Object.entries(pins)){
 assert.equal(createHash('sha512').update(readFileSync(name)).digest('base64'),pin,'registry tarball hash mismatch: '+name);
 console.log('sha512 verified',name);
}
PIN
test ! -e node_modules
mkdir -p node_modules/@number0/iroh node_modules/@number0/iroh-linux-x64-gnu
tar -xzf iroh-1.2.0.tgz --directory node_modules/@number0/iroh --strip-components=1 --no-same-owner --no-same-permissions package/index.js package/index.d.ts package/package.json
tar -xzf iroh-linux-x64-gnu-1.2.0.tgz --directory node_modules/@number0/iroh-linux-x64-gnu --strip-components=1 --no-same-owner --no-same-permissions package/package.json package/iroh.linux-x64-gnu.node
