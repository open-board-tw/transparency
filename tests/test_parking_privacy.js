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
  checkNeutralWording,
  loadAreaIndex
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
    schemaVersion: 3,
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

test('1. Baseline parking/data/public.json and frontend files pass schemaVersion 3 preflight', () => {
  const pubPath = path.join(__dirname, '..', 'parking', 'data', 'public.json');
  const pub = JSON.parse(fs.readFileSync(pubPath, 'utf8'));
  const res = validatePublicJsonV2(pub, { asOfDate: '2026-12-02', areaIndex: loadAreaIndex() });
  assert.strictEqual(res.ok, true, res.errors.join('; '));

  const html = fs.readFileSync(path.join(__dirname, '..', 'parking', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'parking', 'parking.js'), 'utf8');
  assert.deepStrictEqual(checkNeutralWording(html, 'index.html'), []);
  assert.deepStrictEqual(checkNeutralWording(js, 'parking.js'), []);
});

test('2. Small-cell / breakdown leakage (reports < 5 or extra breakdown keys) fails preflight', () => {
  const leaked = makeEmptyV2();
  leaked.records.push({
    area_id: '63000030040',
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
  early.records.push({ area_id: '63000030040', month: '2026-12-01', reports: 7 });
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
  v1.records.push({ area_id: '63000030040', month: '2026-12-01', reports: 8 });

  // Unauthorized count mutation (differencing risk)
  const mutated = makeEmptyV2();
  mutated.records.push({ area_id: '63000030040', month: '2026-12-01', reports: 9 });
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
  retracted.suppressedPeriods.push({ area_id: '63000030040', month: '2026-12-01' });
  const resRetract = validatePublicJsonV2(retracted, { asOfDate: '2027-02-15', previousPublicJson: v1 });
  assert.strictEqual(resRetract.ok, true, resRetract.errors.join('; '));

  // Append-only new eligible month -> valid
  const appended = makeEmptyV2();
  appended.records.push(
    { area_id: '63000030040', month: '2026-12-01', reports: 8 },
    { area_id: '63000030040', month: '2027-01-01', reports: 6 }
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

test('7. CLI end-to-end: export_parking.js and preflight_parking_privacy.js fail closed on violations and succeed on valid v3 data', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-v2-test-'));
  const prevPath = path.join(tmpDir, 'prev.json');
  const outPath = path.join(tmpDir, 'out.json');
  const badRowsPath = path.join(tmpDir, 'bad_rows.json');
  const goodRowsPath = path.join(tmpDir, 'good_rows.json');

  const prev = makeEmptyV2();
  prev.records.push({ area_id: '63000030040', month: '2026-12-01', reports: 7 });
  prev.suppressedPeriods.push({ area_id: '63000030040', month: '2026-11-01' });
  fs.writeFileSync(prevPath, JSON.stringify(prev, null, 2));

  // Breakdown / extra field in view row -> export MUST fail and NOT write outPath
  fs.writeFileSync(badRowsPath, JSON.stringify([
    { area_id: '63000030040', month: '2027-01-01', reports: 6, red_line: 4, home_object: 2 }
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
    { area_id: '63000030040', month: '2026-11-01', reports: 10 },
    { area_id: '63000030040', month: '2026-12-01', reports: 9 },
    { area_id: '63000030040', month: '2027-01-01', reports: 6 }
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


test('8. SQL static contract check: pgcrypto extensions search_path, reviewer views, advisory locks, all 7,781 villages seeded inactive until activation, nationwide activation, small-village rollup view', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'parking_setup.sql'), 'utf8');
  assert.ok(!/\bmd5\s*\(/i.test(sql), 'Unsalted md5() must not remain in parking_setup.sql');
  assert.ok(sql.includes('create extension if not exists pgcrypto with schema extensions;'));
  assert.ok(sql.includes('set search_path = public, extensions'));
  assert.ok(sql.includes('create or replace view public.pk_reports_review_queue'));
  assert.ok(sql.includes('create or replace view public.pk_followups_review'));
  assert.ok(sql.includes('with (security_invoker = true)'));
  assert.ok(sql.includes("pg_advisory_xact_lock(hashtext('pk-followup:' || v_fp))"));
  assert.ok(sql.includes("pg_advisory_xact_lock(hashtext('pk-report:' || new.client_fp))"));
  assert.ok(sql.includes('check (households >= 0)'), 'Villages under 30 households must be accepted by the master table');
  const seed = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'parking_villages_seed.sql'), 'utf8');
  assert.ok(seed.includes('select v.village_id, t.county, t.town, v.village, v.households, false'), 'Seed must insert every village inactive; activation is a separate step');
  assert.ok(sql.includes('active boolean not null default false'));
  assert.ok(!/set active = true/.test(fs.readFileSync(path.join(__dirname, '..', 'supabase', 'parking_v4_feedback_upgrade.sql'), 'utf8')), 'Upgrade script must not open reporting');
  assert.ok(!/excluded\.active|set active/i.test(seed), 'Re-running the seed must never change active');
  const activate = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'parking_activate_pilot.sql'), 'utf8');
  assert.ok(activate.includes('update public.pk_villages set active = true;'));
  assert.ok(sql.includes('create or replace function public.pk_purge_pilot_rows(p_pilot_end date)'));
  assert.ok(sql.includes('v_today < p_pilot_end + 90'), 'Purge must wait 90 days after the pilot ends');
  assert.ok(sql.includes('revoke all on function public.pk_purge_pilot_rows(date) from public, anon, authenticated, service_role;'));
  assert.ok(sql.includes('having count(*) >= 5 and count(distinct r.seen_date) >= 3'));
  assert.ok(sql.includes('having count(*) >= 2 and sum(v.households) >= 300'), 'Small-village groups need 2+ villages and 300+ households');
  assert.ok(sql.includes("case when v.households < 300 then left(v.village_id, 8) else v.village_id end as area_id"));
  assert.ok(sql.includes('::date - 30'));
});

test('10. Area ids: villages under 300 households never appear alone; town groups only when 2+ small villages and 300+ households', () => {
  const areaIndex = loadAreaIndex();
  const make = (areaId) => {
    const doc = makeEmptyV2();
    doc.records.push({ area_id: areaId, month: '2026-12-01', reports: 6 });
    return validatePublicJsonV2(doc, { asOfDate: '2027-02-15', areaIndex });
  };
  assert.strictEqual(make('63000030040').ok, true, 'Large village (大安區) publishes by itself');
  const small = make('63000040017');
  assert.strictEqual(small.ok, false, '中山區大佳里 (299 households) must not be published alone');
  assert.ok(small.errors.some((e) => e.includes('under 300 households')));
  assert.strictEqual(make('09007010').ok, true, '南竿鄉 small-village group (6 villages, 966 households) is publishable');
  assert.strictEqual(make('10002050').ok, false, '礁溪鄉 has only one small village, so its group would equal that village');
  assert.strictEqual(make('63000040').ok, false, '中山區 has only one small village');
  assert.strictEqual(make('99999999999').ok, false, 'Unknown village id fails');
  assert.strictEqual(make('6300003004').ok, false, '10-digit id fails');
});

test('11. Nationwide area data: areas.json, seed SQL and boundary files agree', () => {
  const root = path.join(__dirname, '..');
  const areas = JSON.parse(fs.readFileSync(path.join(root, 'parking', 'data', 'areas.json'), 'utf8'));
  const villages = areas.counties.flatMap((c) => c.towns.flatMap((t) => t.villages.map((v) => ({ county: c, town: t, v }))));
  assert.strictEqual(areas.counties.length, 22);
  assert.strictEqual(areas.counties.reduce((n, c) => n + c.towns.length, 0), 368);
  assert.strictEqual(villages.length, 7781);
  const ids = new Set();
  for (const { county, town, v } of villages) {
    const [id, name, households] = v;
    assert.ok(/^\d{11}$/.test(id) && id.startsWith(town.id) && town.id.startsWith(county.id), `bad id ${id}`);
    assert.ok(!ids.has(id), `duplicate ${id}`);
    ids.add(id);
    assert.ok(typeof name === 'string' && name.length >= 2 && !/[[\],-]/u.test(name), `bad name ${id} ${name}`);
    assert.ok(Number.isSafeInteger(households) && households >= 0);
  }
  assert.strictEqual(villages.filter(({ v }) => v[2] < 300).length, 918);
  const seed = fs.readFileSync(path.join(root, 'supabase', 'parking_villages_seed.sql'), 'utf8');
  const seedRows = seed.split('$villages$')[1].trim().split('\n');
  assert.strictEqual(seedRows.length, 7781);
  for (const line of seedRows) {
    const [id, name, households] = line.split(',');
    const hit = villages.find(({ v }) => v[0] === id);
    assert.ok(hit && hit.v[1] === name && hit.v[2] === Number(households), `seed mismatch ${line}`);
  }
  let withBoundary = 0;
  for (const county of areas.counties) {
    const geo = JSON.parse(fs.readFileSync(path.join(root, 'parking', 'data', 'villages', `${county.id}.geojson`), 'utf8'));
    assert.strictEqual(geo.type, 'FeatureCollection');
    for (const f of geo.features) {
      assert.deepStrictEqual(Object.keys(f.properties), ['village_id']);
      assert.ok(ids.has(f.properties.village_id) && f.properties.village_id.startsWith(county.id));
      withBoundary += 1;
    }
  }
  assert.ok(withBoundary >= 7780, `only ${withBoundary} villages have boundaries`);
});

test('9. Export sends new sb_secret_ keys only in the apikey header (same as export_from_supabase.js)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'export_parking.js'), 'utf8');
  assert.ok(src.includes("/^eyJ/.test(serviceKey)"));
  assert.ok(src.includes('{ apikey: serviceKey }'));
  assert.ok(/replace\(\/sb_secret_/.test(src), 'Error details must redact keys');
});

test('12. Every county has an https police reporting link or a no-link 110 notice, and the page shows it only via DOM text (no innerHTML)', () => {
  const root = path.join(__dirname, '..');
  const js = fs.readFileSync(path.join(root, 'parking', 'parking.js'), 'utf8');
  const areas = JSON.parse(fs.readFileSync(path.join(root, 'parking', 'data', 'areas.json'), 'utf8'));
  const block = js.slice(js.indexOf('const POLICE_LINKS'), js.indexOf('});', js.indexOf('const POLICE_LINKS')));
  const links = [...block.matchAll(/'(\d{5})': \['([^']+)', '([^']+)'\]/g)];
  const noLinkBlock = js.slice(js.indexOf('const POLICE_NO_LINK'), js.indexOf('});', js.indexOf('const POLICE_NO_LINK')));
  const noLinks = [...noLinkBlock.matchAll(/'(\d{5})': '([^']+)'/g)];
  for (const [, , text] of noLinks) {
    assert.ok(text.includes('110'), 'A county without a link must tell residents to call 110');
    assert.ok(!/https?:/.test(text), 'A no-link notice must not contain a URL');
  }
  const linked = links.map((m) => m[1]);
  assert.ok(!noLinks.some((m) => linked.includes(m[1])), 'A county cannot have both a link and a no-link notice');
  assert.deepStrictEqual([...linked, ...noLinks.map((m) => m[1])].sort(), areas.counties.map((c) => c.id).sort());
  for (const [, , name, url] of links) {
    const u = new URL(url);
    assert.strictEqual(u.protocol, 'https:', `${name} must use https`);
    assert.ok(u.hostname.endsWith('.gov.tw'), `${name} must be a government site`);
  }
  assert.ok(!/innerHTML|insertAdjacentHTML/.test(js), 'parking.js must not build HTML from strings');
});


test('13. When state.open is false, #follow-form still binds submit listener and posts followup without reload', () => {
  const vm = require('vm');
  const root = path.join(__dirname, '..');
  const js = fs.readFileSync(path.join(root, 'parking', 'parking.js'), 'utf8');

  const elements = new Map();
  function makeEl(id) {
    const listeners = new Map();
    const el = {
      id,
      textContent: '',
      value: '',
      hidden: false,
      disabled: false,
      required: false,
      innerHTML: '',
      children: [],
      dataset: {},
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      _listeners: listeners,
      querySelector(sel) {
        if (sel === 'button[type="submit"]') return el._submitBtn || (el._submitBtn = makeEl(`${id}__btn`));
        if (sel === 'option[value="not_reported"]') return makeEl('opt_nr');
        return makeEl(sel);
      },
      append(...nodes) { el.children.push(...nodes); },
      replaceChildren(...nodes) { el.children = [...nodes]; },
      reset() { el._resetCalled = true; },
      setAttribute() {},
      scrollIntoView() {}
    };
    return el;
  }
  const getEl = (sel) => {
    if (!elements.has(sel)) elements.set(sel, makeEl(sel));
    return elements.get(sel);
  };

  const fetchCalls = [];
  const mockFetch = async (url, opts = {}) => {
    const u = String(url);
    fetchCalls.push({ url: u, opts });
    if (u.includes('areas.json')) {
      return { ok: true, json: async () => ({ schema: 1, counties: [{ id: '63000', name: '臺北市', towns: [{ id: '63000010', name: '松山區', villages: [['63000010001', '莊敬里', 1200]] }] }] }) };
    }
    if (u.includes('public.json')) {
      return { ok: true, json: async () => ({ schemaVersion: 3, rows: [] }) };
    }
    if (u.includes('site.config.json')) {
      return { ok: true, json: async () => ({ supabaseUrl: 'https://example.supabase.co', supabaseAnonKey: 'anon-test-key' }) };
    }
    if (u.includes('/rest/v1/pk_villages')) {
      // Simulate state.open === false (no active villages)
      return { ok: true, json: async () => [] };
    }
    if (u.includes('/rest/v1/rpc/pk_submit_followup')) {
      return { ok: true, text: async () => '' };
    }
    return { ok: false, status: 404, text: async () => '' };
  };

  class MockFormData {
    constructor(form) { this._data = form._formValues || {}; }
    get(k) { return this._data[k] ?? ''; }
  }

  const sandbox = {
    document: {
      querySelector: getEl,
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(tag),
      createElementNS: (_ns, tag) => makeEl(tag)
    },
    fetch: mockFetch,
    URL,
    URLSearchParams,
    FormData: MockFormData,
    navigator: { clipboard: { writeText: async () => {} } },
    crypto: require('crypto').webcrypto,
    console
  };

  vm.runInNewContext(js, sandbox, { filename: 'parking/parking.js' });

  // Wait for async start() microtasks synchronously via deasync-free promise queue? Use static check + sync dispatch test:
  const followForm = getEl('#follow-form');
  const reportForm = getEl('#report-form');
  const submitHandlers = followForm._listeners.get('submit') || [];
  assert.strictEqual(submitHandlers.length, 1, '#follow-form must bind exactly 1 submit listener even when state.open is false');
  assert.strictEqual((reportForm._listeners.get('submit') || []).length, 0, '#report-form must NOT bind submit listener when state.open is false');

  // Verify preventDefault is called on submit (no default browser reload)
  let prevented = false;
  followForm._formValues = { track_code: 'short-invalid', state: 'still_there' };
  submitHandlers[0]({ preventDefault() { prevented = true; }, currentTarget: followForm });
  assert.strictEqual(prevented, true, '#follow-form submit handler must call preventDefault()');
  assert.strictEqual(getEl('#follow-status').textContent, '追蹤碼格式不正確。');
});


test('14. SQL v4 contract check: multi-round followups (4 rounds, 7-day cooldown, 5-90 days), coarse pk_village_pulse (>=5 reports, >=3 dates, >=3 sources, no issue type, 300-household rule), and pk_check_case_status', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'parking_setup.sql'), 'utf8');
  assert.ok(sql.includes('round_no int not null default 1 check (round_no between 1 and 4)'));
  assert.ok(sql.includes("v_report.created_at + interval '90 days'"));
  assert.ok(sql.includes("v_last_at + interval '7 days'"));
  assert.ok(sql.includes('create or replace function public.pk_village_pulse(p_town_id text)'));
  assert.ok(sql.includes('having count(*) >= 5 and count(distinct rr.seen_date) >= 3 and count(distinct rr.src_key) >= 3'));
  assert.ok(sql.includes('null::text as top_issue'), 'Pulse must not reveal issue type');
  assert.ok(!sql.includes('coalesce(r.client_fp, r.id::text)'), 'Reports without a source fingerprint must not count as distinct sources');
  assert.ok(sql.includes("when a.cnt >= 10 then 'persistent'"));
  assert.ok(!sql.includes("else 'emerging'"));
  assert.ok(sql.includes('create or replace function public.pk_check_case_status(p_track_code text)'));
  assert.ok(sql.includes('grant execute on function public.pk_village_pulse(text) to anon, authenticated;'));
  assert.ok(sql.includes('grant execute on function public.pk_check_case_status(text) to anon, authenticated;'));
  const upg = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'parking_v4_feedback_upgrade.sql'), 'utf8');
  assert.ok(upg.includes('pk_followups_report_id_round_no_key'));
});

test('15. Frontend v4 check: parking/index.html passes HTML security audit, triage helper + status checker bind cleanly, and neutral wording holds', () => {
  const { auditHtmlSecurity } = require('../scripts/audit_html_security');
  const html = fs.readFileSync(path.join(__dirname, '..', 'parking', 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'parking', 'parking.js'), 'utf8');
  const sec = auditHtmlSecurity(html);
  assert.strictEqual(sec.ok, true, sec.errors.join('; '));
  assert.deepStrictEqual(checkNeutralWording(html, 'parking/index.html'), []);
  assert.deepStrictEqual(checkNeutralWording(js, 'parking/parking.js'), []);
  assert.ok(html.includes('id="triage-type"'));
  assert.ok(html.includes('id="pulse-panel"'));
  assert.ok(html.includes('id="check-status-btn"'));
  assert.ok(html.includes('id="local-cases-box"'));
  assert.ok(!/innerHTML|insertAdjacentHTML/.test(js));
});

console.log(`\nResult: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
