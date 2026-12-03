#!/usr/bin/env node
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  SCHEMA_V2,
  isMonthEligibleForRelease,
  validateBreakdownComplementarySuppression,
  validatePublicJsonV2,
  checkNeutralWording
} = require('../scripts/preflight_parking_privacy');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`FAIL: ${name}\n  ${err.message}`);
    failed += 1;
  }
}

function makeEmptyV2() {
  return {
    schemaVersion: 2,
    generatedAt: null,
    period: 'calendar-month',
    minimumReports: 5,
    minimumDistinctDates: 3,
    publicationDelayDays: 30,
    archivePolicy: 'append-only-with-reviewed-corrections',
    suppressedPeriods: [],
    records: []
  };
}

test('1. Baseline parking/data/public.json and frontend files pass schemaVersion 2 preflight', () => {
  const pubPath = path.join(__dirname, '..', 'parking', 'data', 'public.json');
  const pub = JSON.parse(fs.readFileSync(pubPath, 'utf8'));
  const res = validatePublicJsonV2(pub, { asOfDate: '2026-12-02' });
  assert.strictEqual(res.ok, true, res.errors.join('; '));

  const html = fs.readFileSync(path.join(__dirname, '..', 'parking', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'parking', 'parking.js'), 'utf8');
  assert.deepStrictEqual(checkNeutralWording(html, 'index.html'), []);
  assert.deepStrictEqual(checkNeutralWording(js, 'parking.js'), []);
});

test('2. Small-cell / breakdown leakage (reports < 5 or extra breakdown keys) fails preflight', () => {
  const leaked = makeEmptyV2();
  leaked.records.push({
    village_id: '63000030040',
    month: '2026-12-01',
    reports: 4,
    red_line: 3,
    home_object: 1,
    followups: 1
  });
  const res = validatePublicJsonV2(leaked, { asOfDate: '2027-01-31' });
  assert.strictEqual(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('non-whitelisted/breakdown field "red_line"')));
  assert.ok(res.errors.some((e) => e.includes('below minimumReports (5)')));
});

test('3. 30-day post-month-end publication delay is enforced (matches pk_monthly_public SQL)', () => {
  assert.strictEqual(isMonthEligibleForRelease('2026-12-01', '2027-01-30'), false);
  assert.strictEqual(isMonthEligibleForRelease('2026-12-01', '2027-01-31'), true);
  assert.strictEqual(isMonthEligibleForRelease('2027-01-01', '2027-03-02'), false);
  assert.strictEqual(isMonthEligibleForRelease('2027-01-01', '2027-03-03'), true);

  const early = makeEmptyV2();
  early.records.push({ village_id: '63000030040', month: '2026-12-01', reports: 7 });
  assert.strictEqual(validatePublicJsonV2(early, { asOfDate: '2027-01-25' }).ok, false);
  assert.strictEqual(validatePublicJsonV2(early, { asOfDate: '2027-01-31' }).ok, true);
});

test('4. Complementary suppression validator catches single-cell recovery and small residuals', () => {
  const errSingle = validateBreakdownComplementarySuppression(12, {
    red_line: 10,
    home_object: null,
    space_hogging: 0,
    other_obstruction: 0
  }, 5);
  assert.ok(errSingle.some((e) => e.includes('complementary disclosure: single suppressed cell')));

  const errResidual = validateBreakdownComplementarySuppression(14, {
    red_line: 8,
    home_object: 5,
    space_hogging: null,
    other_obstruction: null
  }, 5);
  assert.ok(errResidual.some((e) => e.includes('suppressed residual (1) < 5')));

  const okValid = validateBreakdownComplementarySuppression(20, {
    red_line: 10,
    home_object: null,
    space_hogging: null,
    other_obstruction: 0
  }, 5);
  assert.deepStrictEqual(okValid, []);
});

