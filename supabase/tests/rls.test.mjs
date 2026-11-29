// 投稿收件匣權限測試：在 PGlite（WebAssembly 版 PostgreSQL）裡模擬 Supabase 的角色，
// 套用 migrations 後逐條驗證「訪客只能投稿、看不到任何資料；只有審核者能讀與審核；不能刪除」。
// 執行：npm i --no-save @electric-sql/pglite@0.2.17 && node supabase/tests/rls.test.mjs
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const migDir = join(here, '..', 'migrations');
const db = new PGlite();

const REVIEWER = '11111111-1111-1111-1111-111111111111';
const STRANGER = '22222222-2222-2222-2222-222222222222';

// Supabase 環境的最小替身
await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant usage on schema public to anon, authenticated, service_role;
  -- 與 Supabase 相同：新表預設把全部權限給 anon／authenticated，migration 必須自己收回
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  insert into auth.users values ('${REVIEWER}'), ('${STRANGER}');
`);
for (const f of readdirSync(migDir).filter((x) => x.endsWith('.sql')).sort()) {
  await db.exec(readFileSync(join(migDir, f), 'utf8'));
}
await db.exec(`grant all on all tables in schema public to service_role;`);
await db.exec(`insert into public.reviewers (user_id, display_name) values ('${REVIEWER}', '測試審核者');`);

let passed = 0; let failed = 0;
async function as(role, sub, sql) {
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${sub || ''}', false); set role ${role};`);
  try { return await db.query(sql); } finally { await db.exec('reset role;'); }
}
async function expectOk(name, fn, check) {
  try { const r = await fn(); if (check && !check(r)) throw new Error('check failed: ' + JSON.stringify(r.rows)); console.log('PASS', name); passed++; }
  catch (e) { console.log('FAIL', name, '->', e.message); failed++; }
}
async function expectDenied(name, fn) {
  try { const r = await fn(); if (r && r.affectedRows === 0) { console.log('PASS', name, '(0 rows)'); passed++; return; } console.log('FAIL', name, '-> was allowed'); failed++; }
  catch (e) { console.log('PASS', name, `(${e.message.slice(0, 60)})`); passed++; }
}

const payload = `'{"title":"測試商品","letterNo":"TEST-1"}'::jsonb`;

await expectOk('R01 訪客可以投稿', () => as('anon', '', `insert into public.yc_submissions (payload, contact) values (${payload}, '只給審核者看的聯絡方式')`));
await expectDenied('R02 訪客讀不到任何投稿', () => as('anon', '', `select * from public.yc_submissions`));
await expectDenied('R03 訪客不能自己把投稿設成 approved', () => as('anon', '', `insert into public.yc_submissions (payload, status) values (${payload}, 'approved')`));
await expectDenied('R04 訪客不能偷塞公開版本', () => as('anon', '', `insert into public.yc_submissions (payload, public_record) values (${payload}, '{}'::jsonb)`));
await expectDenied('R05 訪客不能改投稿', () => as('anon', '', `update public.yc_submissions set status = 'approved'`));
await expectDenied('R06 訪客不能刪投稿', () => as('anon', '', `delete from public.yc_submissions`));
await expectOk('R07 非審核者登入也讀不到（0 列）', () => as('authenticated', STRANGER, `select * from public.yc_submissions`), (r) => r.rows.length === 0);
await expectOk('R08 非審核者改不到任何一列', () => as('authenticated', STRANGER, `update public.yc_submissions set review_note = 'x'`), (r) => r.affectedRows === 0);
await expectOk('R09 審核者讀得到投稿與聯絡方式', () => as('authenticated', REVIEWER, `select contact from public.yc_submissions`), (r) => r.rows.length === 1 && r.rows[0].contact);
await expectDenied('R10 沒有去個資版本就不能核准', () => as('authenticated', REVIEWER, `update public.yc_submissions set status = 'approved'`));
await expectOk('R11 審核者填好公開版本後可以核准', () => as('authenticated', REVIEWER, `update public.yc_submissions set public_record = '{"title":"測試商品"}'::jsonb, status = 'approved', review_note = 'ok'`), (r) => r.affectedRows === 1);
await expectOk('R12 核准時自動記錄審核者與時間', () => as('authenticated', REVIEWER, `select reviewed_by, reviewed_at from public.yc_submissions`), (r) => r.rows[0].reviewed_by === REVIEWER && r.rows[0].reviewed_at);
await expectDenied('R13 審核者不能把狀態改成 exported（只有匯出流程能）', () => as('authenticated', REVIEWER, `update public.yc_submissions set status = 'exported'`));
await expectDenied('R14 審核者也不能刪除投稿', () => as('authenticated', REVIEWER, `delete from public.yc_submissions`));
await expectDenied('R15 審核者不能改 ref_no 或建立時間', () => as('authenticated', REVIEWER, `update public.yc_submissions set created_at = now() - interval '1 year'`));
await expectOk('R16 審核紀錄自動留下投稿與核准兩筆', () => as('authenticated', REVIEWER, `select to_status from public.yc_review_log order by id`), (r) => r.rows.map((x) => x.to_status).join(',') === 'pending,approved');
await expectDenied('R17 審核者不能改寫審核紀錄', () => as('authenticated', REVIEWER, `update public.yc_review_log set note = 'x'`));
await expectDenied('R18 訪客讀不到審核紀錄', () => as('anon', '', `select * from public.yc_review_log`));
await expectDenied('R19 訪客讀不到審核者名單', () => as('anon', '', `select * from public.reviewers`));
await expectOk('R19b 審核者只看得到自己那一列審核者資料', () => as('authenticated', REVIEWER, `select user_id from public.reviewers`), (r) => r.rows.length === 1);
await expectDenied('R20 審核者不能自己新增審核者', () => as('authenticated', REVIEWER, `insert into public.reviewers (user_id, display_name) values ('${STRANGER}', 'x')`));
await expectOk('R21 匯出流程（service_role）讀得到已核准投稿並能標成 exported', () => as('service_role', '', `update public.yc_submissions set status = 'exported', exported_at = now() where status = 'approved'`), (r) => r.affectedRows === 1);
await expectDenied('R22 超過 20KB 的投稿會被拒絕', () => as('anon', '', `insert into public.yc_submissions (payload) values (jsonb_build_object('x', repeat('a', 21000)))`));
await expectDenied('R23 案件編號格式錯誤會被拒絕', () => as('anon', '', `insert into public.yc_submissions (payload, case_ref) values (${payload}, 'DROP TABLE')`));

console.log(`\nSUPABASE RLS SUMMARY: ${passed} / ${passed + failed} passed`);
process.exit(failed ? 1 : 0);
