#!/usr/bin/env node
// Adds a signed release to the self-hosted Firefox update manifest (updates/firefox.json).
// Firefox reads it through the manifest's update_url and installs the newest version it lists.
//
//   node scripts/add-firefox-update.mjs <manifest.json> <version> <download url> <signed .xpi>
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const ADDON_ID = 'primora@primora.app';
const [file, version, url, xpi] = process.argv.slice(2);
if (!file || !version || !url || !xpi) {
  console.error('usage: add-firefox-update.mjs <manifest.json> <version> <download url> <signed .xpi>');
  process.exit(1);
}
if (!/^\d+\.\d+\.\d+$/.test(version) || !url.startsWith('https://')) {
  console.error(`bad version (${version}) or non-https url (${url})`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(file, 'utf8'));
const addon = (manifest.addons ??= {})[ADDON_ID] ??= { updates: [] };
const hash = createHash('sha256').update(readFileSync(xpi)).digest('hex');

// One entry per version; a re-run replaces it instead of adding a duplicate.
addon.updates = addon.updates.filter((u) => u.version !== version);
addon.updates.push({ version, update_link: url, update_hash: `sha256:${hash}` });
const parts = (v) => v.split('.').map(Number);
addon.updates.sort((a, b) => {
  const [x, y] = [parts(a.version), parts(b.version)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
});

writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`${file}: ${version} -> ${url} (sha256:${hash.slice(0, 12)}…)`);
