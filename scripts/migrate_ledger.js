#!/usr/bin/env node
/**
 * Yellow Card Ledger — Cross-Version Legacy Ledger Migrator (scripts/migrate_ledger.js, v23.0)
 * Safely upgrades v1–v8 legacy public_ledger.json files to the v23.0 JSON Schema Draft 2020-12 format
 * without losing any historical timeline or revision records, while enforcing enum & enforcement invariants.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { computeIntegrityHash, normalizeUrl } = require(path.join(__dirname, 'parse_issues_to_ledger.js'));

const VALID_DOMAINS = new Set(['consumer', 'traffic', 'noise']);
const VALID_VERIFY_STATUSES = new Set(['unchecked', 'persists', 'modified', 'delisted', 'contested']);
const VALID_ENFORCEMENT_STATUSES = new Set(['advisory_only', 'penalized', 'none']);

function migrateLegacyRecord(raw) {
  const r = JSON.parse(JSON.stringify(raw || {}));
  delete r.privateVault;

  if (!VALID_DOMAINS.has(r.domain)) r.domain = 'consumer';
  if (typeof r.letterNo === 'string') r.letterNo = r.letterNo.trim();
  if (!r.verifyStatus) {
    if (r.status === 'resolved') r.verifyStatus = 'modified';
    else if (r.status === 'ready') r.verifyStatus = 'persists';
    else r.verifyStatus = 'unchecked';
  } else if (!VALID_VERIFY_STATUSES.has(r.verifyStatus)) {
    r.verifyStatus = 'unchecked';
  }
  delete r.status;

  if (!r.officialEnforcement || typeof r.officialEnforcement !== 'object') {
    r.officialEnforcement = {
      status: 'advisory_only',
      decisionNo: '',
      decisionDate: '',
      decisionUrl: '',
      summary: ''
    };
  } else {
    if (!VALID_ENFORCEMENT_STATUSES.has(r.officialEnforcement.status)) {
      r.officialEnforcement.status = 'advisory_only';
    }
    if (r.officialEnforcement.status === 'penalized') {
      const decNo = String(r.officialEnforcement.decisionNo || '').trim();
      const decUrl = normalizeUrl(r.officialEnforcement.decisionUrl);
      if (!decNo || !decUrl || !decUrl.startsWith('https://')) {
        r.officialEnforcement.status = 'advisory_only';
      }
    }
  }

  r.revisions = Array.isArray(r.revisions) ? r.revisions.filter((x) => x && typeof x === 'object') : [];
  r.timeline = Array.isArray(r.timeline)
    ? r.timeline.filter((x) => x && typeof x === 'object').sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
    : [];
  if (!Array.isArray(r.screenshots)) r.screenshots = [];
  if (!Array.isArray(r.crossPlatformLinks)) r.crossPlatformLinks = [];

  r.integrityHash = computeIntegrityHash(r);
  return r;
}

function migrateLedgerArray(records) {
  return (Array.isArray(records) ? records : []).filter((x) => x && typeof x === 'object').map(migrateLegacyRecord);
}

if (require.main === module) {
  const target = process.argv[2] || path.join(process.cwd(), 'public_ledger.json');
  const records = JSON.parse(fs.readFileSync(target, 'utf8'));
  const migrated = migrateLedgerArray(records);
  fs.writeFileSync(target, JSON.stringify(migrated, null, 2) + '\n', 'utf8');
  console.log(`LEDGER_MIGRATED count=${migrated.length}`);
}

module.exports = { migrateLegacyRecord, migrateLedgerArray };
