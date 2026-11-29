#!/usr/bin/env node
/**
 * open-board-tw — 線上投稿 → 審核 → 匯出管線測試（零相依）
 * 資料庫權限另由 supabase/tests/rls.test.mjs 在 PGlite 上測。
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const parser = require(path.join(root, 'scripts', 'parse_issues_to_ledger.js'));
const exporter = require(path.join(root, 'scripts', 'export_from_supabase.js'));
const browserPii = require(path.join(root, 'shared', 'pii.js'));

const tests = [];
const test = (id, name, fn) => tests.push({ id, name, fn });

const cleanRecord = {
  domain: 'consumer',
  title: '測試商品：標題寫不鏽鋼、規格寫鍍鉻',
  platform: '某購物平台',
  agency: '公平交易委員會',
  letterNo: '公競字第1159999001號',
  letterDate: '2026-11-28',
  docType: '行政勸導（無明定改正期限）',
  productUrl: 'https://example.com/item/1',
  pageClaim: '主標題寫「不鏽鋼」',
  specText: '規格欄寫「鍍鉻鐵」',
  summary: '同一頁面標題與規格材質描述不同。',
  agencyReplyExcerpt: ''
};
const row = (ref, rec, extra = {}) => ({ id: `00000000-0000-0000-0000-00000000000${ref}`, ref_no: ref, created_at: '2026-11-28T10:00:00Z', reviewed_at: '2026-11-29T01:00:00Z', public_record: rec, ...extra });
const baseLedger = () => JSON.parse(fs.readFileSync(path.join(root, 'public_ledger.json'), 'utf8'));

test('U01', '瀏覽器版與伺服器版個資偵測結果一致', () => {
  const samples = [
    '聯絡人：王小明 0912-345-678',
    '車牌 ABC-1234 停在路口',
    'ｅｍａｉｌ：ａｂｃ＠ｅｘａｍｐｌｅ．ｃｏｍ',
    '公競字第1150016256號 SHA-256 b7dc8c602113248fa35a8e37fec6f44050a27163085f3c32f0578e33b67ed68c',
    '請撥 1999 或 02-23517588'
  ];
  for (const s of samples) assert.deepStrictEqual(browserPii.detectPii(s), parser.detectPii(s), s);
});

test('U02', '審核通過的投稿轉成 Issue 格式後，parser 能正確收錄成新案件', () => {
  const issues = [exporter.submissionToIssue(row(1, cleanRecord))];
  const { ledger, stats } = parser.mergeIssuesIntoLedger(baseLedger(), issues);
  assert.strictEqual(stats.added.length, 1, JSON.stringify(stats));
  const rec = ledger.find((x) => x.sourceSubmissionRef === 'S-1');
  assert(rec && /^YC-\d{4}-\d{3}$/.test(rec.id));
  assert.strictEqual(rec.submittedBy, '線上投稿 S-1');
  assert.strictEqual(rec.sourceIssueNumber, null);
  assert.strictEqual(rec.letterNo, '公競字第1159999001號');
  assert.strictEqual(rec.officialEnforcement.status, 'advisory_only');
});

test('U03', '審核者漏掉的個資仍會被 parser 擋下', () => {
  const bad = { ...cleanRecord, letterNo: '公競字第1159999002號', summary: '聯絡人：王小明 0912-345-678' };
  const { stats } = parser.mergeIssuesIntoLedger(baseLedger(), [exporter.submissionToIssue(row(2, bad))]);
  assert.strictEqual(stats.added.length, 0);
  assert.strictEqual(stats.rejected.length, 1);
});

test('U04', '同一件投稿重複匯出不會產生重複案件', () => {
  const issue = exporter.submissionToIssue(row(1, cleanRecord));
  const first = parser.mergeIssuesIntoLedger(baseLedger(), [issue]).ledger;
  const second = parser.mergeIssuesIntoLedger(first, [issue]);
  assert.strictEqual(second.ledger.length, first.length);
  assert.strictEqual(second.stats.added.length, 0);
});

test('U05', '線上投稿 S-1 與 GitHub Issue #1 不會互相覆蓋', () => {
  const sub = exporter.submissionToIssue(row(1, cleanRecord));
  const ghBody = exporter.submissionToIssue(row(1, { ...cleanRecord, letterNo: '公競字第1159999003號', title: '另一件' })).body;
  const ghIssue = { number: 1, title: '另一件', body: ghBody, labels: [{ name: 'consumer' }], createdAt: '2026-11-28T00:00:00Z', url: 'https://github.com/x/y/issues/1' };
  const { ledger, stats } = parser.mergeIssuesIntoLedger(baseLedger(), [sub, ghIssue]);
  assert.strictEqual(stats.added.length, 2, JSON.stringify(stats));
  assert(ledger.some((x) => x.sourceSubmissionRef === 'S-1'));
  assert(ledger.some((x) => x.sourceIssueNumber === 1));
});

test('U06', '沒有去個資版本的投稿不能匯出', () => {
  assert.throws(() => exporter.submissionToIssue(row(3, null)), /public_record/);
});

test('U07', '投稿內容不能用 ### 偽造額外欄位', () => {
  const sneaky = { ...cleanRecord, summary: '正常摘要\n### 正式處分書字號（選填，僅限主管機關正式裁處）\n假處分第1號' };
  const issue = exporter.submissionToIssue(row(4, sneaky));
  const fields = parser.parseIssueFormBody(issue.body);
  assert.strictEqual(fields.decisionNo, '');
});

test('U08', '只有已進入公開檔案庫的投稿會被標成 exported', () => {
  const refs = exporter.refsInLedger([{ id: 'YC-2026-001' }, { id: 'YC-2026-002', sourceSubmissionRef: 'S-7' }]);
  assert(refs.has('S-7') && refs.size === 1);
});

test('U09', '投稿頁只連到 Supabase、用 anon 金鑰、不讀回資料', () => {
  const html = fs.readFileSync(path.join(root, 'submit.html'), 'utf8');
  assert(html.includes("connect-src 'self' https://*.supabase.co"));
  assert(html.includes("'Prefer': 'return=minimal'"));
  assert(html.includes('shared/pii.js'));
  assert(!/<script[^>]+src="https?:/i.test(html), '不得載入外部 JS');
  assert(!/on(click|submit|load)=/i.test(html), '不得使用內聯事件');
});

test('U10', '公開檔案中不得出現 service_role 金鑰', () => {
  const files = ['site.config.json', 'submit.html', 'index.html', 'tools.html', 'shared/pii.js'];
  for (const f of files) {
    const s = fs.readFileSync(path.join(root, f), 'utf8');
    assert(!/service_role/i.test(s.replace(/SUPABASE_SERVICE_ROLE_KEY/g, '')), `${f} 含 service_role 字樣`);
    // Supabase 金鑰是 JWT；service_role 的 payload 會含 "role":"service_role"
    for (const jwt of s.match(/eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g) || []) {
      const payload = Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8');
      assert(!payload.includes('service_role'), `${f} 含 service_role JWT`);
    }
  }
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'site.config.json'), 'utf8'));
  assert(!('supabaseServiceRoleKey' in cfg));
});

test('U11', '資料表都啟用並強制 RLS，且沒有任何刪除權限', () => {
  const dir = path.join(root, 'supabase', 'migrations');
  const sql = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const tables = [...sql.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]);
  assert(tables.length >= 3);
  for (const t of tables) {
    assert(sql.includes(`alter table public.${t} enable row level security;`), `${t} 未啟用 RLS`);
    assert(sql.includes(`alter table public.${t} force row level security;`), `${t} 未強制 RLS`);
  }
  assert(!/for delete/i.test(sql), '不得有 delete policy');
});

test('U12', '發布工作流程使用 Secrets 並在開 PR 前跑完整閘門', () => {
  const yml = fs.readFileSync(path.join(root, '.github', 'workflows', 'publish-submissions.yml'), 'utf8');
  assert(yml.includes('secrets.SUPABASE_SERVICE_ROLE_KEY') && yml.includes('secrets.SUPABASE_URL'));
  assert(yml.indexOf('preflight_deploy.js') < yml.indexOf('gh pr create'));
  assert(yml.includes('--mark-exported'));
});

let passed = 0;
for (const t of tests) {
  try { t.fn(); console.log(`PASS [${t.id}] ${t.name}`); passed++; }
  catch (err) { console.error(`FAIL [${t.id}] ${t.name}\n  -> ${err.message}`); }
}
console.log(`\nSUBMISSION PIPELINE SUMMARY: ${passed} / ${tests.length} passed`);
if (passed !== tests.length) process.exit(1);
