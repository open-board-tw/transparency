// 違停全台 7,781 村里權限測試：在 PGlite（WebAssembly 版 PostgreSQL）裡模擬 Supabase 角色，
// 先套用黃牌收件匣 migrations（共用 reviewers／is_reviewer），再套用 supabase/parking_setup.sql 與 parking_villages_seed.sql，
// 逐條驗證「訪客只能新增回報與回訪、讀不到任何回報；審核者看不到來源指紋與追蹤雜湊；月彙總只給 service_role」。
// 執行：npm i --no-save @electric-sql/pglite@0.2.17 && node supabase/tests/parking_rls.test.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const db = new PGlite();

const REVIEWER = '11111111-1111-1111-1111-111111111111';
const STRANGER = '22222222-2222-2222-2222-222222222222';

// Supabase 環境的最小替身（與 rls.test.mjs 相同），另加函式預設執行權限
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  insert into auth.users values ('${REVIEWER}'), ('${STRANGER}');
`);
for (const f of readdirSync(join(root, 'migrations')).filter((x) => x.endsWith('.sql')).sort()) {
  await db.exec(readFileSync(join(root, 'migrations', f), 'utf8'));
}

// PGlite 沒有 pgcrypto：在 extensions schema 放同名替身（Supabase 也把 pgcrypto 裝在 extensions）
const setupSql = readFileSync(join(root, 'parking_setup.sql'), 'utf8');
const extLine = 'create extension if not exists pgcrypto with schema extensions;';
if (!setupSql.includes(extLine)) throw new Error('parking_setup.sql 應以 extensions schema 安裝 pgcrypto');
await db.exec(`
  create schema if not exists extensions;
  create function extensions.gen_random_bytes(n int) returns bytea language sql volatile as
    $$ select substring(decode(md5(random()::text) || md5(random()::text), 'hex') from 1 for n) $$;
  create function extensions.digest(data text, alg text) returns bytea language sql immutable as
    $$ select sha256(convert_to(data, 'UTF8')) $$;
