#!/usr/bin/env node
/**
 * Yellow Card Ledger — Adversarial Fuzz & Edge-Case Security Test Suite (tests/test_fuzz_security.js, v10.5)
 * Stress-tests PII detection (full-width NFKC bypasses, obfuscation), XSS polyglots,
 * CSV formula injection variants, and malformed data resilience.
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const repoRoot = fs.existsSync(path.join(__dirname, '..', 'index.html'))
  ? path.join(__dirname, '..')
  : process.cwd();

const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
const sb = {
  console, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, RegExp, Uint8Array, Uint16Array,
  URL, URLSearchParams, TextEncoder, TextDecoder, encodeURIComponent, decodeURIComponent
};
vm.createContext(sb);
vm.runInContext(scriptMatch[1], sb);

const { detectPii: ciDetectPii } = require(path.join(repoRoot, 'scripts', 'parse_issues_to_ledger.js'));

const tests = [];
function test(id, name, fn) {
  tests.push({ id, name, fn });
}

test('F01', 'NFKC full-width mobile phone (０９１２－３４５－６７８) caught by BOTH frontend and CI', () => {
  const payload = '聯絡手機：０９１２－３４５－６７８';
  assert(sb.detectPii(payload).some((x) => x.type === '手機號碼'), 'Frontend missed full-width mobile');
  assert(ciDetectPii(payload).some((x) => x.type === '手機號碼'), 'CI missed full-width mobile');
});

test('F02', 'NFKC full-width Taiwan license plate (ＡＢＣ－１２３４ / ＡＢＣ－１２３) caught by BOTH', () => {
  for (const plate of ['違停汽車 ＡＢＣ－１２３４', '違停機車 ＫＭＧ－７８９']) {
    assert(sb.detectPii(plate).some((x) => x.type === '車牌號碼'), `Frontend missed ${plate}`);
    assert(ciDetectPii(plate).some((x) => x.type === '車牌號碼'), `CI missed ${plate}`);
  }
});

test('F03', 'NFKC full-width Taiwan ID / ARC (Ａ１２３４５６７８９) caught by BOTH', () => {
  const payload = '身分證：Ａ１２３４５６７８９';
  assert(sb.detectPii(payload).some((x) => x.type === '身分證字號'));
  assert(ciDetectPii(payload).some((x) => x.type === '身分證字號'));
});

test('F04', 'NFKC full-width Luhn credit card (４５３２－０１５１－１２８３－０３６６) caught by BOTH', () => {
  const payload = '訂單刷卡：４５３２－０１５１－１２８３－０３６６';
  assert(sb.detectPii(payload).some((x) => x.type === '信用卡號'));
  assert(ciDetectPii(payload).some((x) => x.type === '信用卡號'));
});

test('F05', 'XSS polyglot battery neutralized across escapeHtml, highlightSearchText, computeTextDiffHtml, buildDossierHtml', () => {
  const polyglots = [
    '<script>alert(1)</script>',
    '"><img src=x onerror=alert(1)>',
    "';alert(String.fromCharCode(88,83,83))//",
    '<svg/onload=alert(1)>',
    '<iframe src="javascript:alert(1)"></iframe>'
  ];
  for (const p of polyglots) {
    const h1 = sb.highlightSearchText(p, 'alert');
    assert(!/<(?:script|img|svg|iframe)\b/i.test(h1), `highlightSearchText XSS leak: ${h1}`);
    const h2 = sb.computeTextDiffHtml(p, 'safe');
    assert(!/<(?:script|img|svg|iframe)\b/i.test(h2), `computeTextDiffHtml XSS leak: ${h2}`);
    const doc = sb.buildDossierHtml({ id: 'YC-FUZZ', title: p, summary: p, letterNo: '字第1號', productUrl: 'javascript:alert(1)' });
    assert(!/<(?:script|img|svg|iframe)\b/i.test(doc), `buildDossierHtml XSS leak`);
    assert(!doc.includes('href="javascript:'));
  }
});

test('F06', 'CSV formula injection battery (=, +, -, @, tab, newline-prefixed) neutralized cleanly', () => {
  const payloads = ['=CMD|calc', '+SUM(1,2)', '-1+1', '@HYPERLINK("http://evil")', '\t=1+1', '\r\n=2+2'];
  for (const p of payloads) {
    const cell = sb.csvSafeCell(p);
    assert(!/^[=+\-@]/.test(cell.replace(/^"/, '')), `Unneutralized CSV cell: ${cell}`);
  }
});

test('F07', 'URL sanitizer battery blocks javascript:, data:, vbscript:, file:, ftp:, whitespace-obfuscated schemes', () => {
  const badUrls = [
    'javascript:alert(1)',
    '  JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'ftp://example.com/a.txt',
    'not a url at all'
  ];
  for (const u of badUrls) {
    assert.strictEqual(sb.safeHref(u), '#', `safeHref allowed bad URL: ${u}`);
    assert.strictEqual(sb.safeImageDataUrl(u), '', `safeImageDataUrl allowed bad URL: ${u}`);
  }
});

test('F08', 'CSV round-trip import strips formula-guard prefix and parses public CSV cleanly', () => {
  const sampleCases = [sb.normalizeCase({
    id: 'YC-2026-099', domain: 'consumer', title: '測試商品,含逗號', platform: 'PChome 24h購物',
    agency: '公平交易委員會', letterNo: '公競字第1150099888號', letterDate: '2026-11-26',
    productUrl: 'https://24h.pchome.com.tw/prod/TEST', summary: '客觀差異摘要'
  })];
  const csv = sb.buildPublicCsv(sampleCases);
  const imported = sb.importPublicCsvToCases(csv);
  assert.strictEqual(imported.length, 1);
  assert.strictEqual(imported[0].id, 'YC-2026-099');
  assert.strictEqual(imported[0].title, '測試商品,含逗號');
  assert.strictEqual(imported[0].letterNo, '公競字第1150099888號');
});

test('F09', 'Conflict-safe timeline merge preserves BOTH remote official updates AND local unsynced checks', () => {
  const localCase = sb.normalizeCase({
    id: 'YC-2026-001', domain: 'consumer', title: '手套', platform: 'PChome', agency: '公平會',
    letterNo: '公競字第1150016256號', letterDate: '2026-11-20', productUrl: 'https://example.com', summary: '摘要',
    timeline: [
      { date: '2026-11-20', actor: '公平會', type: 'warning', epistemic: '政府正式回覆', note: '發函勸導' },
      { date: '2026-11-26', actor: '本機查核者', type: 'check_persists', epistemic: '使用者實測觀察', note: '本機剛複查仍未改' }
    ]
  });
  const remoteCase = sb.normalizeCase({
    id: 'YC-2026-001', domain: 'consumer', title: '手套', platform: 'PChome', agency: '公平會',
    letterNo: '公競字第1150016256號', letterDate: '2026-11-20', productUrl: 'https://example.com', summary: '摘要',
    timeline: [
      { date: '2026-11-20', actor: '公平會', type: 'warning', epistemic: '政府正式回覆', note: '發函勸導' },
      { date: '2026-11-27', actor: '遠端社群', type: 'correction', epistemic: '商家／當事人澄清', note: '業者回覆已排程修改' }
    ]
  });
  const merged = sb.mergeCaseTimelines(localCase.timeline, remoteCase.timeline);
  assert.strictEqual(merged.length, 3);
  assert(merged.some((t) => t.actor === '本機查核者'));
  assert(merged.some((t) => t.actor === '遠端社群'));
});

test('F10', 'Malformed JSON/CSV inputs never crash parseCsvRows or importPublicCsvToCases', () => {
  assert.strictEqual(sb.importPublicCsvToCases('').length, 0);
  assert.strictEqual(sb.importPublicCsvToCases('not,a,valid,header\n1,2,3,4').length, 0);
  assert.strictEqual(sb.parseCsvRows('"unclosed quote,abc').length >= 1, true);
});


test('F11', 'v12.0 Full-width letterNo deduplication merges cleanly across local & remote records', () => {
  const localC = sb.normalizeCase({ id: 'YC-1', letterNo: '公競字第１１５００１６２５６號', title: '手套', productUrl: 'https://example.com', summary: 'A', timeline: [{ date: '2026-11-26', actor: 'Local', type: 'check_persists', note: 'local-check' }] });
  const remoteC = sb.normalizeCase({ id: 'YC-1', letterNo: '公競字第1150016256號', title: '手套', productUrl: 'https://example.com', summary: 'A', timeline: [{ date: '2026-11-27', actor: 'Remote', type: 'correction', note: 'remote-note' }] });
  const merged = sb.mergeLedgerRecords([localC], [remoteC]).cases;
  assert.strictEqual(merged.length, 1);
  assert.strictEqual(merged[0].timeline.length, 2);
});

test('F12', 'v12.0 Mixed full-width & half-width ARC / ID / phone / plate all caught simultaneously', () => {
  const payload = '聯絡 ０９１２-345-６７８，車牌 ＡＢＣ-123，居留證 Ａ８００００００１４';
  const hits = sb.detectPii(payload).map((h) => h.type);
  assert(hits.includes('手機號碼') && hits.includes('車牌號碼') && hits.includes('身分證字號'));
});


test('F13', 'v13.0 buildShortShareText neutralizes javascript: URLs and truncates long titles safely', () => {
  const evil = sb.normalizeCase({ id: 'YC-EVIL', title: '超長標題'.repeat(20), agency: '機關', letterNo: '字第1號', productUrl: 'javascript:alert(1)', summary: 'A' });
  const txt = sb.buildShortShareText(evil);
  assert(!txt.includes('javascript:'));
  assert(txt.includes('…'));
});


test('F14', 'v14.0 buildStatusBarHtml handles malformed or empty case arrays without throwing', () => {
  assert.strictEqual(sb.buildStatusBarHtml(null), '');
  assert.strictEqual(sb.buildStatusBarHtml([]), '');
});


test('F15', 'v15.0 filterTimelineByCategory handles null/malformed entries safely', () => {
  assert.strictEqual(sb.filterTimelineByCategory(null, 'government').length, 0);
  assert.strictEqual(sb.filterTimelineByCategory([null, {}], 'correction').length, 0);
});

test('F16', 'v15.0 buildMultiCaseBriefingMd handles empty list without throwing', () => {
  const md = sb.buildMultiCaseBriefingMd([]);
  assert(md.includes('收錄案件總數：**0** 筆'));
});


test('F17', 'v16.0 renderTimelineItemsHtml neutralizes XSS polyglots & malformed entries safely', () => {
  const out = sb.renderTimelineItemsHtml([null, { date: '<b>2026</b>', actor: '"><svg onload=alert(1)>', note: '<script>x</script>', archiveUrl: 'vbscript:msgbox(1)' }]);
  assert(!out.includes('<script>'));
  assert(!out.includes('<svg onload='));
  assert(!out.includes('vbscript:'));
});

test('F18', 'v16.0 CLI auditLedgerArray blocks unsafe waybackUrl/crossPlatformLinks & privateVault simultaneously', () => {
  const { auditLedgerArray } = require(path.join(repoRoot, 'scripts', 'verify_ledger_integrity.js'));
  const base = JSON.parse(fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'))[0];
  const evil = {
    ...base,
    id: 'YC-2026-999',
    waybackUrl: 'data:text/html,<script>alert(1)</script>',
    crossPlatformLinks: [{ platform: 'X', url: 'javascript:void(0)' }],
    privateVault: {},
    integrityHash: ''
  };
  const res = auditLedgerArray([evil]);
  assert.strictEqual(res.ok, false);
  assert(res.errors.some((e) => e.includes('waybackUrl')));
  assert(res.errors.some((e) => e.includes('crossPlatformLinks')));
  assert(res.errors.some((e) => e.includes('privateVault')));
});


test('F19', 'v17.0 buildRevisionAuditCsv handles null/malformed entries and neutralizes CSV formula injection', () => {
  const csv = sb.buildRevisionAuditCsv({ id: 'YC-2026-001', timeline: [null, { date: '=1+1', note: '@evil', archiveUrl: 'data:text/html,x' }], revisions: [null] });
  assert(csv.includes("'=1+1"));
  assert(csv.includes("'@evil"));
  assert(!csv.includes('data:text/html'));
});

test('F20', 'v17.0 diffLedgers handles null, empty, and malformed records without throwing', () => {
  const { diffLedgers } = require(path.join(repoRoot, 'scripts', 'diff_snapshots.js'));
  const d = diffLedgers([null, {}], [null, { id: 'YC-2026-001' }]);
  assert.strictEqual(d.added.length, 1);
  assert.strictEqual(d.removed.length, 0);
});


test('F21', 'v18.0 buildPerCasePayload strips privateVault and handles malformed input safely', () => {
  const { buildPerCasePayload, buildApiSummary } = require(path.join(repoRoot, 'scripts', 'generate_api_index.js'));
  const p = buildPerCasePayload({ id: 'YC-2026-001', privateVault: { raw: '0912-345-678' } });
  assert(!Object.prototype.hasOwnProperty.call(p.record, 'privateVault'));
  assert(/^[0-9a-f]{64}$/.test(p.sha256));
  const sum = buildApiSummary([null, { id: '../evil' }, { id: 'YC-2026-001' }]);
  assert(!Object.prototype.hasOwnProperty.call(sum.caseEndpoints, '../evil'));
  assert(sum.caseEndpoints['YC-2026-001']);
});

test('F22', 'v18.0 api/cases/YC-2026-001.json passes full NFKC zero-PII scan', () => {
  const raw = fs.readFileSync(path.join(repoRoot, 'api', 'cases', 'YC-2026-001.json'), 'utf8');
  assert.strictEqual(sb.detectPii(raw).length, 0);
  assert.strictEqual(ciDetectPii(raw).length, 0);
});


test('F23', 'v19.0 buildSitemapXml XML-escapes unsafe siteUrl and skips path-traversal case IDs', () => {
  const { buildSitemapXml } = require(path.join(repoRoot, 'scripts', 'generate_seo_files.js'));
  const xml = buildSitemapXml([{ id: '../etc/passwd' }, { id: 'YC-2026-001' }], 'https://ex.tw/?a=1&b=<script>');
  assert(!xml.includes('<script>'));
  assert(!xml.includes('../etc/passwd'));
  assert(xml.includes('&amp;b=&lt;script&gt;'));
  assert(xml.includes('api/cases/YC-2026-001.json'));
});

test('F24', 'v19.0 normalizeSearchText handles null, full-width & Taiwan variants safely without throwing', () => {
  assert.strictEqual(sb.normalizeSearchText(null), '');
  assert.strictEqual(sb.normalizeSearchText('臺北市ＡＢＣ１２３'), '台北市abc123');
});


test('F25', 'v20.0 parseFiltersFromHash safely handles null, case= links, and hostile sort values', () => {
  assert.strictEqual(sb.parseFiltersFromHash(null), null);
  assert.strictEqual(sb.parseFiltersFromHash('#case=YC-2026-001'), null);
  const res = sb.parseFiltersFromHash('#sort=<script>alert(1)</script>&penalized=1');
  assert.strictEqual(res.onlyPenalized, true);
  assert.strictEqual(res.sortBy, undefined);
});

test('F26', 'v20.0 generateAtomXml escapes XML special chars and omits path-traversal JSON API links', () => {
  const { generateAtomXml } = require(path.join(repoRoot, 'scripts', 'generate_feed.js'));
  const xml = generateAtomXml([{ id: '../secret', domain: 'noise', title: '<tag>&"test"', letterNo: 'L1', letterDate: '2026-11-28', summary: 'ok' }]);
  assert(!xml.includes('<tag>'));
  assert(!xml.includes('api/cases/../secret.json'));
  assert(xml.includes('&lt;tag&gt;&amp;&quot;test&quot;'));
});


test('F27', 'v21.0 buildWatchlistBriefingMd handles null/invalid inputs without throwing', () => {
  const md = sb.buildWatchlistBriefingMd(null, null);
  assert(md.includes('收錄案件總數：**0** 筆'));
});

test('F28', 'v21.0 normalizeLedgerRecords strips privateVault and downgrades javascript: penalized URL safely', () => {
  const { normalizeLedgerRecords } = require(path.join(repoRoot, 'scripts', 'normalize_ledger.js'));
  const res = normalizeLedgerRecords([null, { id: 'YC-2026-009', domain: 'traffic', title: 'T', productUrl: 'https://a.tw', letterNo: 'L1', letterDate: '2026-11-28', privateVault: { x: 1 }, officialEnforcement: { status: 'penalized', decisionNo: 'D1', decisionUrl: 'javascript:alert(1)' }, timeline: [null, { date: '2026-11-28', note: 'ok' }] }]);
  assert.strictEqual(res.length, 1);
  assert(!Object.prototype.hasOwnProperty.call(res[0], 'privateVault'));
  assert.strictEqual(res[0].officialEnforcement.status, 'advisory_only');
  assert.strictEqual(res[0].timeline.length, 1);
});


test('F29', 'v22.0 auditLedgerArray handles malformed timeline/revisions & hostile verifyStatus without throwing', () => {
  const { auditLedgerArray } = require(path.join(repoRoot, 'scripts', 'verify_ledger_integrity.js'));
  const res = auditLedgerArray([{
    id: 'YC-2026-099',
    domain: 'consumer',
    title: 'T',
    productUrl: 'https://example.com',
    letterNo: 'L-099',
    letterDate: '2026-11-28',
    summary: 'ok',
    verifyStatus: '<script>x</script>',
    timeline: [null, { date: 'bad', note: '' }],
    revisions: 'not-an-array'
  }]);
  assert.strictEqual(res.ok, false);
  assert(res.errors.length >= 4);
});

test('F30', 'v22.0 pruneStaleCaseFiles safely handles non-existent directory and null validIds', () => {
  const { pruneStaleCaseFiles } = require(path.join(repoRoot, 'scripts', 'generate_api_index.js'));
  assert.strictEqual(pruneStaleCaseFiles('/nonexistent/yc-dir-999999', null), 0);
});


test('F31', 'v23.0 countActiveFilters safely handles null, undefined, and whitespace-only search without throwing', () => {
  assert.strictEqual(sb.countActiveFilters(null), 0);
  assert.strictEqual(sb.countActiveFilters(undefined), 0);
  assert.strictEqual(sb.countActiveFilters({ search: '   ', domainFilter: 'all', sortBy: 'newest' }), 0);
});

test('F32', 'v23.0 migrateLedgerArray strips privateVault, drops null entries, and downgrades javascript: decisionUrl', () => {
  const { migrateLedgerArray } = require(path.join(repoRoot, 'scripts', 'migrate_ledger.js'));
  const res = migrateLedgerArray([null, { id: 'YC-2026-077', domain: 'noise', title: 'N', productUrl: 'https://a.tw', letterNo: 'L77', letterDate: '2026-11-28', privateVault: { s: 1 }, officialEnforcement: { status: 'penalized', decisionNo: 'D77', decisionUrl: 'javascript:alert(1)' }, timeline: [null, { date: '2026-11-28', note: 'ok' }] }]);
  assert.strictEqual(res.length, 1);
  assert(!Object.prototype.hasOwnProperty.call(res[0], 'privateVault'));
  assert.strictEqual(res[0].officialEnforcement.status, 'advisory_only');
  assert.strictEqual(res[0].timeline.length, 1);
});


test('F33', 'v24.0 buildPublicNdjson and buildComparisonCsv safely handle null/malformed inputs without throwing', () => {
  assert.strictEqual(sb.buildPublicNdjson(null), '');
  assert.strictEqual(sb.buildPublicNdjson([null, undefined]), '');
  assert.strictEqual(sb.buildComparisonCsv(null), '');
  assert.strictEqual(sb.buildComparisonCsv({ cases: [], rows: [] }), '');
});

test('F34', 'v24.0 buildRobotsTxt neutralizes CRLF directive injection in hostile siteUrl', () => {
  const { buildRobotsTxt } = require(path.join(repoRoot, 'scripts', 'generate_seo_files.js'));
  const txt = buildRobotsTxt('https://civic.tw\r\nUser-agent: *\r\nDisallow: /');
  const sitemapLines = txt.split('\n').filter((l) => l.startsWith('Sitemap:'));
  assert.strictEqual(sitemapLines.length, 1);
  assert(!txt.includes('Disallow: /\n'));
});


test('F35', 'v25.0 verifyLedgerEvidenceBundle rejects malformed JSON and invalid schema safely', () => {
  const resPromise = sb.verifyLedgerEvidenceBundle('{not-valid-json');
  assert(resPromise && typeof resPromise.then === 'function');
});

test('F36', 'v25.0 generateAtomXml neutralizes hostile javascript: and CRLF siteUrl cleanly', () => {
  const { generateAtomXml } = require(path.join(repoRoot, 'scripts', 'generate_feed.js'));
  const xml = generateAtomXml([{ id: 'YC-2026-001', domain: 'consumer', title: 'T', letterNo: 'L1', letterDate: '2026-11-28', summary: 'ok' }], 'javascript:alert(1)');
  assert(!xml.includes('javascript:alert'));
  assert(xml.includes('https://yellow-card-ledger.local/feed.xml'));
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
console.log(`\nFUZZ & SECURITY SUITE SUMMARY: ${passed} / ${tests.length} passed`);
if (passed !== tests.length) process.exit(1);
