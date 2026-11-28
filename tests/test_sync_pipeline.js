#!/usr/bin/env node
/**
 * Automated Unit & Security Tests for Issue Form -> public_ledger.json Sync Pipeline
 * Runs 10 deterministic tests (S01 - S10) covering parsing, PII blocking, URL safety,
 * ROC date normalization, deduplication, and end-to-end CLI execution.
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const parserPath = fs.existsSync(path.join(__dirname, '..', 'scripts', 'parse_issues_to_ledger.js'))
  ? path.join(__dirname, '..', 'scripts', 'parse_issues_to_ledger.js')
  : path.join(__dirname, 'parse_issues_to_ledger.js');

const {
  detectPii,
  normalizeDate,
  normalizeUrl,
  mergeIssuesIntoLedger,
  buildMarkdownReport
} = require(parserPath);

const SEED_LEDGER = [
  {
    id: 'YC-2026-001',
    domain: 'consumer',
    title: 'UdiLife 生活大師 百研加長乳膠防滑家事手套/洗碗手套/多用途手套-1雙入',
    letterNo: '公競字第1150016256號',
    letterDate: '2026-11-20',
    summary: '商品名稱提及乳膠但規格載明PVC。',
    revisions: [{ at: '2026-11-25', actor: '匿名 A 君', action: '初始建檔' }]
  }
];

function makeBody(overrides = {}) {
  const fields = {
    domain: 'consumer（消費行政勸導）',
    title: '某品牌純棉透氣涼感被',
    platform: '範例購物網',
    agency: '公平交易委員會',
    letterNo: '公競字第1150099999號',
    letterDate: '2026-11-26',
    docType: '行政勸導（無明定改正期限）',
    productUrl: 'https://example.com/item/12345',
    pageClaim: '主標題標示 100% 純棉',
    specText: '成分標示 65% 聚酯纖維、35% 棉',
    summary: '商品頁主標題與規格表成分描述不一致，主管機關已發函勸導，尚待後續實測。',
    agencyReplyExcerpt: '本會已函請業者注意標示一致性，如有疑義請撥 02-23517588 或 1950。',
    privacyCheck: '- [x] 我已確認文字與圖片均不含個人姓名、手機、Email、車牌與門牌。\n- [x] 我了解行政勸導不等於違法裁罰認定。',
    ...overrides
  };
  return [
    `### 監督領域\n\n${fields.domain}`,
    `### 標的名稱／商品或路段名稱\n\n${fields.title}`,
    `### 銷售平台／發生地點路段\n\n${fields.platform}`,
    `### 主管機關名稱\n\n${fields.agency}`,
    `### 主管機關公文字號／陳情案號\n\n${fields.letterNo}`,
    `### 發函或陳情日期（YYYY-MM-DD）\n\n${fields.letterDate}`,
    `### 公文／案件性質\n\n${fields.docType}`,
    `### 原始來源網址（商品頁／官方公告／Wayback 快照）\n\n${fields.productUrl}`,
    `### 頁面宣稱／現場狀況簡述\n\n${fields.pageClaim}`,
    `### 實際規格／法規或量測對照\n\n${fields.specText}`,
    `### 客觀事實摘要（請勿使用違法、詐欺等定罪字眼）\n\n${fields.summary}`,
    `### 政府回函去個資重點摘錄（選填）\n\n${fields.agencyReplyExcerpt}`,
    `### 個資與中立性確認\n\n${fields.privacyCheck}`
  ].join('\n\n');
}

const tests = [];
function test(id, name, fn) {
  tests.push({ id, name, fn });
}

test('S01', 'Standard v8.1 Issue Form parses cleanly and assigns YC-2026-002 with integrityHash', () => {
  const issues = [{
    number: 12,
    title: '[待審] 某品牌純棉透氣涼感被',
    body: makeBody(),
    labels: [{ name: 'verified' }],
    createdAt: '2026-11-26T02:00:00Z',
    updatedAt: '2026-11-26T03:00:00Z',
    url: 'https://github.com/org/repo/issues/12'
  }];
  const { ledger, stats } = mergeIssuesIntoLedger(SEED_LEDGER, issues);
  assert.strictEqual(stats.added.length, 1);
  assert.strictEqual(stats.rejected.length, 0);
  assert.strictEqual(ledger.length, 2);
  const rec = ledger[1];
  assert.strictEqual(rec.id, 'YC-2026-002');
  assert.strictEqual(rec.domain, 'consumer');
  assert.strictEqual(rec.sourceIssueNumber, 12);
  assert.ok(/^[0-9a-f]{8}$/.test(rec.integrityHash));
  assert.strictEqual(rec.revisions.length, 1);
});

test('S02', 'Backward-compatible v8 short Issue Form (traffic domain) falls back to cleaned title', () => {
  const shortBody = [
    '### 監督領域\n\ntraffic（交通違停陳情）',
    '### 主管機關公文字號／陳情案號\n\n警交字第1150008888號',
    '### 原始來源網址（商品頁／官方公告／Wayback 快照）\n\nhttps://168.motc.gov.tw/theme/news/post/2205062003495',
    '### 客觀事實摘要（請勿使用違法、詐欺等定罪字眼）\n\n每日傍晚 18:00-19:30 路口紅線常態違停，已撥打 110 反映多次。',
    '### 個資與中立性確認\n\n- [X] 我已確認文字與圖片均不含個人姓名、手機、Email、車牌與門牌。\n- [X] 我了解行政勸導不等於違法裁罰認定。'
  ].join('\n\n');
  const { ledger, stats } = mergeIssuesIntoLedger(SEED_LEDGER, [{
    number: 15,
    title: '[待審] 忠孝東路四段口紅線違停熱點（警交字第1150008888號）',
    body: shortBody,
    labels: ['verified', 'traffic'],
    createdAt: '2026-11-26T05:00:00Z'
  }]);
  assert.strictEqual(stats.added.length, 1);
  assert.strictEqual(ledger[1].domain, 'traffic');
  assert.strictEqual(ledger[1].title, '忠孝東路四段口紅線違停熱點');
});

test('S03', 'ROC date formats normalize accurately to ISO YYYY-MM-DD', () => {
  assert.strictEqual(normalizeDate('115年11月20日'), '2026-11-20');
  assert.strictEqual(normalizeDate('民國115年3月5日'), '2026-03-05');
  assert.strictEqual(normalizeDate('2026/11/9'), '2026-11-09');
  assert.strictEqual(normalizeDate('not-a-date'), null);
});

test('S04', 'PII Guard blocks mobile phone and never echoes raw phone in sync_report.md', () => {
  const { ledger, stats } = mergeIssuesIntoLedger(SEED_LEDGER, [{
    number: 20,
    title: '含手機號碼測試',
    body: makeBody({ summary: '現場民眾聯絡方式 0912-345-678 反映該處噪音過大。' }),
    createdAt: '2026-11-26T06:00:00Z'
  }]);
  assert.strictEqual(ledger.length, 1);
  assert.strictEqual(stats.rejected.length, 1);
  const report = buildMarkdownReport(stats);
  assert.ok(report.includes('手機號碼'));
  assert.ok(!report.includes('0912-345-678'), 'Raw PII must never be echoed in report');
});

test('S05', 'PII Guard blocks Taiwan license plates while allowing YC-2026-002 case IDs', () => {
  assert.ok(detectPii('違停車輛車牌為 ABC-1234 停放紅線').some((x) => x.type === '車牌號碼'));
  assert.ok(detectPii('違停車輛車牌為 8899-AB 停放人行道').some((x) => x.type === '車牌號碼'));
  assert.strictEqual(detectPii('本案追蹤編號 YC-2026-002 已完成歸檔').length, 0);
});

test('S06', 'PII Guard preserves official agency hotlines without false positives', () => {
  assert.strictEqual(detectPii('請撥公平會 02-23517588、消保專線 1950、反詐騙 165、市民專線 1999 或報案 110。').length, 0);
});

test('S07', 'URL Safety Gate rejects javascript: and data: schemes', () => {
  assert.strictEqual(normalizeUrl('javascript:alert(1)'), null);
  assert.strictEqual(normalizeUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.strictEqual(normalizeUrl('https://24h.pchome.com.tw/prod/DAAC1P-A900IY4J5'), 'https://24h.pchome.com.tw/prod/DAAC1P-A900IY4J5');
});

test('S08', 'Privacy & Neutrality checkboxes must both be checked', () => {
  const { ledger, stats } = mergeIssuesIntoLedger(SEED_LEDGER, [{
    number: 21,
    title: '未勾選核取方塊',
    body: makeBody({
      privacyCheck: '- [x] 我已確認文字與圖片均不含個人姓名、手機、Email、車牌與門牌。\n- [ ] 我了解行政勸導不等於違法裁罰認定。'
    }),
    createdAt: '2026-11-26T06:00:00Z'
  }]);
  assert.strictEqual(ledger.length, 1);
  assert.strictEqual(stats.rejected.length, 1);
});

test('S09', 'Deduplication preserves seed record and updates edited synced issue with audit log', () => {
  // Attempt duplicate of seed YC-2026-001
  const dupRun = mergeIssuesIntoLedger(SEED_LEDGER, [{
    number: 30,
    title: '重複提報手套案',
    body: makeBody({ letterNo: '公競字第1150016256號' }),
    createdAt: '2026-11-26T07:00:00Z'
  }]);
  assert.strictEqual(dupRun.ledger.length, 1);
  assert.strictEqual(dupRun.stats.skipped.length, 1);

  // Add new issue #31 then edit issue #31
  const firstRun = mergeIssuesIntoLedger(SEED_LEDGER, [{
    number: 31,
    title: '初版案',
    body: makeBody({ letterNo: '公競字第1150077777號', summary: '初版客觀描述。' }),
    createdAt: '2026-11-26T07:00:00Z',
    updatedAt: '2026-11-26T07:00:00Z'
  }]);
  assert.strictEqual(firstRun.ledger.length, 2);

  const secondRun = mergeIssuesIntoLedger(firstRun.ledger, [{
    number: 31,
    title: '修訂版案',
    body: makeBody({ letterNo: '公競字第1150077777號', summary: '補充第二屏規格表客觀描述。' }),
    createdAt: '2026-11-26T07:00:00Z',
    updatedAt: '2026-11-27T08:00:00Z'
  }]);
  assert.strictEqual(secondRun.ledger.length, 2);
  assert.strictEqual(secondRun.stats.updated.length, 1);
  assert.strictEqual(secondRun.ledger[1].revisions.length, 2);
  assert.ok(secondRun.ledger[1].summary.includes('第二屏'));
});

test('S10', 'End-to-end CLI execution writes valid public_ledger.json and sync_report.md', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yc-sync-test-'));
  const ledgerFile = path.join(tmpDir, 'public_ledger.json');
  const issuesFile = path.join(tmpDir, 'verified_issues_raw.json');
  const reportFile = path.join(tmpDir, 'sync_report.md');

  fs.writeFileSync(ledgerFile, JSON.stringify(SEED_LEDGER, null, 2), 'utf8');
  fs.writeFileSync(issuesFile, JSON.stringify([
    {
      number: 41,
      title: '[待審] 測試 CLI 正常件',
      body: makeBody({ letterNo: '環噪字第1150001234號', domain: 'noise（環境噪音公害）' }),
      createdAt: '2026-11-26T09:00:00Z'
    },
    {
      number: 42,
      title: '[待審] 測試 CLI 含個資攔截件',
      body: makeBody({ letterNo: '環噪字第1150001235號', summary: '陳情人：王小明 反映冷氣主機低頻噪音。' }),
      createdAt: '2026-11-26T09:05:00Z'
    }
  ], null, 2), 'utf8');

  const out = execFileSync(process.execPath, [
    parserPath,
    '--issues', issuesFile,
    '--ledger', ledgerFile,
    '--output', ledgerFile,
    '--report', reportFile
  ], { encoding: 'utf8' });

  assert.ok(out.includes('SYNC_DONE added=1 updated=0 skipped=0 rejected=1'));
  const updatedLedger = JSON.parse(fs.readFileSync(ledgerFile, 'utf8'));
  assert.strictEqual(updatedLedger.length, 2);
  assert.strictEqual(updatedLedger[1].domain, 'noise');
  const report = fs.readFileSync(reportFile, 'utf8');
  assert.ok(report.includes('YC-2026-002'));
  assert.ok(report.includes('Issue #42'));
  assert.ok(!report.includes('王小明'), 'Handler/complainant name must not leak into report');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});


test('S11', 'Optional official enforcement fields parse into penalized status when backed by https URL', () => {
  const bodyWithPenalty = makeBody() + '\n\n### 正式處分書字號（選填，僅限主管機關正式裁處）\n\n公處字第115000012號\n\n### 官方處分公開網址（選填，須為 https://）\n\nhttps://www.ftc.gov.tw/internet/enterprise/decision/decisionList.aspx';
  const { ledger, stats } = mergeIssuesIntoLedger(SEED_LEDGER, [{
    number: 51,
    title: '[待審] 已查核正式處分測試',
    body: bodyWithPenalty,
    createdAt: '2026-11-26T10:00:00Z'
  }]);
  assert.strictEqual(stats.added.length, 1);
  assert.strictEqual(ledger[1].officialEnforcement.status, 'penalized');
  assert.strictEqual(ledger[1].officialEnforcement.decisionNo, '公處字第115000012號');
});

test('S12', 'Official enforcement rejects non-HTTPS decisionUrl to prevent unverified or unsafe links', () => {
  const bodyBadPenalty = makeBody() + '\n\n### 正式處分書字號（選填，僅限主管機關正式裁處）\n\n公處字第115000013號\n\n### 官方處分公開網址（選填，須為 https://）\n\nhttp://untrusted.example.com/penalty';
  const { ledger, stats } = mergeIssuesIntoLedger(SEED_LEDGER, [{
    number: 52,
    title: '[待審] 不安全處分網址測試',
    body: bodyBadPenalty,
    createdAt: '2026-11-26T10:05:00Z'
  }]);
  assert.strictEqual(ledger.length, 1);
  assert.strictEqual(stats.rejected.length, 1);
});


test('S13', 'v7.0 PII Guard blocks Taiwan prototype 3-3 motorcycle plates (KMG-789 / 567-MNP)', () => {
  assert.ok(detectPii('紅線違停機車 KMG-789').some((x) => x.type === '車牌號碼'));
  assert.ok(detectPii('人行道違停機車 567-MNP').some((x) => x.type === '車牌號碼'));
});

test('S14', 'v7.0 PII Guard does not false-positive on SHA-256, AES-256, ISO-8601 or YC-2026-002', () => {
  assert.strictEqual(detectPii('驗證指紋 SHA-256、AES-256、ISO-8601 與案件 YC-2026-002').length, 0);
});


test('S15', 'v9.6 CI PII Guard blocks Taiwan ARC (A8/A9) and Luhn-valid 16-digit credit card numbers', () => {
  assert.ok(detectPii('外籍人士居留證 A800000014').some((x) => x.type === '身分證字號'));
  assert.ok(detectPii('訂單信用卡 4532 0151 1283 0366').some((x) => x.type === '信用卡號'));
});

test('S16', 'v9.6 CI PII Guard does not false-positive on 64-char SHA-256 hex strings', () => {
  assert.strictEqual(detectPii('ledgerSha256: b7dc8c602113248fa35a8e37fec6f44050a27163085f3c32f0578e33b67ed68c').length, 0);
});


test('S17', 'v10.4 Merchant correction Issue appends correction timeline event & audit revision to YC-2026-001', () => {
  const corrBody = [
    '### 對應案件編號\n\nYC-2026-001',
    '### 佐證連結（已修正商品頁／官方公告／Wayback 快照）\n\nhttps://24h.pchome.com.tw/prod/DAAC1P-A900IY4J5',
    '### 客觀更正或澄清說明（去個資化）\n\n供應商已將商品主標題更新為 PVC 家事手套。'
  ].join('\n\n');
  const { ledger, stats } = mergeIssuesIntoLedger(SEED_LEDGER, [{
    number: 88,
    title: '[更正澄清] YC-2026-001',
    labels: ['verified', 'correction'],
    body: corrBody,
    createdAt: '2026-11-26T12:00:00Z'
  }]);
  assert.strictEqual(stats.updated.length, 1);
  assert(ledger[0].timeline.some((t) => t.type === 'correction' && t.epistemic === '商家／當事人澄清'));
});

test('S18', 'v10.4 Merchant correction Issue containing full-width PII is blocked cleanly', () => {
  const badCorr = [
    '### 對應案件編號\n\nYC-2026-001',
    '### 佐證連結（已修正商品頁／官方公告／Wayback 快照）\n\nhttps://24h.pchome.com.tw/prod/DAAC1P-A900IY4J5',
    '### 客觀更正或澄清說明（去個資化）\n\n請洽負責人手機 ０９１２－３４５－６７８。'
  ].join('\n\n');
  const { stats } = mergeIssuesIntoLedger(SEED_LEDGER, [{
    number: 89,
    title: '[更正澄清] 含個資測試',
    labels: ['verified', 'correction'],
    body: badCorr,
    createdAt: '2026-11-26T12:05:00Z'
  }]);
  assert.strictEqual(stats.rejected.length, 1);
});

test('S19', 'v17.0 NFKC full-width letterNo deduplicates against YC-2026-001 instead of creating a duplicate', () => {
  const fullWidthBody = [
    '### 監督領域', '消費行政勸導（consumer）',
    '### 標的／商品／地點名稱', 'UdiLife 生活大師手套',
    '### 平台或地點', 'PChome 24h購物',
    '### 原始網址（公開 https://）', 'https://24h.pchome.com.tw/prod/DAAC1P-A900IY4J5',
    '### 主管機關', '公平交易委員會',
    '### 公文／陳情案號', '公競字第１１５００１６２５６號',
    '### 發函／收文日期', '115年11月20日',
    '### 客觀差異摘要（不含個資、不代替機關定罪）', '主標題標示乳膠，規格載明 PVC。',
    '### 個資與中立性確認', '- [x] 我已移除所有自然人個資\n- [x] 我了解行政勸導不等於違法裁罰'
  ].join('\n\n');
  const { ledger, stats } = mergeIssuesIntoLedger(SEED_LEDGER, [{
    number: 95,
    title: '[消費勸導] 全形文號重複測試',
    labels: ['verified'],
    body: fullWidthBody,
    createdAt: '2026-11-28T01:00:00Z'
  }]);
  assert.strictEqual(ledger.length, 1, 'Should not create duplicate case for full-width letterNo');
  assert.strictEqual(stats.added.length, 0);
});

test('S20', 'v17.0 normalizeLetterNo normalizes full-width digits and whitespace consistently', () => {
  const { normalizeLetterNo } = require(path.join(__dirname, '..', 'scripts', 'parse_issues_to_ledger.js'));
  assert.strictEqual(
    normalizeLetterNo(' 公競字第 １１５００１６２５６ 號 '),
    normalizeLetterNo('公競字第1150016256號')
  );
});

let passed = 0;
for (const t of tests) {
  try {
    t.fn();
    console.log(`PASS [${t.id}] ${t.name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL [${t.id}] ${t.name}\n  -> ${err.message}`);
  }
}
console.log(`\nSYNC PIPELINE TEST SUMMARY: ${passed} / ${tests.length} passed`);
if (passed !== tests.length) process.exit(1);