test('5. Consecutive version comparison blocks unauthorized mutation and silent disappearance, allows suppressedPeriods', () => {
  const v1 = makeEmptyV2();
  v1.records.push({ village_id: '63000030040', month: '2026-12-01', reports: 8 });

  // Unauthorized count mutation (differencing risk)
  const mutated = makeEmptyV2();
  mutated.records.push({ village_id: '63000030040', month: '2026-12-01', reports: 9 });
  const resMut = validatePublicJsonV2(mutated, { asOfDate: '2027-02-15', previousPublicJson: v1 });
  assert.strictEqual(resMut.ok, false);
  assert.ok(resMut.errors.some((e) => e.includes('consecutive-version differencing risk')));

  // Silent disappearance without suppressedPeriods
  const vanished = makeEmptyV2();
  const resVanish = validatePublicJsonV2(vanished, { asOfDate: '2027-02-15', previousPublicJson: v1 });
  assert.strictEqual(resVanish.ok, false);
  assert.ok(resVanish.errors.some((e) => e.includes('disappeared without being recorded in suppressedPeriods')));

  // Reviewed retraction recorded in suppressedPeriods -> valid
  const retracted = makeEmptyV2();
  retracted.suppressedPeriods.push({ village_id: '63000030040', month: '2026-12-01' });
  const resRetract = validatePublicJsonV2(retracted, { asOfDate: '2027-02-15', previousPublicJson: v1 });
  assert.strictEqual(resRetract.ok, true, resRetract.errors.join('; '));

  // Append-only new eligible month -> valid
  const appended = makeEmptyV2();
  appended.records.push(
    { village_id: '63000030040', month: '2026-12-01', reports: 8 },
    { village_id: '63000030040', month: '2027-01-01', reports: 6 }
  );
  const resAppend = validatePublicJsonV2(appended, { asOfDate: '2027-03-03', previousPublicJson: v1 });
  assert.strictEqual(resAppend.ok, true, resAppend.errors.join('; '));
});

test('6. Neutral wording lint rejects affirmative violation/police-performance framing', () => {
  const errs = checkNeutralWording('本頁提供某里違規認定與警方績效評估。', 'sample');
  assert.ok(errs.some((e) => e.includes('違規認定')));
  assert.ok(errs.some((e) => e.includes('警方績效')));
  assert.deepStrictEqual(checkNeutralWording('這是居民回報摘要，不是違規認定或里別排名。', 'negated'), []);
});

test('7. CLI end-to-end: export_parking.js and preflight_parking_privacy.js fail closed on violations and succeed on valid v2 data', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-v2-test-'));
  const prevPath = path.join(tmpDir, 'prev.json');
  const outPath = path.join(tmpDir, 'out.json');
  const badRowsPath = path.join(tmpDir, 'bad_rows.json');
  const goodRowsPath = path.join(tmpDir, 'good_rows.json');

  const prev = makeEmptyV2();
  prev.records.push({ village_id: '63000030040', month: '2026-12-01', reports: 7 });
  prev.suppressedPeriods.push({ village_id: '63000030040', month: '2026-11-01' });
  fs.writeFileSync(prevPath, JSON.stringify(prev, null, 2));

  // Breakdown / extra field in view row -> export MUST fail and NOT write outPath
  fs.writeFileSync(badRowsPath, JSON.stringify([
    { village_id: '63000030040', month: '2027-01-01', reports: 6, red_line: 4, home_object: 2 }
  ]));
  const failRun = spawnSync(process.execPath, [
    path.join(__dirname, '..', 'scripts', 'export_parking.js'),
    '--from-file', badRowsPath,
    '--prev', prevPath,
    '--out', outPath,
    '--as-of', '2027-03-03'
  ], { encoding: 'utf8' });
  assert.notStrictEqual(failRun.status, 0, 'Exporter must fail on extra breakdown columns');
  assert.strictEqual(fs.existsSync(outPath), false, 'Failed export must not write output file');

  // Valid view rows (including already-archived 2026-12 with changed count 9 -> must keep 7, and suppressed 2026-11 -> must skip)
  fs.writeFileSync(goodRowsPath, JSON.stringify([
    { village_id: '63000030040', month: '2026-11-01', reports: 10 },
    { village_id: '63000030040', month: '2026-12-01', reports: 9 },
    { village_id: '63000030040', month: '2027-01-01', reports: 6 }
  ]));
  const okRun = spawnSync(process.execPath, [
    path.join(__dirname, '..', 'scripts', 'export_parking.js'),
    '--from-file', goodRowsPath,
    '--prev', prevPath,
    '--out', outPath,
    '--as-of', '2027-03-03'
  ], { encoding: 'utf8' });
  assert.strictEqual(okRun.status, 0, `Expected success, got: ${okRun.stderr}`);

  const written = JSON.parse(fs.readFileSync(outPath, 'utf8'));
  assert.strictEqual(written.records.length, 2);
  assert.strictEqual(written.records[0].month, '2026-12-01');
  assert.strictEqual(written.records[0].reports, 7, 'Archived month must remain immutable at 7');
  assert.strictEqual(written.records[1].month, '2027-01-01');
  assert.strictEqual(written.records[1].reports, 6);

  const preflightOk = spawnSync(process.execPath, [
    path.join(__dirname, '..', 'scripts', 'preflight_parking_privacy.js'),
    '--public', outPath,
    '--prev', prevPath,
    '--frontend-dir', path.join(__dirname, '..', 'parking'),
    '--as-of', '2027-03-03'
  ], { encoding: 'utf8' });
  assert.strictEqual(preflightOk.status, 0, `Preflight failed: ${preflightOk.stderr}`);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});


