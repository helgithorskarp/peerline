#!/bin/bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
node --input-type=module -e '
const [major,minor]=process.versions.node.split(".").map(Number);
if (process.platform!=="darwin" || process.arch!=="arm64" || major<22 || (major===22&&minor<13) || Number(process.versions.napi)<8) {
  console.error("Use existing native Apple Silicon Node 22.13.0+ with Node-API v8 or newer");
  process.exit(1);
}
await import("node:sqlite");'
test ! -e node_modules || { echo 'Use a new private scratch directory with no node_modules' >&2; exit 1; }
scratch="$(mktemp -d .iroh-stage.XXXXXX)"
trap 'rm -rf -- "$scratch"' EXIT
root=https://registry.npmjs.org/@number0
fetch(){
 curl -q --silent --show-error --fail --proto =https --connect-timeout 5 --max-time 30 --max-filesize 30000000 "$1" -o "$scratch/$2"
}
fetch "$root/iroh/-/iroh-1.2.0.tgz" iroh-1.2.0.tgz
fetch "$root/iroh-darwin-arm64/-/iroh-darwin-arm64-1.2.0.tgz" iroh-darwin-arm64-1.2.0.tgz
node --input-type=module - "$scratch" <<'PIN'
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const pins={
 'iroh-1.2.0.tgz':'pZoVnL+8nK4DQG3owF5UQ/LcIjg7m2Ue1oeEUEhLsNt9RHtEFxiASNSPopOdsRfjRimJ/e6zjQ0k3iYE6N1hZQ==',
 'iroh-darwin-arm64-1.2.0.tgz':'91oxmPrYiCnU0APp/Ky0mgNOxaIukQDFUvxth32TDq38vJs0lDX9ppAsWrkCA+4A/kJnAt1hc7YhIKcIGD3xOA=='
};
for(const [name,pin] of Object.entries(pins)){
 assert.equal(createHash('sha512').update(readFileSync(join(process.argv[2],name))).digest('base64'),pin,'registry asset hash mismatch: '+name);
 console.log('SHA-512 verified',name);
}
PIN
mkdir -p "$scratch/node_modules/@number0/iroh" "$scratch/node_modules/@number0/iroh-darwin-arm64"
tar -xzf "$scratch/iroh-1.2.0.tgz" -C "$scratch/node_modules/@number0/iroh" --strip-components=1 --no-same-owner --no-same-permissions package/index.js package/index.d.ts package/package.json
tar -xzf "$scratch/iroh-darwin-arm64-1.2.0.tgz" -C "$scratch/node_modules/@number0/iroh-darwin-arm64" --strip-components=1 --no-same-owner --no-same-permissions package/package.json package/iroh.darwin-arm64.node
mv "$scratch/node_modules" node_modules
