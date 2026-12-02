#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const SCHEMA_V2 = Object.freeze({
  schemaVersion: 2,
  period: 'calendar-month',
  minimumReports: 5,
  minimumDistinctDates: 3,
  publicationDelayDays: 30,
  archivePolicy: 'append-only-with-reviewed-corrections',
  allowedRootKeys: Object.freeze([
    'schemaVersion', 'generatedAt', 'period', 'minimumReports', 'minimumDistinctDates',
    'publicationDelayDays', 'archivePolicy', 'suppressedPeriods', 'records'
  ]),
  allowedRecordKeys: Object.freeze(['village_id', 'month', 'reports']),
  allowedSuppressionKeys: Object.freeze(['village_id', 'month']),
  prohibitedFramingTerms: Object.freeze([
    '違規認定',
    '確認違規',
    '警方績效',
    '執法績效',
    '取締率',
    '開單率',
    '拖吊率',
    '違規熱點',
    '最糟路段',
    '最糟里',
    '里別排名',
    '檢舉成功'
  ])
});

const VILLAGE_RE = /^TC-\d{4}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])-01$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const NEGATION_PREFIX_RE = /(?:不代表|不是|並非|亦非|非屬|不作為|不做|不得將|不以|非|或)(?:[^，。；\n]{0,10})$/;

function parseIsoDateUTC(dateStr) {
  if (typeof dateStr !== 'string' || !DATE_RE.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt;
}

function taipeiTodayIso() {
  const now = new Date();
  const tpe = new Date(now.getTime() + 8 * 3600 * 1000);
  return tpe.toISOString().slice(0, 10);
}

/**
 * Matches tc_monthly_public SQL predicate:
 *   month < date_trunc('month', (asOfDate - 30 days))::date
 */
function isMonthEligibleForRelease(monthStr, asOfDateStr = taipeiTodayIso(), delayDays = SCHEMA_V2.publicationDelayDays) {
  if (!MONTH_RE.test(monthStr || '')) return false;
  const asOf = parseIsoDateUTC(asOfDateStr);
  const monthDate = parseIsoDateUTC(monthStr);
  if (!asOf || !monthDate) return false;
  const cutoff = new Date(asOf.getTime());
  cutoff.setUTCDate(cutoff.getUTCDate() - delayDays);
  const cutoffMonthStart = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth(), 1));
  return monthDate.getTime() < cutoffMonthStart.getTime();
}

function validateRecordStrict(row, options = {}) {
  const errors = [];
  const label = options.label || 'record';
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    return [`${label} must be an object`];
  }
  for (const key of Object.keys(row)) {
    if (!SCHEMA_V2.allowedRecordKeys.includes(key)) {
      errors.push(`${label} contains non-whitelisted/breakdown field "${key}"`);
    }
  }
  if (!VILLAGE_RE.test(row.village_id || '')) {
    errors.push(`${label}.village_id is invalid: ${row.village_id}`);
  }
  if (!MONTH_RE.test(row.month || '')) {
    errors.push(`${label}.month must be YYYY-MM-01: ${row.month}`);
  } else if (options.asOfDate && !isMonthEligibleForRelease(row.month, options.asOfDate)) {
    errors.push(`${label}.month (${row.month}) has not cleared the ${SCHEMA_V2.publicationDelayDays}-day post-month-end delay as of ${options.asOfDate}`);
  }
  if (!Number.isSafeInteger(row.reports) || row.reports < SCHEMA_V2.minimumReports) {
    errors.push(`${label}.reports (${row.reports}) is below minimumReports (${SCHEMA_V2.minimumReports})`);
  }
  return errors;
}

function validateSuppressionStrict(row, label = 'suppressedPeriod') {
  const errors = [];
  if (!row || typeof row !== 'object' || Array.isArray(row)) {
    return [`${label} must be an object`];
  }
  for (const key of Object.keys(row)) {
    if (!SCHEMA_V2.allowedSuppressionKeys.includes(key)) {
      errors.push(`${label} contains non-whitelisted field "${key}"`);
    }
  }
  if (!VILLAGE_RE.test(row.village_id || '')) {
    errors.push(`${label}.village_id is invalid: ${row.village_id}`);
  }
  if (!MONTH_RE.test(row.month || '')) {
    errors.push(`${label}.month must be YYYY-MM-01: ${row.month}`);
  }
  return errors;
}

