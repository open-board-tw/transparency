#!/usr/bin/env node
/**
 * Yellow Card Ledger — v3.0 Release Checksum & Integrity Tool (scripts/build_dist.js)
 * Usage:
 *   node scripts/build_dist.js            # Generates SHA256SUMS.txt for all core release files
 *   node scripts/build_dist.js --check    # Verifies every file matches SHA256SUMS.txt
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const RELEASE_FILES = [
  'index.html',
  'tools.html',
  'styles.css',
  'public_ledger.json',
  'public_ledger.ndjson',
  'feed.xml',
  'api/summary.json',
  'robots.txt',
  'sitemap.xml',
  'DATA_DICTIONARY.md',
  'README.en.md',
  'HEALTH_REPORT.md',
  'CHANGELOG.md',
  'schema/public_ledger.schema.json',
  'snapshots/index.json',
  'site.config.json',
  'manifest.json',
  'sw.js',
  'icon.svg',
  'scripts/parse_issues_to_ledger.js',
  'scripts/verify_ledger_integrity.js',
  'scripts/generate_feed.js',
  'scripts/generate_api_index.js',
  'scripts/generate_seo_files.js',
  'scripts/benchmark_scale.js',
  'scripts/export_ndjson.js',
  'scripts/preflight_deploy.js',
  'scripts/normalize_ledger.js',
  'scripts/audit_html_security.js',
  'scripts/modularize.js',
  'scripts/repo_metrics.js',
  'scripts/generate_health_report.js',
  'scripts/migrate_ledger.js',
  'scripts/snapshot_archive.js',
  'scripts/diff_snapshots.js',
  'scripts/build_dist.js'
];

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function generateChecksums(rootDir) {
  const lines = [];
  for (const rel of RELEASE_FILES) {
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full)) {
      throw new Error(`Missing required release file: ${rel}`);
    }
    lines.push(`${sha256File(full)}  ${rel}`);
  }
  const content = lines.join('\n') + '\n';
  fs.writeFileSync(path.join(rootDir, 'SHA256SUMS.txt'), content, 'utf8');
  return lines.length;
}

function verifyChecksums(rootDir) {
  const sumsPath = path.join(rootDir, 'SHA256SUMS.txt');
  if (!fs.existsSync(sumsPath)) {
    return { ok: false, errors: ['SHA256SUMS.txt not found'] };
  }
  const lines = fs.readFileSync(sumsPath, 'utf8').trim().split('\n').filter(Boolean);
  const errors = [];
  for (const line of lines) {
    const m = line.match(/^([0-9a-f]{64})\s+(.+)$/);
    if (!m) {
      errors.push(`Invalid checksum line: ${line}`);
      continue;
    }
    const [, expected, rel] = m;
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full)) {
      errors.push(`Missing file: ${rel}`);
      continue;
    }
    const actual = sha256File(full);
    if (actual !== expected) {
      errors.push(`Checksum mismatch for ${rel}: expected=${expected} actual=${actual}`);
    }
  }
  return { ok: errors.length === 0, checked: lines.length, errors };
}

if (require.main === module) {
  const rootDir = process.cwd();
  const isCheck = process.argv.includes('--check');
  if (isCheck) {
    const res = verifyChecksums(rootDir);
    if (!res.ok) {
      console.error('CHECKSUM_VERIFY_FAILED:', res.errors.join('; '));
      process.exit(1);
    }
    console.log(`CHECKSUM_VERIFY_OK files=${res.checked}`);
  } else {
    const count = generateChecksums(rootDir);
    console.log(`CHECKSUM_GENERATED files=${count}`);
  }
}

module.exports = { RELEASE_FILES, generateChecksums, verifyChecksums };
