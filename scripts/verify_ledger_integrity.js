#!/usr/bin/env node
/**
 * Yellow Card Ledger — Standalone CLI Integrity, Schema & Zero-PII Auditor (v22.0)
 * Usage: node scripts/verify_ledger_integrity.js [path/to/public_ledger.json]
 *
 * Verifies:
 * 1. Valid JSON array structure, required schema fields, domain enum, ISO date, & non-empty timeline
 * 2. Zero privateVault leakage into public records
 * 3. Zero duplicate case IDs or NFKC-normalized official letter numbers
 * 4. Zero unredacted PII / Taiwan license plates across all public records
 * 5. Valid http/https URLs across productUrl, waybackUrl, crossPlatformLinks, and timeline archiveUrl
 * 6. Official enforcement integrity (penalized requires decisionNo + https:// URL)
 * 7. Computes and prints canonical SHA-256 ledger fingerprint for third-party verification
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { detectPii, computeIntegrityHash, normalizeUrl } = require(path.join(__dirname, 'parse_issues_to_ledger.js'));

const VALID_DOMAINS = new Set(['consumer', 'traffic', 'noise']);
const VALID_VERIFY_STATUSES = new Set(['unchecked', 'persists', 'modified', 'delisted', 'contested']);
const VALID_ENFORCEMENT_STATUSES = new Set(['advisory_only', 'penalized', 'none']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function auditLedgerArray(records) {
  const errors = [];
  if (!Array.isArray(records) || records.length === 0) {
    return { ok: false, errors: ['public_ledger.json 必須為非空陣列'], count: 0, sha256: '' };
  }

  const seenIds = new Set();
  const seenLetters = new Set();

  records.forEach((rec, idx) => {
    const label = rec && rec.id ? rec.id : `index#${idx}`;
    if (!rec || typeof rec !== 'object') {
      errors.push(`${label}: 紀錄格式錯誤`);
      return;
    }
    if (Object.prototype.hasOwnProperty.call(rec, 'privateVault')) {
      errors.push(`${label}: 公開檔案禁止包含 privateVault 私密欄位`);
    }
    for (const reqKey of ['id', 'domain', 'title', 'letterNo', 'letterDate', 'productUrl', 'summary']) {
      if (!rec[reqKey] || !String(rec[reqKey]).trim()) {
        errors.push(`${label}: 缺少必要欄位 ${reqKey}`);
      }
    }
    if (rec.domain && !VALID_DOMAINS.has(rec.domain)) {
      errors.push(`${label}: 無效領域 domain (${rec.domain})`);
    }
    if (rec.verifyStatus !== undefined && !VALID_VERIFY_STATUSES.has(rec.verifyStatus)) {
      errors.push(`${label}: 無效實測狀態 verifyStatus (${rec.verifyStatus})`);
    }
    if (rec.officialEnforcement && rec.officialEnforcement.status !== undefined && !VALID_ENFORCEMENT_STATUSES.has(rec.officialEnforcement.status)) {
      errors.push(`${label}: 無效官方處分狀態 officialEnforcement.status (${rec.officialEnforcement.status})`);
    }
    if (rec.letterDate && !ISO_DATE_RE.test(String(rec.letterDate))) {
      errors.push(`${label}: letterDate 須為 ISO YYYY-MM-DD 格式 (${rec.letterDate})`);
    }
    if (rec.timeline !== undefined && (!Array.isArray(rec.timeline) || rec.timeline.length === 0)) {
      errors.push(`${label}: timeline 必須為非空陣列`);
    }
    if (Array.isArray(rec.revisions)) {
      rec.revisions.forEach((rv, ri) => {
        if (!rv || typeof rv !== 'object' || !rv.at || !rv.action) {
          errors.push(`${label}: revisions[${ri}] 缺少必要欄位 at 或 action`);
        }
      });
    } else if (rec.revisions !== undefined) {
      errors.push(`${label}: revisions 必須為陣列`);
    }
    if (seenIds.has(rec.id)) errors.push(`${label}: 重複案件編號`);
    seenIds.add(rec.id);

    const normLetter = String(rec.letterNo || '').normalize('NFKC').replace(/\s+/g, '').trim();
    if (normLetter && seenLetters.has(normLetter)) {
      errors.push(`${label}: 重複公文字號 (${normLetter})`);
    }
    if (normLetter) seenLetters.add(normLetter);

    if (normalizeUrl(rec.productUrl) === null) {
      errors.push(`${label}: productUrl 使用不安全或無效協定`);
    }
    if (rec.waybackUrl && normalizeUrl(rec.waybackUrl) === null) {
      errors.push(`${label}: waybackUrl 使用不安全或無效協定`);
    }
    if (Array.isArray(rec.crossPlatformLinks)) {
      rec.crossPlatformLinks.forEach((lnk, li) => {
        if (lnk && lnk.url && normalizeUrl(lnk.url) === null) {
          errors.push(`${label}: crossPlatformLinks[${li}].url 使用不安全或無效協定`);
        }
      });
    }
    if (Array.isArray(rec.timeline)) {
      rec.timeline.forEach((ev, ei) => {
        if (!ev || typeof ev !== 'object') {
          errors.push(`${label}: timeline[${ei}] 格式錯誤`);
          return;
        }
        if (!ev.date || !ISO_DATE_RE.test(String(ev.date))) {
          errors.push(`${label}: timeline[${ei}].date 須為 ISO YYYY-MM-DD 格式`);
        }
        if (!ev.note || !String(ev.note).trim()) {
          errors.push(`${label}: timeline[${ei}].note 不可為空`);
        }
        if (ev.archiveUrl && normalizeUrl(ev.archiveUrl) === null) {
          errors.push(`${label}: timeline[${ei}].archiveUrl 使用不安全或無效協定`);
        }
      });
    }

    if (rec.officialEnforcement && rec.officialEnforcement.status === 'penalized') {
      if (!rec.officialEnforcement.decisionNo) errors.push(`${label}: penalized 缺少處分書字號`);
      const decUrl = normalizeUrl(rec.officialEnforcement.decisionUrl);
      if (!decUrl || !decUrl.startsWith('https://')) {
        errors.push(`${label}: penalized 缺少公開 https:// 官方處分網址`);
      }
    }

    if (rec.integrityHash) {
      const expected = computeIntegrityHash(rec);
      if (rec.integrityHash !== expected) {
        errors.push(`${label}: integrityHash 不符（expected=${expected}, actual=${rec.integrityHash}）`);
      }
    }

    const pii = detectPii(JSON.stringify(rec));
    if (pii.length > 0) {
      errors.push(`${label}: 偵測到疑似未遮罩個資（${pii.map((x) => x.type).join('、')}）`);
    }
  });

  const sha256 = crypto.createHash('sha256').update(JSON.stringify(records), 'utf8').digest('hex');
  return { ok: errors.length === 0, errors, count: records.length, sha256 };
}

if (require.main === module) {
  const target = process.argv[2] || path.join(process.cwd(), 'public_ledger.json');
  if (!fs.existsSync(target)) {
    console.error(`FAIL: File not found: ${target}`);
    process.exit(1);
  }
  const records = JSON.parse(fs.readFileSync(target, 'utf8'));
  const res = auditLedgerArray(records);
  if (!res.ok) {
    console.error(`AUDIT_FAILED count=${res.count} errors=${res.errors.length}`);
    for (const e of res.errors) console.error(' - ' + e);
    process.exit(1);
  }
  console.log(`AUDIT_OK count=${res.count} sha256=${res.sha256}`);
}

module.exports = { auditLedgerArray };
