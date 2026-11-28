#!/usr/bin/env node
/**
 * Yellow Card Ledger — Deterministic Ledger Normalizer (scripts/normalize_ledger.js, v21.0)
 * Sorts public_ledger.json by ID, strips any accidental privateVault key,
 * enforces officialEnforcement double-evidence threshold (downgrades unbacked penalized -> advisory_only),
 * deterministically sorts timeline entries by date, enforces canonical FNV-1a integrityHash,
 * and writes clean 2-space UTF-8 JSON.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { computeIntegrityHash, normalizeUrl } = require(path.join(__dirname, 'parse_issues_to_ledger.js'));

function normalizeLedgerRecords(records) {
  const list = Array.isArray(records) ? records : [];
  const cleaned = list
    .filter((r) => r && typeof r === 'object' && r.id)
    .map((r) => {
      const copy = JSON.parse(JSON.stringify(r));
      delete copy.privateVault;
      if (typeof copy.letterNo === 'string') copy.letterNo = copy.letterNo.trim();
      if (!Array.isArray(copy.revisions)) copy.revisions = [];
      if (!Array.isArray(copy.crossPlatformLinks)) copy.crossPlatformLinks = [];
      if (Array.isArray(copy.timeline)) {
        copy.timeline = copy.timeline
          .filter((t) => t && typeof t === 'object')
          .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
      } else {
        copy.timeline = [];
      }
      if (copy.officialEnforcement && copy.officialEnforcement.status === 'penalized') {
        const decUrl = normalizeUrl(copy.officialEnforcement.decisionUrl);
        if (!copy.officialEnforcement.decisionNo || !decUrl || !decUrl.startsWith('https://')) {
          copy.officialEnforcement.status = 'advisory_only';
        }
      }
      copy.integrityHash = computeIntegrityHash(copy);
      return copy;
    })
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return cleaned;
}

if (require.main === module) {
  const target = process.argv[2] || path.join(process.cwd(), 'public_ledger.json');
  const records = JSON.parse(fs.readFileSync(target, 'utf8'));
  const normalized = normalizeLedgerRecords(records);
  fs.writeFileSync(target, JSON.stringify(normalized, null, 2) + '\n', 'utf8');
  console.log(`LEDGER_NORMALIZED count=${normalized.length}`);
}

module.exports = { normalizeLedgerRecords };