`);
await db.exec(setupSql.replace(extLine, ''));
const seedSql = readFileSync(join(root, 'parking_villages_seed.sql'), 'utf8');
await db.exec(seedSql);
await db.exec(`grant all on all tables in schema public to service_role;`);
await db.exec(`insert into public.reviewers (user_id, display_name) values ('${REVIEWER}', '測試審核者');`);

let passed = 0; let failed = 0;
async function as(role, sub, sql, ip = '203.0.113.7') {
  const headers = ip ? JSON.stringify({ 'cf-connecting-ip': ip }) : '';
  await db.exec(`reset role;
    select set_config('request.jwt.claim.sub', '${sub || ''}', false);
    select set_config('request.headers', '${headers}', false);
    set role ${role};`);
  try { return await db.query(sql); } finally { await db.exec('reset role;'); }
}
async function expectOk(name, fn, check) {
  try { const r = await fn(); if (check && !check(r)) throw new Error('check failed: ' + JSON.stringify(r.rows)); console.log('PASS', name); passed++; }
  catch (e) { console.log('FAIL', name, '->', e.message); failed++; }
}
async function expectDenied(name, fn, pattern) {
  try {
    const r = await fn();
    if (r && r.affectedRows === 0 && !pattern) { console.log('PASS', name, '(0 rows)'); passed++; return; }
    console.log('FAIL', name, '-> was allowed'); failed++;
  } catch (e) {
    if (pattern && !pattern.test(e.message)) { console.log('FAIL', name, '-> wrong error:', e.message); failed++; return; }
    console.log('PASS', name, `(${e.message.slice(0, 60)})`); passed++;
  }
}

const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const code = (n) => (String(n).padStart(4, '0') + 'A'.repeat(43)).slice(0, 43);
const taipeiToday = `(now() at time zone 'Asia/Taipei')::date`;
const report = (hash, extra = {}) => {
  const v = { village_id: '63000030040', issue: 'red_line', time_slot: 'evening', reported_110: 'yes', police_outcome: 'did_not_come', ...extra };
  const seen = v.seen_date || taipeiToday;
  return `insert into public.pk_reports (village_id, issue, seen_date, time_slot, reported_110, police_outcome, track_hash)
    values ('${v.village_id}', '${v.issue}', ${seen}, '${v.time_slot}', '${v.reported_110}', '${v.police_outcome}', '${hash}')`;
};

// ── 全台 7,781 村里預設全面開放 ──
await expectOk('T01 安裝後全台 7,781 個村里都停用（要另外執行開放 SQL）', () => db.query(`select count(*)::int n, count(*) filter (where active)::int a, count(distinct county)::int c, count(*) filter (where households < 30)::int tiny from public.pk_villages`), (r) => r.rows[0].n === 7781 && r.rows[0].a === 0 && r.rows[0].c === 22 && r.rows[0].tiny === 4);
await expectDenied('T02 未開放時訪客不能送出回報', () => as('anon', '', report(sha(code(1)))), /暫停收件/);
await db.exec(readFileSync(join(root, 'parking_activate_pilot.sql'), 'utf8'));
await expectOk('T03 執行開放 SQL 後全台 22 縣市 7,781 個村里開放（訪客可依鄉鎮市區查）', () => as('anon', '', `select count(distinct county)::int c, count(*)::int n, count(*) filter (where village_id like '63000030%')::int daan from public.pk_villages where active`), (r) => r.rows[0].c === 22 && r.rows[0].n === 7781 && r.rows[0].daan === 53);
await expectDenied('T04 訪客讀不到里戶數欄位', () => as('anon', '', `select households from public.pk_villages`));

// ── 訪客回報 ──
await expectOk('T05 訪客可以送出匿名回報', () => as('anon', '', report(sha(code(1)))));
await expectDenied('T06 訪客讀不到任何回報', () => as('anon', '', `select village_id from public.pk_reports`));
await expectDenied('T07 訪客不能自己設成 approved', () => as('anon', '', `insert into public.pk_reports (village_id, issue, seen_date, time_slot, reported_110, police_outcome, track_hash, status) values ('63000030040','red_line',${taipeiToday},'evening','yes','ticket','${sha(code(2))}','approved')`));
await expectDenied('T08 訪客不能自填來源指紋', () => as('anon', '', `insert into public.pk_reports (village_id, issue, seen_date, time_slot, reported_110, police_outcome, track_hash, client_fp) values ('63000030040','red_line',${taipeiToday},'evening','yes','ticket','${sha(code(3))}','x')`));
await expectDenied('T09 只收 14 天內的日期', () => as('anon', '', report(sha(code(4)), { seen_date: `${taipeiToday} - 20` }), '198.51.100.9'), /14 天/);
await expectDenied('T10 同一來源同一天同一里只能回報一次', () => as('anon', '', report(sha(code(5)))), /今天已回報過/);
await expectOk('T11 不同來源可以回報同一里', () => as('anon', '', report(sha(code(6))), '198.51.100.10'));
await expectDenied('T12 訪客不能改或刪回報', () => as('anon', '', `delete from public.pk_reports`));
await expectOk('T13 來源指紋是 64 位 SHA-256，不存原始 IP', () => db.query(`select client_fp from public.pk_reports`), (r) => r.rows.every((x) => /^[0-9a-f]{64}$/.test(x.client_fp) && !x.client_fp.includes('203.0.113.7')));

// ── 機密與內部函式 ──
await expectDenied('T14 訪客讀不到 pepper', () => as('anon', '', `select value from public.pk_private_config`));
await expectDenied('T15 審核者也讀不到 pepper', () => as('authenticated', REVIEWER, `select value from public.pk_private_config`));
await expectDenied('T16 訪客不能直接呼叫指紋函式', () => as('anon', '', `select public.pk_compute_client_fp('x', current_date)`));
await expectDenied('T17 訪客讀不到月彙總檢視', () => as('anon', '', `select * from public.pk_monthly_public`));
await expectDenied('T18 審核者讀不到月彙總檢視', () => as('authenticated', REVIEWER, `select * from public.pk_monthly_public`));

// ── 審核者 ──
await expectOk('T19 審核者從審核佇列看得到回報', () => as('authenticated', REVIEWER, `select ref_no, status from public.pk_reports_review_queue`), (r) => r.rows.length === 2);
await expectDenied('T20 審核者讀不到來源指紋', () => as('authenticated', REVIEWER, `select client_fp from public.pk_reports`));
await expectDenied('T21 審核者讀不到追蹤雜湊', () => as('authenticated', REVIEWER, `select track_hash from public.pk_reports`));
await expectOk('T22 非審核者登入看不到任何回報', () => as('authenticated', STRANGER, `select ref_no from public.pk_reports_review_queue`), (r) => r.rows.length === 0);
await expectOk('T23 非審核者改不到任何一列', () => as('authenticated', STRANGER, `update public.pk_reports_review_queue set status = 'approved'`), (r) => r.affectedRows === 0);
await expectOk('T24 審核者可經審核佇列核准', () => as('authenticated', REVIEWER, `update public.pk_reports_review_queue set status = 'approved', review_note = '測試'`), (r) => r.affectedRows === 2);
await expectOk('T25 核准自動蓋審核者與時間', () => db.query(`select reviewed_by, reviewed_at from public.pk_reports`), (r) => r.rows.every((x) => x.reviewed_by === REVIEWER && x.reviewed_at));
await expectOk('T26 狀態異動寫入稽核紀錄', () => db.query(`select count(*)::int n from public.pk_review_audit_log where new_status = 'approved'`), (r) => r.rows[0].n === 2);
await expectDenied('T27 審核者讀不到稽核紀錄', () => as('authenticated', REVIEWER, `select * from public.pk_review_audit_log`));
await expectDenied('T28 審核者不能改回報內容欄位', () => as('authenticated', REVIEWER, `update public.pk_reports set village_id = '63000080001'`));
await expectDenied('T29 審核者不能刪回報', () => as('authenticated', REVIEWER, `delete from public.pk_reports`));

// ── 回訪 ──
await db.exec(`update public.pk_reports set created_at = now() - interval '6 days' where track_hash = '${sha(code(1))}'`);
await expectDenied('T30 回報 5 天內不能回訪', () => as('anon', '', `select public.pk_submit_followup('${code(6)}', 'gone')`), /invalid_submission/);
await expectOk('T31 第 5–60 天可用追蹤碼回訪一次', () => as('anon', '', `select public.pk_submit_followup('${code(1)}', 'still_there')`));
await expectDenied('T32 同一追蹤碼不能回訪第二次', () => as('anon', '', `select public.pk_submit_followup('${code(1)}', 'gone')`), /invalid_submission/);
await expectDenied('T33 錯的追蹤碼得到同樣的錯誤訊息', () => as('anon', '', `select public.pk_submit_followup('${code(99)}', 'gone')`), /invalid_submission: 無法受理此回訪/);
await expectDenied('T34 訪客讀不到回訪', () => as('anon', '', `select * from public.pk_followups`));
await expectOk('T35 審核者看得到回訪狀態（不含指紋）', () => as('authenticated', REVIEWER, `select report_id, state from public.pk_followups_review`), (r) => r.rows.length === 1 && r.rows[0].state === 'still_there');
await expectDenied('T36 審核者讀不到回訪指紋', () => as('authenticated', REVIEWER, `select client_fp from public.pk_followups`));

// ── 月彙總門檻（以資料庫擁有者塞入舊月份的已核准資料）──
const seed = (month, dates, n, village = '63000030040') => {
  const rows = [];
  for (let i = 0; i < n; i++) rows.push(`('${village}','red_line','${month}-${String(dates[i % dates.length]).padStart(2, '0')}','evening','no','not_reported','${sha(village + month + i)}','approved')`);
  return `insert into public.pk_reports (village_id, issue, seen_date, time_slot, reported_110, police_outcome, track_hash, status) values ${rows.join(',')}`;
};
await db.exec(seed('2025-01', [3, 9, 17], 5));   // 5 筆、3 天 → 公開
await db.exec(seed('2025-02', [3, 9, 17], 4));   // 4 筆 → 不公開
await db.exec(seed('2025-03', [3, 9], 6));       // 6 筆但只有 2 天 → 不公開
await expectOk('T37 只有 ≥5 筆且 ≥3 天的月份進入彙總，且只輸出三個欄位', () => as('service_role', '', `select * from public.pk_monthly_public order by month`), (r) =>
  r.rows.length === 1 && r.rows[0].reports === 5 && Object.keys(r.rows[0]).sort().join() === 'area_id,month,reports' && r.rows[0].area_id === '63000030040');

// ── 未滿 300 戶村里併入鄉鎮市區小村里合計（負責人 2026-12-11 決定）──
// 連江縣南竿鄉有 6 個未滿 300 戶的村：珠螺村 52 戶、四維村 58 戶 → 只能以 '09007010' 合計出現
await db.exec(seed('2025-01', [4, 11], 3, '09007010008'));
await db.exec(seed('2025-01', [20], 2, '09007010009'));
// 宜蘭縣礁溪鄉只有二結村 195 戶未滿 300 戶 → 合計等於單一村，不公開
await db.exec(seed('2025-01', [5, 12, 19], 6, '10002050018'));
const monthly = () => as('service_role', '', `select area_id, month::text, reports from public.pk_monthly_public order by area_id`);
await expectOk('T48 小村里的回報只以 8 碼鄉鎮市區合計出現（合計 5 筆、3 天）', monthly, (r) =>
  r.rows.some((x) => x.area_id === '09007010' && x.reports === 5) && !r.rows.some((x) => x.area_id.startsWith('09007010') && x.area_id.length === 11));
await expectOk('T49 只有 1 個小村里的鄉鎮市區（礁溪鄉）不公開，也不以村代碼出現', monthly, (r) =>
  !r.rows.some((x) => x.area_id.startsWith('10002050')));
await db.exec(`update public.pk_villages set active = false where village_id like '09007010%' and households < 300 and village_id <> '09007010008'`);
await expectOk('T50 停收到只剩 1 個小村里時，該鄉鎮市區合計不再輸出', monthly, (r) => !r.rows.some((x) => x.area_id.startsWith('09007010')));
await db.exec(`update public.pk_villages set active = true`);
await expectOk('T51 月彙總每列都是 11 碼（≥300 戶）或 8 碼小村里合計，兩者不重疊', () => as('service_role', '', `
  select m.area_id from public.pk_monthly_public m
  where not (
    (length(m.area_id) = 11 and exists (select 1 from public.pk_villages v where v.village_id = m.area_id and v.households >= 300))
    or (length(m.area_id) = 8 and not exists (select 1 from public.pk_villages v where v.village_id = m.area_id))
  )`), (r) => r.rows.length === 0);

// ── 村里燈號門檻（負責人 2026-12-14 決定：至少 5 筆、3 天、3 個來源，不顯示問題類型）──
const pulseRow = (i, day, fp) => `('63000030041','red_line',${taipeiToday} - ${day},'evening','no','not_reported','${sha('pulse' + i)}','approved',${fp === null ? 'null' : `'${fp}'`})`;
const pulseInsert = (rows) => `insert into public.pk_reports (village_id, issue, seen_date, time_slot, reported_110, police_outcome, track_hash, status, client_fp) values ${rows.join(',')}`;
const pulse = () => as('anon', '', `select * from public.pk_village_pulse('63000030')`);
await db.exec(pulseInsert([pulseRow(1, 1, 'fpA'), pulseRow(2, 2, 'fpB'), pulseRow(3, 3, 'fpC'), pulseRow(4, 3, 'fpC')]));
await expectOk('T52 燈號：4 筆（3 天、3 個來源）不亮', pulse, (r) => !r.rows.some((x) => x.area_id === '63000030041'));
await db.exec(pulseInsert([pulseRow(5, 2, 'fpA')]));
await expectOk('T53 燈號：5 筆、3 天、3 個來源才亮，且不顯示問題類型', pulse, (r) => r.rows.some((x) => x.area_id === '63000030041' && x.pulse_tier === 'active' && x.top_issue === null));
await db.exec(`delete from public.pk_reports where village_id = '63000030041'`);
await db.exec(pulseInsert([pulseRow(6, 1, 'fpA'), pulseRow(7, 1, 'fpB'), pulseRow(8, 1, 'fpC'), pulseRow(9, 2, 'fpA'), pulseRow(10, 2, 'fpB')]));
await expectOk('T54 燈號：5 筆但只有 2 天不亮', pulse, (r) => !r.rows.some((x) => x.area_id === '63000030041'));
await db.exec(`delete from public.pk_reports where village_id = '63000030041'`);
await db.exec(pulseInsert([pulseRow(11, 1, 'fpA'), pulseRow(12, 2, 'fpA'), pulseRow(13, 3, 'fpB'), pulseRow(14, 4, 'fpB'), pulseRow(15, 5, 'fpA')]));
await expectOk('T55 燈號：5 筆、5 天但只有 2 個來源不亮', pulse, (r) => !r.rows.some((x) => x.area_id === '63000030041'));
await db.exec(`delete from public.pk_reports where village_id = '63000030041'`);
await db.exec(pulseInsert([pulseRow(16, 1, null), pulseRow(17, 2, null), pulseRow(18, 3, null), pulseRow(19, 4, null), pulseRow(20, 5, null)]));
await expectOk('T56 燈號：沒有來源指紋的回報不算不同來源，不亮', pulse, (r) => !r.rows.some((x) => x.area_id === '63000030041'));
await db.exec(`delete from public.pk_reports where village_id = '63000030041'`);

// ── 重跑安裝檔 ──
const pepperBefore = (await db.query(`select value from public.pk_private_config`)).rows[0].value;
await expectOk('T38 重跑 parking_setup.sql 與村里種子不會關掉已啟用的里、不會換掉 pepper、不會清掉資料', async () => {
  await db.exec(setupSql.replace(extLine, ''));
  await db.exec(seedSql);
  return db.query(`select (select active from public.pk_villages where village_id = '63000030040') a,
    (select value from public.pk_private_config) p, (select count(*)::int from public.pk_reports) n`);
}, (r) => r.rows[0].a === true && r.rows[0].p === pepperBefore && r.rows[0].n === 28);

// ── 保存政策：停收 90 天後刪除個別資料 ──
const purge = (d) => `select * from public.pk_purge_pilot_rows(${d})`;
await expectDenied('T39 訪客不能呼叫刪除函式', () => as('anon', '', purge(`${taipeiToday} - 100`)));
await expectDenied('T40 審核者不能呼叫刪除函式', () => as('authenticated', REVIEWER, purge(`${taipeiToday} - 100`)));
await expectDenied('T41 匯出用 service_role 也不能呼叫刪除函式', () => as('service_role', '', purge(`${taipeiToday} - 100`)));
await expectDenied('T42 還有里在收件時拒絕刪除', () => db.query(purge(`${taipeiToday} - 100`)), /仍有里在收件/);
await db.exec(`update public.pk_villages set active = false`);
await expectDenied('T43 停收未滿 90 天拒絕刪除', () => db.query(purge(`${taipeiToday} - 89`)), /還沒滿 90 天/);
await expectDenied('T44 未來日期拒絕刪除', () => db.query(purge(`${taipeiToday} + 1`)), /未來日期/);
await expectDenied('T45 刪除用 SQL 檔沒改日期時什麼都不刪', () => db.query(readFileSync(join(root, 'parking_purge_after_pilot.sql'), 'utf8').split('\n').filter((l) => l.startsWith('select')).join('\n')), /未來日期/);
await expectOk('T46 停收滿 90 天後刪除回報、回訪、稽核紀錄', () => db.query(purge(`${taipeiToday} - 90`)), (r) =>
  r.rows[0].deleted_reports === 28 && r.rows[0].deleted_followups === 1 && r.rows[0].deleted_audit_rows === 2);
await expectOk('T47 刪除後只剩里主檔，個別資料歸零', () => db.query(`select (select count(*)::int from public.pk_reports) r, (select count(*)::int from public.pk_followups) f,
  (select count(*)::int from public.pk_review_audit_log) a, (select count(*)::int from public.pk_villages) v`), (r) =>
  r.rows[0].r === 0 && r.rows[0].f === 0 && r.rows[0].a === 0 && r.rows[0].v === 7781);

console.log(`\nPARKING RLS SUMMARY: ${passed} / ${passed + failed} passed`);
if (failed) process.exit(1);