test('8. SQL static contract check: pgcrypto extensions search_path, reviewer views, advisory locks, all villages inactive until activation, and preserved schemaVersion 2 view', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'parking_setup.sql'), 'utf8');
  assert.ok(!/\bmd5\s*\(/i.test(sql), 'Unsalted md5() must not remain in parking_setup.sql');
  assert.ok(sql.includes('create extension if not exists pgcrypto with schema extensions;'));
  assert.ok(sql.includes('set search_path = public, extensions'));
  assert.ok(sql.includes('create or replace view public.pk_reports_review_queue'));
  assert.ok(sql.includes('create or replace view public.pk_followups_review'));
  assert.ok(sql.includes('with (security_invoker = true)'));
  assert.ok(sql.includes("pg_advisory_xact_lock(hashtext('pk-followup:' || v_fp))"));
  assert.ok(sql.includes("pg_advisory_xact_lock(hashtext('pk-report:' || new.client_fp))"));
  assert.ok(!/'\d{11}', '[^']+', '[^']+', '[^']+', \d+, true\)/.test(sql), 'parking_setup.sql must create every village inactive; activation is a separate step');
  const activate = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'parking_activate_pilot.sql'), 'utf8');
  assert.ok(activate.includes("where county = '臺北市' and town in ('大安區', '文山區')"));
  assert.ok(sql.includes('create or replace function public.pk_purge_pilot_rows(p_pilot_end date)'));
  assert.ok(sql.includes('v_today < p_pilot_end + 90'), 'Purge must wait 90 days after the pilot ends');
  assert.ok(sql.includes('revoke all on function public.pk_purge_pilot_rows(date) from public, anon, authenticated, service_role;'));
  assert.ok(sql.includes('having count(*) >= 5 and count(distinct r.seen_date) >= 3'));
  assert.ok(sql.includes('::date - 30'));
  assert.strictEqual((sql.match(/\('6300003\d{4}', '臺北市', '大安區'/g) || []).length, 53, 'All 53 Daan villages must be seeded');
  assert.strictEqual((sql.match(/\('6300008\d{4}', '臺北市', '文山區'/g) || []).length, 43, 'All 43 Wenshan villages must be seeded');
});

test('9. Export sends new sb_secret_ keys only in the apikey header (same as export_from_supabase.js)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'export_parking.js'), 'utf8');
  assert.ok(src.includes("/^eyJ/.test(serviceKey)"));
  assert.ok(src.includes('{ apikey: serviceKey }'));
  assert.ok(/replace\(\/sb_secret_/.test(src), 'Error details must redact keys');
});

console.log(`\nResult: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