function checkNeutralWording(text, label = 'text') {
  const errors = [];
  if (typeof text !== 'string') return errors;
  for (const term of SCHEMA_V2.prohibitedFramingTerms) {
    let idx = text.indexOf(term);
    while (idx !== -1) {
      const before = text.slice(Math.max(0, idx - 18), idx);
      if (!NEGATION_PREFIX_RE.test(before)) {
        errors.push(`${label} contains prohibited affirmative framing "${term}"`);
        break;
      }
      idx = text.indexOf(term, idx + term.length);
    }
  }
  return errors;
}

/**
 * Complementary suppression guard (for any future Phase 2 single-dimension breakdown review).
 */
function validateBreakdownComplementarySuppression(total, breakdownObj, minCell = 5) {
  const errors = [];
  if (!Number.isSafeInteger(total) || total < SCHEMA_V2.minimumReports) {
    return [`total (${total}) is below minimumReports (${SCHEMA_V2.minimumReports})`];
  }
  if (!breakdownObj || typeof breakdownObj !== 'object' || Array.isArray(breakdownObj)) {
    return ['breakdown must be an object'];
  }
  let visibleSum = 0;
  let suppressedCount = 0;
  for (const [k, v] of Object.entries(breakdownObj)) {
    if (v === null || v === 'suppressed' || v === `<${minCell}`) {
      suppressedCount += 1;
      continue;
    }
    if (!Number.isSafeInteger(v) || v < 0) {
      errors.push(`cell "${k}" has invalid count: ${v}`);
      continue;
    }
    if (v > 0 && v < minCell) {
      errors.push(`small-cell disclosure: "${k}"=${v} < ${minCell}`);
    }
    visibleSum += v;
  }
  const residual = total - visibleSum;
  if (visibleSum > total) errors.push(`visible sum (${visibleSum}) exceeds total (${total})`);
  if (suppressedCount === 1) {
    errors.push(`complementary disclosure: single suppressed cell recoverable as ${total} - ${visibleSum} = ${residual}`);
  }
  if (suppressedCount >= 2 && residual > 0 && residual < minCell) {
    errors.push(`complementary disclosure: suppressed residual (${residual}) < ${minCell}`);
  }
  if (suppressedCount === 0 && residual !== 0) {
    errors.push(`breakdown sum (${visibleSum}) does not match total (${total})`);
  }
  return errors;
}

