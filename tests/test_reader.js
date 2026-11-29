'use strict';
// 新版首頁（index.html 簡化閱讀版）的純函式測試
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
assert(m, '找不到 index.html 主程式');
const sb = { console, Date, Math, JSON, Array, Object, String, Number, Boolean, RegExp, URL };
vm.createContext(sb);
vm.runInContext(m[1], sb);
const ledger = JSON.parse(fs.readFileSync(path.join(root, 'public_ledger.json'), 'utf8'));
const { auditHtmlSecurity } = require(path.join(root, 'scripts', 'audit_html_security.js'));

let pass = 0, fail = 0;
function test(id, name, fn) {
  try { fn(); pass++; console.log(`PASS ${id} ${name}`); }
  catch (e) { fail++; console.log(`FAIL ${id} ${name}: ${e.message}`); }
}
const tl = (...ev) => ev.map(([date, type]) => ({ date, type, epistemic: '使用者實測觀察', note: '' }));

test('R01', '首頁零外部 JS、嚴格 CSP、無內聯事件，通過 HTML 安全稽核', () => {
  const r = auditHtmlSecurity(html);
  assert.strictEqual(r.ok, true, r.errors.join('; '));
  assert(html.includes("connect-src 'self'"));
  assert(!/fonts\.googleapis|https:\/\/cdn/.test(html), '不得載入外部字型或 CDN');
});

test('R02', '狀態以最新一次查看為準，同日結果相反時標為不一致', () => {
  assert.strictEqual(sb.deriveStatus({ timeline: tl(['2026-01-01', 'check_persists'], ['2026-02-01', 'check_modified']) }), 'modified');
  assert.strictEqual(sb.deriveStatus({ timeline: tl(['2026-02-01', 'check_modified'], ['2026-01-01', 'check_persists']) }), 'modified');
  assert.strictEqual(sb.deriveStatus({ timeline: tl(['2026-02-01', 'check_modified'], ['2026-02-01', 'check_persists']) }), 'contested');
  assert.strictEqual(sb.deriveStatus({ verifyStatus: 'persists', timeline: [] }), 'persists');
  assert.strictEqual(sb.deriveStatus({ verifyStatus: 'bogus' }), 'unchecked');
  assert.strictEqual(sb.deriveStatus(ledger[0]), 'persists');
});

test('R03', '超過 30 天沒人查看的判斷', () => {
  const c = { lastCheckedDate: '2026-01-01' };
  assert.strictEqual(sb.isStale(c, '2026-01-31'), false);
  assert.strictEqual(sb.isStale(c, '2026-02-01'), true);
  assert.strictEqual(sb.isStale({}, '2026-02-01'), true);
});

test('R04', '搜尋不分全半形、臺台、大小寫，多個關鍵字須全部符合', () => {
  const items = sb.prepareCases(ledger, '2026-11-29');
  assert.strictEqual(sb.filterCases(items, { domain: 'all', q: 'ＰＣＨＯＭＥ 乳膠' }).length, 1);
  assert.strictEqual(sb.filterCases(items, { domain: 'all', q: '公競字第1150016256號' }).length, 1);
  assert.strictEqual(sb.filterCases(items, { domain: 'all', q: '乳膠 不存在的字' }).length, 0);
  assert.strictEqual(sb.normText('臺北 ＡＢＣ'), '台北 abc');
  assert.strictEqual(sb.filterCases(items, { domain: 'traffic', q: '' }).length, 0);
  assert.strictEqual(sb.filterCases(items, { domain: 'all', outcome: 'persists' }).length, 1);
});

test('R05', '500 件時篩選與排序在 200ms 內完成，排序穩定', () => {
  const big = [];
  for (let i = 0; i < 500; i++) {
    const d = `2026-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`;
    big.push({ id: `YC-2026-${String(i).padStart(3, '0')}`, domain: ['consumer', 'traffic', 'noise'][i % 3], title: `示意 ${i}`, agency: `機關${i % 7}`, letterDate: d, timeline: tl([d, i % 4 ? 'check_persists' : 'check_modified']) });
  }
  const t0 = Date.now();
  const items = sb.prepareCases(big, '2026-12-31');
  const r = sb.sortCases(sb.filterCases(items, { domain: 'all', q: '示意' }), 'recent');
  assert(Date.now() - t0 < 200, 'too slow');
  assert.strictEqual(r.length, 500);
  for (let i = 1; i < r.length; i++) assert(r[i - 1].lastActivity >= r[i].lastActivity);
  const longest = sb.sortCases(items, 'longest');
  assert.strictEqual(longest[0].status, 'persists');
  const n = sb.countOutcomes(items);
  assert.strictEqual(n.persists + n.changed, 500);
});

test('R06', 'CSV 防公式注入、正確跳脫引號、含 BOM', () => {
  assert.strictEqual(sb.csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.strictEqual(sb.csvCell('-1'), '"\'-1"');
  assert.strictEqual(sb.csvCell('正常'), '"正常"');
  const csv = sb.toCsv(sb.prepareCases(ledger, '2026-11-29'));
  assert(csv.startsWith('﻿"案件編號"'));
  assert(csv.includes('"YC-2026-001"'));
});

test('R07', '只接受 http(s) 外部連結；民國日期換算', () => {
  assert.strictEqual(sb.safeUrl('javascript:alert(1)'), '');
  assert.strictEqual(sb.safeUrl('data:text/html,x'), '');
  assert(sb.safeUrl('https://24h.pchome.com.tw/prod/X').startsWith('https://'));
  assert.strictEqual(sb.rocDate('2026-11-20'), '115 年 11 月 20 日');
});

test('R08', '時間軸來源分層：政府回覆、政府處分、民眾查看、商家澄清', () => {
  assert.strictEqual(sb.layerOf({ type: 'warning', epistemic: '政府正式回覆' }).label, '政府回覆');
  assert.strictEqual(sb.layerOf({ type: 'enforcement', epistemic: '政府正式處分' }).label, '政府處分');
  assert.strictEqual(sb.layerOf({ type: 'check_persists', epistemic: '使用者實測觀察' }).label, '民眾查看');
  assert.strictEqual(sb.layerOf({ type: 'correction', epistemic: '商家／當事人澄清' }).label, '商家澄清');
});

test('R09', '首頁連到投稿、工具、關於頁，且 Service Worker 快取工具頁', () => {
  assert(html.includes('href="./submit.html"') && html.includes('href="./tools.html"') && html.includes('href="#about"'));
  assert(fs.readFileSync(path.join(root, 'sw.js'), 'utf8').includes("'./tools.html'"));
});

console.log(`\nReader tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
