#!/usr/bin/env node
/**
 * Yellow Card Ledger — Pre-Deployment Preflight Verification Tool (scripts/preflight_deploy.js, v25.0)
 * Run `npm run preflight` before pushing to GitHub Pages to confirm zero PII,
 * zero external scripts, CSP presence, complete workflows, cross-artifact parity
 * (JSON/NDJSON/API summary/per-case endpoints), valid snapshots, and valid SHA256SUMS.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { detectPii } = require(path.join(__dirname, 'parse_issues_to_ledger.js'));
const { verifyChecksums } = require(path.join(__dirname, 'build_dist.js'));
const { verifySnapshots } = require(path.join(__dirname, 'snapshot_archive.js'));

const REQUIRED_PATHS = [
  'index.html',
  'tools.html',
  'styles.css',
  'public_ledger.json',
  'public_ledger.ndjson',
  'feed.xml',
  'api/summary.json',
  'schema/public_ledger.schema.json',
  'snapshots/index.json',
  'robots.txt',
  'sitemap.xml',
  'site.config.json',
  'manifest.json',
  'sw.js',
  'icon.svg',
  'SHA256SUMS.txt',
  'LICENSE',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'DATA_DICTIONARY.md',
  'package.json',
  '.github/ISSUE_TEMPLATE/yellow-card-report.yml',
  '.github/ISSUE_TEMPLATE/merchant-correction.yml',
  '.github/workflows/ci-test.yml',
  '.github/workflows/sync-ledger.yml',
  '.github/workflows/release.yml'
];

function runPreflight(rootDir) {
  const errors = [];
  for (const rel of REQUIRED_PATHS) {
    if (!fs.existsSync(path.join(rootDir, rel))) {
      errors.push(`Missing required deployment file: ${rel}`);
    }
  }

  for (const page of ['index.html', 'tools.html']) {
    const pageHtml = fs.existsSync(path.join(rootDir, page))
      ? fs.readFileSync(path.join(rootDir, page), 'utf8')
      : '';
    if (/<script[^>]+src=["']https?:\/\//i.test(pageHtml)) {
      errors.push(`${page} contains external <script> tag`);
    }
    if (!pageHtml.includes('http-equiv="Content-Security-Policy"')) {
      errors.push(`${page} missing Content-Security-Policy meta tag`);
    }
  }

  // Zero-PII scan across every generated public data artifact
  for (const dataRel of ['site.config.json', 'public_ledger.json', 'public_ledger.ndjson', 'feed.xml', 'api/summary.json']) {
    const full = path.join(rootDir, dataRel);
    if (fs.existsSync(full)) {
      const hits = detectPii(fs.readFileSync(full, 'utf8'));
      if (hits.length > 0) {
        errors.push(`PII detected in ${dataRel}: ${hits.map((h) => h.type).join(', ')}`);
      }
    }
  }

  // v18.0: Cross-artifact parity check (public_ledger.json <-> ndjson <-> api/summary.json <-> api/cases/<id>.json)
  const ledgerPath = path.join(rootDir, 'public_ledger.json');
  const ndjsonPath = path.join(rootDir, 'public_ledger.ndjson');
  const summaryPath = path.join(rootDir, 'api', 'summary.json');
  if (fs.existsSync(ledgerPath)) {
    try {
      const records = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
      const expectedSha = crypto.createHash('sha256').update(JSON.stringify(records), 'utf8').digest('hex');

      if (fs.existsSync(ndjsonPath)) {
        const ndLines = fs.readFileSync(ndjsonPath, 'utf8').trim().split('\n').filter(Boolean);
        if (ndLines.length !== records.length) {
          errors.push(`Cross-artifact mismatch: public_ledger.ndjson lines (${ndLines.length}) !== public_ledger.json (${records.length})`);
        }
      }
      const pkgPath = path.join(rootDir, 'package.json');
      const pkgVersion = fs.existsSync(pkgPath) ? (JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version || '') : '';
      if (pkgVersion) {
        const parts = pkgVersion.split('.');
        const expectedCache = `yc-ledger-v${parts[0]}-${parts[1] || '0'}`;
        const swPath = path.join(rootDir, 'sw.js');
        if (fs.existsSync(swPath)) {
          const swText = fs.readFileSync(swPath, 'utf8');
          if (!swText.includes(expectedCache)) {
            errors.push(`Cross-artifact mismatch: sw.js CACHE_NAME does not match ${expectedCache}`);
          }
        }
      }
      if (fs.existsSync(summaryPath)) {
        const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
        if (summary.totalCases !== records.length) {
          errors.push(`Cross-artifact mismatch: api/summary.json totalCases (${summary.totalCases}) !== public_ledger.json (${records.length})`);
        }
        if (summary.ledgerSha256 !== expectedSha) {
          errors.push(`Cross-artifact mismatch: api/summary.json ledgerSha256 stale`);
        }
        if (pkgVersion && summary.version !== pkgVersion) {
          errors.push(`Cross-artifact mismatch: api/summary.json version (${summary.version}) !== package.json (${pkgVersion})`);
        }
      }
      for (const rec of records) {
        if (!rec || !rec.id) continue;
        const caseApiPath = path.join(rootDir, 'api', 'cases', `${rec.id}.json`);
        if (!fs.existsSync(caseApiPath)) {
          errors.push(`Missing per-case static API file: api/cases/${rec.id}.json`);
        } else {
          const rawCase = fs.readFileSync(caseApiPath, 'utf8');
          const hits = detectPii(rawCase);
          if (hits.length > 0) {
            errors.push(`PII detected in api/cases/${rec.id}.json: ${hits.map((h) => h.type).join(', ')}`);
          }
          const casePayload = JSON.parse(rawCase);
          const clean = { ...rec };
          delete clean.privateVault;
          const expectedCaseSha = crypto.createHash('sha256').update(JSON.stringify(clean), 'utf8').digest('hex');
          if (casePayload.sha256 !== expectedCaseSha) {
            errors.push(`Cross-artifact mismatch: api/cases/${rec.id}.json sha256 stale`);
          }
          if (casePayload.record && Object.prototype.hasOwnProperty.call(casePayload.record, 'privateVault')) {
            errors.push(`Private data leakage in api/cases/${rec.id}.json: privateVault present`);
          }
        }
      }
    } catch (err) {
      errors.push(`Cross-artifact parity check parse error: ${err.message}`);
    }
  }

  const snap = verifySnapshots(rootDir);
  if (!snap.ok) {
    errors.push(`Snapshot verification failed: ${snap.errors.join('; ')}`);
  }

  const chk = verifyChecksums(rootDir);
  if (!chk.ok) {
    errors.push(`SHA256SUMS verification failed: ${chk.errors.join('; ')}`);
  }

  return {
    ok: errors.length === 0,
    checkedPaths: REQUIRED_PATHS.length,
    checksumFiles: chk.checked || 0,
    snapshots: snap.checked || 0,
    errors
  };
}

if (require.main === module) {
  const res = runPreflight(process.cwd());
  if (!res.ok) {
    console.error('PREFLIGHT_FAILED:');
    for (const e of res.errors) console.error(' - ' + e);
    process.exit(1);
  }
  console.log(`PREFLIGHT_OK paths=${res.checkedPaths} checksumFiles=${res.checksumFiles} snapshots=${res.snapshots} zeroPii=true zeroExternalJs=true`);
}

module.exports = { REQUIRED_PATHS, runPreflight };