function validatePublicJsonV2(candidate, options = {}) {
  const errors = [];
  const asOfDate = options.asOfDate || null;
  const previous = options.previousPublicJson || null;
  const allowReviewedCorrection = Boolean(options.allowReviewedCorrection);

  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return { ok: false, errors: ['public.json must be a JSON object'] };
  }
  for (const key of Object.keys(candidate)) {
    if (!SCHEMA_V2.allowedRootKeys.includes(key)) {
      errors.push(`public.json contains non-whitelisted top-level field "${key}"`);
    }
  }
  if (candidate.schemaVersion !== SCHEMA_V2.schemaVersion) {
    errors.push(`schemaVersion must be ${SCHEMA_V2.schemaVersion}, got ${candidate.schemaVersion}`);
  }
  if (candidate.period !== SCHEMA_V2.period) {
    errors.push(`period must be "${SCHEMA_V2.period}", got "${candidate.period}"`);
  }
  if (candidate.minimumReports !== SCHEMA_V2.minimumReports) {
    errors.push(`minimumReports must be ${SCHEMA_V2.minimumReports}, got ${candidate.minimumReports}`);
  }
  if (candidate.minimumDistinctDates !== SCHEMA_V2.minimumDistinctDates) {
    errors.push(`minimumDistinctDates must be ${SCHEMA_V2.minimumDistinctDates}, got ${candidate.minimumDistinctDates}`);
  }
  if (candidate.publicationDelayDays !== SCHEMA_V2.publicationDelayDays) {
    errors.push(`publicationDelayDays must be ${SCHEMA_V2.publicationDelayDays}, got ${candidate.publicationDelayDays}`);
  }
  if (candidate.archivePolicy !== SCHEMA_V2.archivePolicy) {
    errors.push(`archivePolicy must be "${SCHEMA_V2.archivePolicy}", got "${candidate.archivePolicy}"`);
  }
  if (candidate.generatedAt !== null &&
      (typeof candidate.generatedAt !== 'string' || Number.isNaN(Date.parse(candidate.generatedAt)))) {
    errors.push('generatedAt must be null or a valid date-time string');
  }
  if (!Array.isArray(candidate.records)) {
    errors.push('records must be an array');
  }
  if (!Array.isArray(candidate.suppressedPeriods)) {
    errors.push('suppressedPeriods must be an array');
  }
  if (!Array.isArray(candidate.records) || !Array.isArray(candidate.suppressedPeriods)) {
    return { ok: false, errors };
  }

  const suppressedSet = new Set();
  candidate.suppressedPeriods.forEach((row, idx) => {
    errors.push(...validateSuppressionStrict(row, `suppressedPeriods[${idx}]`));
    const key = `${row && row.village_id}:${row && row.month}`;
    if (suppressedSet.has(key)) errors.push(`duplicate suppressedPeriods key: ${key}`);
    suppressedSet.add(key);
  });

  const recordMap = new Map();
  candidate.records.forEach((row, idx) => {
    errors.push(...validateRecordStrict(row, { label: `records[${idx}]`, asOfDate }));
    const key = `${row && row.village_id}:${row && row.month}`;
    if (recordMap.has(key)) errors.push(`duplicate records key: ${key}`);
    if (suppressedSet.has(key)) errors.push(`suppressed period "${key}" must not appear in records`);
    recordMap.set(key, row);
  });

  // Consecutive version comparison (prevents unauthorized mutation or silent disappearance)
  if (previous && typeof previous === 'object' && Array.isArray(previous.records)) {
    for (const prevRow of previous.records) {
      const key = `${prevRow.village_id}:${prevRow.month}`;
      if (!recordMap.has(key)) {
        if (!suppressedSet.has(key)) {
          errors.push(`consecutive-version violation: archived "${key}" disappeared without being recorded in suppressedPeriods`);
        }
      } else if (!allowReviewedCorrection && recordMap.get(key).reports !== prevRow.reports) {
        const delta = recordMap.get(key).reports - prevRow.reports;
        errors.push(`consecutive-version differencing risk: archived "${key}" mutated from ${prevRow.reports} to ${recordMap.get(key).reports} (delta=${delta})`);
      }
    }
    if (Array.isArray(previous.suppressedPeriods)) {
      for (const prevSup of previous.suppressedPeriods) {
        const key = `${prevSup.village_id}:${prevSup.month}`;
        if (!suppressedSet.has(key)) {
          errors.push(`consecutive-version violation: suppressed period "${key}" was dropped from suppressedPeriods`);
        }
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const k = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[k] = true;
      } else {
        args[k] = next;
        i += 1;
      }
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv);
  const publicPath = args.public || path.join('tucheng', 'data', 'public.json');
  const prevPath = args.prev || null;
  const frontendDir = args['frontend-dir'] || null;
  const asOfDate = args['as-of'] || taipeiTodayIso();

  const allErrors = [];
  if (!fs.existsSync(publicPath)) {
    allErrors.push(`public.json not found: ${publicPath}`);
  } else {
    const candidate = JSON.parse(fs.readFileSync(publicPath, 'utf8').replace(/^\uFEFF/, ''));
    const previousPublicJson = prevPath && fs.existsSync(prevPath)
      ? JSON.parse(fs.readFileSync(prevPath, 'utf8').replace(/^\uFEFF/, ''))
      : null;
    const res = validatePublicJsonV2(candidate, { asOfDate, previousPublicJson });
    allErrors.push(...res.errors);
  }

  if (frontendDir) {
    for (const fname of ['index.html', 'tucheng.js']) {
      const fp = path.join(frontendDir, fname);
      if (fs.existsSync(fp)) {
        const content = fs.readFileSync(fp, 'utf8');
        allErrors.push(...checkNeutralWording(content, `frontend(${fp})`));
      }
    }
  }

  if (allErrors.length > 0) {
    process.stderr.write('[TUCHENG PRIVACY PREFLIGHT FAILED]\n');
    for (const err of allErrors) process.stderr.write(`  - ${err}\n`);
    process.exit(1);
  }
  process.stdout.write(`[TUCHENG PRIVACY PREFLIGHT OK] ${publicPath}\n`);
}

if (require.main === module) {
  main();
}

module.exports = {
  SCHEMA_V2,
  isMonthEligibleForRelease,
  validateRecordStrict,
  validateSuppressionStrict,
  checkNeutralWording,
  validateBreakdownComplementarySuppression,
  validatePublicJsonV2
};
