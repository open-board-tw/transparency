#!/usr/bin/env node
/**
 * Yellow Card Ledger — Static Machine-Readable API Generator (scripts/generate_api_index.js, v22.0)
 * Zero external dependencies. Generates:
 *   1. api/summary.json — aggregate statistics, SHA-256 fingerprint, & complete endpoint directory
 *   2. api/cases/<id>.json — per-case static JSON endpoints (stripped of privateVault, with SHA-256)
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function readRepoVersion(rootDir) {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
    return pkg.version || '18.0.0';
  } catch (e) {
    return '18.0.0';
  }
}

function buildPerCasePayload(record, version = '18.0.0') {
  const clean = record && typeof record === 'object' ? { ...record } : {};
  delete clean.privateVault;
  const sha256 = crypto.createHash('sha256').update(JSON.stringify(clean), 'utf8').digest('hex');
  return {
    schema: 'yc-api-case-v1',
    version,
    disclaimer: '本端點僅提供單案去個資公開紀錄，不代表主管機關違法或裁罰認定。',
    sha256,
    record: clean
  };
}

function buildApiSummary(records, version = '18.0.0') {
  const list = Array.isArray(records) ? records.filter((c) => c && typeof c === 'object') : [];
  const byDomain = { consumer: 0, traffic: 0, noise: 0 };
  const byVerifyStatus = { persists: 0, unchecked: 0, modified: 0, delisted: 0, contested: 0 };
  const byEnforcement = { advisory_only: 0, penalized: 0, none: 0 };

  for (const c of list) {
    const d = c.domain || 'consumer';
    if (byDomain[d] !== undefined) byDomain[d]++;
    const vs = c.verifyStatus || 'unchecked';
    if (byVerifyStatus[vs] !== undefined) byVerifyStatus[vs]++;
    const enf = (c.officialEnforcement && c.officialEnforcement.status) || 'advisory_only';
    if (byEnforcement[enf] !== undefined) byEnforcement[enf]++;
  }

  const archivedCount = list.filter((c) => c && c.waybackUrl && String(c.waybackUrl).startsWith('http')).length;
  const archiveCoverage = { archivedCount, totalCases: list.length, coveragePct: list.length ? Math.round((archivedCount / list.length) * 100) : 0 };
  const ledgerSha256 = crypto.createHash('sha256').update(JSON.stringify(list), 'utf8').digest('hex');
  const caseEndpoints = {};
  for (const c of list) {
    if (c.id && /^[A-Za-z0-9_-]+$/.test(String(c.id))) {
      caseEndpoints[c.id] = `./api/cases/${c.id}.json`;
    }
  }

  return {
    schema: 'yc-api-summary-v1',
    version,
    generatedAt: new Date().toISOString(),
    disclaimer: '本端點僅提供去個資之客觀公開統計摘要，不代表主管機關違法或裁罰認定。',
    totalCases: list.length,
    byDomain,
    byVerifyStatus,
    byEnforcement,
    archiveCoverage,
    ledgerSha256,
    endpoints: {
      ledger: './public_ledger.json',
      ndjson: './public_ledger.ndjson',
      atomFeed: './feed.xml',
      schema: './schema/public_ledger.schema.json',
      snapshots: './snapshots/index.json',
      healthReport: './HEALTH_REPORT.md',
      checksums: './SHA256SUMS.txt'
    },
    caseEndpoints
  };
}


function pruneStaleCaseFiles(casesDir, validIds) {
  if (!fs.existsSync(casesDir)) return 0;
  const keep = new Set(Array.isArray(validIds) ? validIds.map((id) => `${id}.json`) : []);
  let removed = 0;
  for (const name of fs.readdirSync(casesDir)) {
    if (!name.endsWith('.json')) continue;
    if (!keep.has(name)) {
      fs.unlinkSync(path.join(casesDir, name));
      removed++;
    }
  }
  return removed;
}

if (require.main === module) {
  const rootDir = process.cwd();
  const version = readRepoVersion(rootDir);
  const ledgerPath = path.join(rootDir, 'public_ledger.json');
  const apiDir = path.join(rootDir, 'api');
  const casesDir = path.join(apiDir, 'cases');
  if (!fs.existsSync(casesDir)) fs.mkdirSync(casesDir, { recursive: true });
  const records = fs.existsSync(ledgerPath) ? JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) : [];
  const summary = buildApiSummary(records, version);
  fs.writeFileSync(path.join(apiDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');

  const validIds = [];
  let writtenCases = 0;
  for (const rec of records) {
    if (!rec || !rec.id || !/^[A-Za-z0-9_-]+$/.test(String(rec.id))) continue;
    validIds.push(rec.id);
    const payload = buildPerCasePayload(rec, version);
    fs.writeFileSync(path.join(casesDir, `${rec.id}.json`), JSON.stringify(payload, null, 2) + '\n', 'utf8');
    writtenCases++;
  }
  const pruned = pruneStaleCaseFiles(casesDir, validIds);
  console.log(`API_SUMMARY_GENERATED total=${summary.totalCases} caseEndpoints=${writtenCases} pruned=${pruned} sha256=${summary.ledgerSha256.slice(0, 16)}`);
}

module.exports = { buildApiSummary, buildPerCasePayload, pruneStaleCaseFiles };
