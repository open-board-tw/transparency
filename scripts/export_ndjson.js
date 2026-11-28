#!/usr/bin/env node
/**
 * Yellow Card Ledger — NDJSON (JSON Lines) Exporter (scripts/export_ndjson.js, v24.0)
 * Zero external dependencies. Strips privateVault defensively and generates public_ledger.ndjson
 * for pandas / DuckDB / jq workflows.
 */

'use strict';

const fs = require('fs');
const path = require('path');

function toNdjson(records) {
  const list = Array.isArray(records) ? records.filter((r) => r && typeof r === 'object') : [];
  return list.map((r) => {
    const clean = { ...r };
    delete clean.privateVault;
    return JSON.stringify(clean);
  }).join('\n') + (list.length ? '\n' : '');
}

if (require.main === module) {
  const rootDir = process.cwd();
  const ledgerPath = path.join(rootDir, 'public_ledger.json');
  const outPath = path.join(rootDir, 'public_ledger.ndjson');
  const records = fs.existsSync(ledgerPath) ? JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) : [];
  const ndjson = toNdjson(records);
  fs.writeFileSync(outPath, ndjson, 'utf8');
  console.log(`NDJSON_GENERATED lines=${records.length} bytes=${Buffer.byteLength(ndjson, 'utf8')}`);
}

module.exports = { toNdjson };
