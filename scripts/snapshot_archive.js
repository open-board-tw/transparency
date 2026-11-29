#!/usr/bin/env node
/**
 * Yellow Card Ledger — Point-in-Time Archival Snapshot Tool (scripts/snapshot_archive.js, v16.0)
 * Usage:
 *   node scripts/snapshot_archive.js [YYYY-MM-DD]  # Create or update snapshot & snapshots/index.json
 *   node scripts/snapshot_archive.js --verify      # Verify all snapshots match index.json SHA-256 & counts
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function createSnapshot(rootDir, dateOverride) {
  const ledgerPath = path.join(rootDir, 'public_ledger.json');
  const raw = fs.readFileSync(ledgerPath, 'utf8');
  const records = JSON.parse(raw);
  const sha256 = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
  const dateStr = dateOverride || new Date().toISOString().slice(0, 10);

  const snapDir = path.join(rootDir, 'snapshots');
  if (!fs.existsSync(snapDir)) fs.mkdirSync(snapDir, { recursive: true });

  const snapName = `ledger_${dateStr}.json`;
  const snapPath = path.join(snapDir, snapName);
  // v25.1：過去日期的快照不可改寫（歷史不可抹除）。只有「今天」的快照可在同日多次同步時更新。
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (fs.existsSync(snapPath) && dateStr < todayUtc && fs.readFileSync(snapPath, 'utf8') !== raw) {
    throw new Error(`SNAPSHOT_IMMUTABLE: snapshots/${snapName} already exists for a past date and differs from current ledger; refusing to overwrite history`);
  }
  fs.writeFileSync(snapPath, raw, 'utf8');

  const indexPath = path.join(snapDir, 'index.json');
  const index = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, 'utf8')) : [];
  const entry = { date: dateStr, file: snapName, count: records.length, sha256 };
  const existingIdx = index.findIndex((x) => x.date === dateStr);
  if (existingIdx !== -1) index[existingIdx] = entry;
  else index.push(entry);
  index.sort((a, b) => String(b.date).localeCompare(String(a.date)));

  fs.writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n', 'utf8');
  return entry;
}

function verifySnapshots(rootDir) {
  const snapDir = path.join(rootDir, 'snapshots');
  const indexPath = path.join(snapDir, 'index.json');
  const errors = [];
  if (!fs.existsSync(indexPath)) {
    return { ok: false, checked: 0, errors: ['snapshots/index.json not found'] };
  }
  let index;
  try {
    index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
  } catch (err) {
    return { ok: false, checked: 0, errors: [`snapshots/index.json invalid JSON: ${err.message}`] };
  }
  if (!Array.isArray(index) || index.length === 0) {
    return { ok: false, checked: 0, errors: ['snapshots/index.json must be a non-empty array'] };
  }

  for (const entry of index) {
    if (!entry || !entry.file || !/^[0-9a-f]{64}$/.test(String(entry.sha256 || ''))) {
      errors.push(`Invalid snapshot index entry: ${JSON.stringify(entry)}`);
      continue;
    }
    const snapPath = path.join(snapDir, path.basename(entry.file));
    if (!fs.existsSync(snapPath)) {
      errors.push(`Missing snapshot file: snapshots/${entry.file}`);
      continue;
    }
    const raw = fs.readFileSync(snapPath, 'utf8');
    const actualSha = crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
    if (actualSha !== entry.sha256) {
      errors.push(`Snapshot SHA-256 mismatch for ${entry.file}: expected=${entry.sha256} actual=${actualSha}`);
    }
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed) || parsed.length !== entry.count) {
        errors.push(`Snapshot count mismatch for ${entry.file}: expected=${entry.count} actual=${Array.isArray(parsed) ? parsed.length : 'non-array'}`);
      }
    } catch (err) {
      errors.push(`Snapshot JSON parse error for ${entry.file}: ${err.message}`);
    }
  }

  return { ok: errors.length === 0, checked: index.length, errors };
}

if (require.main === module) {
  const rootDir = process.cwd();
  if (process.argv.includes('--verify')) {
    const res = verifySnapshots(rootDir);
    if (!res.ok) {
      console.error('SNAPSHOT_VERIFY_FAILED:', res.errors.join('; '));
      process.exit(1);
    }
    console.log(`SNAPSHOT_VERIFY_OK count=${res.checked}`);
  } else {
    const entry = createSnapshot(rootDir, process.argv[2]);
    console.log(`SNAPSHOT_OK date=${entry.date} count=${entry.count} sha256=${entry.sha256.slice(0, 16)}`);
  }
}

module.exports = { createSnapshot, verifySnapshots };
