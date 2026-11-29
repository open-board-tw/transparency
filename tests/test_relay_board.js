const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const { webcrypto } = require('crypto');

const htmlPath = 'tools.html';
const html = fs.readFileSync(htmlPath, 'utf8');
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
assert(scriptMatch, 'Could not extract main <script> block from HTML');

const sandbox = {
  console, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, RegExp, Uint8Array, TextEncoder, TextDecoder, Buffer, btoa, atob, encodeURIComponent, decodeURIComponent, URL, URLSearchParams,
  crypto: webcrypto
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(scriptMatch[1], sandbox);

const results = [];
function runTest(name, fn) {
  try {
    fn();
    results.push({ name, status: 'PASS' });
  } catch (err) {
    results.push({ name, status: 'FAIL', error: err.message });
  }
}

const initialCases = vm.runInContext('INITIAL_CASES', sandbox);

runTest('T01: 解析真實公平會回函（文號、民國日期、機關、平台、商品、去稱謂）', () => {
  const sample = `吳君您好：\n一、您115年11月15日電子郵件收悉。\n二、您反映PChome 24h購物網站銷售百研加長乳膠防滑家事手套商品疑涉廣告不實一事...本會業以115年11月20日公競字第1150016256號書函請PChome 24h購物網站...`;
  const r = sandbox.parseOfficialReply(sample);
  assert.strictEqual(r.letterNo, '公競字第1150016256號');
  assert.strictEqual(r.letterDate, '2026-11-20');
  assert.strictEqual(r.agency, '公平交易委員會');
  assert.strictEqual(r.domain, 'consumer');
  assert(!r.excerpt.includes('吳君您好'));
});

runTest('T02: 拒絕無效民國日期（115年02月30日）並保留警告', () => {
  const r = sandbox.parseOfficialReply('本會於115年02月30日公競字第1150099999號書函通知');
  assert.strictEqual(r.letterDate, undefined);
  assert(r.warnings.some((w) => w.includes('無效日期')));
});

runTest('T03: 無法解析之純文字保留原文摘要並回報警告', () => {
  const raw = '這是一段沒有公文字號或日期的純文字。';
  const r = sandbox.parseOfficialReply(raw);
  assert.strictEqual(r.letterNo, undefined);
  assert.strictEqual(r.excerpt, raw);
  assert(r.warnings.length > 0);
});

runTest('T04: 細粒度個資偵測並保留機關公開電話 02-23517588', () => {
  const text = '吳君您好：住新北市金山區中山路100號3樓，手機0912-345-678，信箱test@example.com，證號A123456789，承辦人：楊大明，機關電話02-23517588';
  const types = sandbox.detectPii(text).map((f) => f.type);
  ['手機號碼', '電子郵件', '身分證字號', '疑似地址', '收件人稱謂', '承辦人姓名'].forEach((t) => assert(types.includes(t)));
  assert(!types.includes('市話號碼'));
  const redacted = sandbox.redactPii(text);
  assert(redacted.includes('02-23517588'));
  assert(!redacted.includes('0912-345-678'));
});

runTest('T05: 車牌號碼偵測與遮蔽（ABC-1234 / 1234-AB），且不誤傷案件代碼 YC-2026-001', () => {
  const text = '案件 YC-2026-001 現場見到車牌 ABC-1234 與 5678-XY 長期停放紅線。';
  const types = sandbox.detectPii(text).map((f) => f.type);
  assert(types.includes('車牌號碼'));
  const redacted = sandbox.redactPii(text);
  assert(!redacted.includes('ABC-1234'));
  assert(!redacted.includes('5678-XY'));
  assert(redacted.includes('YC-2026-001'));
});

runTest('T06: 中立性檢查攔截勸導與陳情案件之違法定罪字眼', () => {
  assert(sandbox.checkNeutralityIssues('業者違法詐欺', '行政勸導（無明定改正期限）').length > 0);
  assert(sandbox.checkNeutralityIssues('黑心噪音犯罪', '陳情派案／稽查回覆').length > 0);
  assert.strictEqual(sandbox.checkNeutralityIssues('實測仍有低頻嗡鳴聲', '陳情派案／稽查回覆').length, 0);
});

runTest('T07: 矛盾實測自動標記為 contested', () => {
  const c = sandbox.normalizeCase({
    id: 'YC-T-1', title: '測試', productUrl: 'https://example.com', letterNo: '公競字第1150000001號', letterDate: '2026-11-20', verifyStatus: 'modified',
    timeline: [
      { date: '2026-11-25', actor: 'B君', type: 'check_persists', note: '仍在' },
      { date: '2026-11-28', actor: 'C君', type: 'check_modified', note: '已改' }
    ]
  });
  assert.strictEqual(sandbox.deriveVerificationSummary(c).effectiveStatus, 'contested');
});

runTest('T08: 下架狀態 delisted 正確覆寫呈現', () => {
  const c = sandbox.normalizeCase({
    id: 'YC-T-2', title: '測試', productUrl: 'https://example.com', letterNo: '公競字第1150000002號', letterDate: '2026-11-20', verifyStatus: 'delisted',
    timeline: [{ date: '2026-11-25', actor: 'B君', type: 'check_delisted', note: '已下架' }]
  });
  assert.strictEqual(sandbox.deriveVerificationSummary(c).effectiveStatus, 'delisted');
});

runTest('T09: 交通違停領域接力陳情文生成（含道交條例第7條之1 110 提醒）', () => {
  const tc = sandbox.normalizeCase({
    id: 'YC-T-3', domain: 'traffic', title: '中山路與文化巷口紅線常態違停', platform: '新北市金山區中山路',
    sku: '每日 18:00-21:00', productUrl: 'https://168.motc.gov.tw/', agency: '地方警察局／交通局（110／1999）',
    letterNo: '1999-20261120-001', letterDate: '2026-11-20', summary: '紅線區段常態停放'
  });
  const letter = sandbox.buildDomainRelayLetter(tc, '2026-11-25', '今日 19:00 仍有車輛停放', []);
  assert(letter.includes('道路交通管理處罰條例'));
  assert(letter.includes('110'));
  assert(letter.includes('1999-20261120-001'));
});

runTest('T10: 環境噪音公害領域接力陳情文生成（含噪音管制法）', () => {
  const nc = sandbox.normalizeCase({
    id: 'YC-T-4', domain: 'noise', title: '夜間冷卻水塔低頻噪音', platform: '台北市大安區○○路',
    sku: '23:00-03:00', productUrl: 'https://ww3.moenv.gov.tw/', agency: '環境部／地方環保局',
    letterNo: 'EPB-1151120-888', letterDate: '2026-11-20', summary: '夜間持續低頻聲響'
  });
  const letter = sandbox.buildDomainRelayLetter(nc, '2026-11-25', '夜間 23:30 仍持續作響', []);
  assert(letter.includes('噪音管制法'));
  assert(letter.includes('EPB-1151120-888'));
});

runTest('T11: 解析環保局公害陳情回函自動辨識為 noise 領域與環保局', () => {
  const r = sandbox.parseOfficialReply('環保局回覆：有關陳情案號：EPB115112001 噪音管制稽查案，115年11月21日已派員稽查。');
  assert.strictEqual(r.domain, 'noise');
  assert.strictEqual(r.agency, '環境部／地方環保局');
  assert.strictEqual(r.letterNo, 'EPB115112001');
  assert.strictEqual(r.letterDate, '2026-11-21');
});

runTest('T12: GitHub Issue 預填連結生成與無效倉儲格式拒絕', () => {
  const norm = sandbox.normalizeCase(initialCases[0]);
  const url = sandbox.buildGitHubIssueUrl('civic-tw/yellow-card-ledger', norm);
  assert(url && url.startsWith('https://github.com/civic-tw/yellow-card-ledger/issues/new?'));
  assert(url.includes('labels=consumer'));
  assert.strictEqual(sandbox.buildGitHubIssueUrl('invalid slug with spaces', norm), null);
});

runTest('T13: Markdown 匯出包含領域標籤、雜湊、原網址、Wayback 與語意標籤', () => {
  const norm = sandbox.normalizeCase(initialCases[0]);
  const md = sandbox.buildCaseMarkdown(norm);
  assert(md.includes('[消費行政勸導]'));
  assert(md.includes(norm.integrityHash));
  assert(md.includes(norm.productUrl));
  assert(md.includes('web.archive.org'));
});

runTest('T14: 竄改核心欄位時完整性雜湊值會改變', () => {
  const c1 = sandbox.normalizeCase(initialCases[0]);
  const c2 = sandbox.normalizeCase({ ...initialCases[0], letterNo: '公競字第9999999999號' });
  assert.notStrictEqual(c1.integrityHash, c2.integrityHash);
});

runTest('T15: 頁面明確標示「非政府官方網站」免責聲明', () => {
  assert(html.includes('非政府官方網站'));
});

runTest('T16: 內建初始資料僅含 1 筆可追溯真實案件，無虛構假資料', () => {
  assert.strictEqual(initialCases.length, 1);
  assert.strictEqual(initialCases[0].letterNo, '公競字第1150016256號');
});


runTest('T17: Canvas 馬賽克演算法 applyMosaicToImageData 不可逆像素平均運算', () => {
  const w = 8, h = 8;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      data[idx] = x < 4 ? 255 : 0;
      data[idx + 1] = 0;
      data[idx + 2] = x < 4 ? 0 : 255;
      data[idx + 3] = 255;
    }
  }
  const out = sandbox.applyMosaicToImageData({ width: w, height: h, data }, 0, 0, 8, 8, 8);
  assert.strictEqual(out.data[0], 128);
  assert.strictEqual(out.data[2], 128);
  assert.strictEqual(out.data[(0 * w + 7) * 4], 128);
});

runTest('T18: mergeLedgerRecords 正確合併遠端公開檔、去重並保留本機草稿', () => {
  const local = [sandbox.normalizeCase(initialCases[0])];
  const remote = [
    { ...initialCases[0], timeline: [...initialCases[0].timeline, { date: '2026-12-01', actor: '遠端查核', type: 'check_persists', note: '遠端新增紀錄' }] },
    { id: 'YC-2026-002', domain: 'noise', title: '遠端噪音公害案', platform: '大安區', productUrl: 'https://ww3.moenv.gov.tw/', agency: '環境部／地方環保局', letterNo: 'EPB-1151201', letterDate: '2026-12-01', summary: '遠端同步測試' }
  ];
  const res = sandbox.mergeLedgerRecords(local, remote);
  assert.strictEqual(res.added, 1);
  assert.strictEqual(res.updated, 1);
  assert.strictEqual(res.cases.length, 2);
  assert(res.cases[0].timeline.some((t) => t.note === '遠端新增紀錄'));
});

runTest('T19: isSafePublicHttpsUrl 允許公開 https 並阻擋 http／localhost／私網 IP', () => {
  assert.strictEqual(sandbox.isSafePublicHttpsUrl('https://civic-tw.github.io/ledger/public_ledger.json'), true);
  assert.strictEqual(sandbox.isSafePublicHttpsUrl('http://example.com/public.json'), false);
  assert.strictEqual(sandbox.isSafePublicHttpsUrl('https://localhost/public.json'), false);
  assert.strictEqual(sandbox.isSafePublicHttpsUrl('https://192.168.1.10/public.json'), false);
  assert.strictEqual(sandbox.isSafePublicHttpsUrl('https://10.0.0.5/public.json'), false);
});

runTest('T20: HTML 包含圖片馬賽克編輯器與遠端同步控制項', () => {
  assert(html.includes('id="modal-redact-img"'));
  assert(html.includes('id="redact-canvas"'));
  assert(html.includes('id="input-remote-url"'));
  assert(html.includes('id="btn-sync-remote"'));
});


runTest('T21: 商家／當事人更正澄清機制存在於介面與收錄原則中', () => {
  assert(html.includes('value="correction"'));
  assert(html.includes('商家與當事人更正／澄清機制'));
});

runTest('T22: buildPublicCsv 含 UTF-8 BOM 且輸出正確欄位', () => {
  const csv = sandbox.buildPublicCsv([sandbox.normalizeCase(initialCases[0])]);
  assert(csv.startsWith('\uFEFF'));
  assert(csv.includes('公競字第1150016256號'));
  assert(csv.includes('消費行政勸導'));
});

runTest('T23: CSV 公式注入防禦（中和 =CMD、+SUM、-1、@SUM 前綴）', () => {
  assert.strictEqual(sandbox.csvSafeCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.strictEqual(sandbox.csvSafeCell('+1+1'), "'+1+1");
  assert.strictEqual(sandbox.csvSafeCell('-100'), "'-100");
  assert.strictEqual(sandbox.csvSafeCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.strictEqual(sandbox.csvSafeCell('正常文字,含逗號'), '"正常文字,含逗號"');
});

runTest('T24: estimateStorageUsage 準確估算公開與私密儲存配額與預警旗標', () => {
  const u1 = sandbox.estimateStorageUsage([sandbox.normalizeCase(initialCases[0])], {});
  assert(u1.totalKB > 0 && u1.nearLimit === false);
  const bigStr = 'x'.repeat(4 * 1024 * 1024);
  const u2 = sandbox.estimateStorageUsage([{ big: bigStr }], {});
  assert.strictEqual(u2.nearLimit, true);
});

runTest('T25: 頁面包含 CSV 匯出按鈕與本機配額監控條', () => {
  assert(html.includes('id="btn-export-csv"'));
  assert(html.includes('id="storage-quota-bar"'));
});

async function runAsyncTest(name, fn) {
  try {
    await fn();
    results.push({ name, status: 'PASS' });
  } catch (err) {
    results.push({ name, status: 'FAIL', error: err.message });
  }
}

(async () => {
  await runAsyncTest('T26: Web Crypto AES-256-GCM 私密檔案庫加密與解密往返一致', async () => {
    const sampleVault = { 'YC-2026-001': { rawEmail: '吳君您好，手機 0912-345-678，案號 1151115006' } };
    const env = await sandbox.encryptPrivateVault(sampleVault, 'StrongPass!2026');
    assert.strictEqual(env.format, 'yc-private-vault-v1');
    assert.strictEqual(env.cipher, 'AES-256-GCM');
    const restored = await sandbox.decryptPrivateVault(env, 'StrongPass!2026');
    assert.deepStrictEqual(restored, sampleVault);
  });

  await runAsyncTest('T27: 錯誤口令或竄改密文／IV 時 AES-GCM 必拒絕解密', async () => {
    const env = await sandbox.encryptPrivateVault({ secret: 'top-secret' }, 'CorrectHorse99');
    let wrongPwFailed = false;
    try { await sandbox.decryptPrivateVault(env, 'WrongPassword99'); } catch (e) { wrongPwFailed = true; }
    assert.strictEqual(wrongPwFailed, true);

    const tampered = { ...env, ciphertext: env.ciphertext.slice(0, -4) + 'AAAA' };
    let tamperFailed = false;
    try { await sandbox.decryptPrivateVault(tampered, 'CorrectHorse99'); } catch (e) { tamperFailed = true; }
    assert.strictEqual(tamperFailed, true);
  });

  await runAsyncTest('T28: 加密封裝檔不含任何明文個資字樣且拒絕過短口令', async () => {
    const env = await sandbox.encryptPrivateVault({ note: '王小明 0988-777-666 A123456789' }, 'LongEnoughPass8');
    const serialized = JSON.stringify(env);
    assert(!serialized.includes('王小明'));
    assert(!serialized.includes('0988-777-666'));
    assert(!serialized.includes('A123456789'));
    let shortRejected = false;
    try { await sandbox.encryptPrivateVault({ a: 1 }, '1234567'); } catch (e) { shortRejected = true; }
    assert.strictEqual(shortRejected, true);
  });

  runTest('T29: validateOfficialEnforcement 拒絕無字號或非 https 之正式處分宣稱', () => {
    const bad1 = sandbox.validateOfficialEnforcement({ status: 'penalized', decisionNo: '', decisionUrl: 'https://www.ftc.gov.tw/a' });
    assert.strictEqual(bad1.ok, false);
    const bad2 = sandbox.validateOfficialEnforcement({ status: 'penalized', decisionNo: '公處字第115001號', decisionUrl: 'http://insecure.gov.tw/a' });
    assert.strictEqual(bad2.ok, false);
    const ok1 = sandbox.validateOfficialEnforcement({ status: 'penalized', decisionNo: '公處字第115001號', decisionUrl: 'https://www.ftc.gov.tw/internet/enterprise/decision/decisionList.aspx' });
    assert.strictEqual(ok1.ok, true);
    assert.strictEqual(ok1.value.status, 'penalized');
  });

  runTest('T30: 頁面包含加密私密備份控制項與官方處分查詢入口', () => {
    assert(html.includes('id="vault-crypto-card"'));
    assert(html.includes('id="btn-export-encrypted-vault"'));
    assert(html.includes('id="input-import-encrypted-vault"'));
    assert(html.includes('https://www.ftc.gov.tw/internet/enterprise/decision/decisionList.aspx'));
  });

  runTest('T31: applyOfficialEnforcementUpdate 正確升級正式處分、寫入時間軸與修訂軌跡並重算雜湊', () => {
    const base = sandbox.normalizeCase(initialCases[0]);
    const res = sandbox.applyOfficialEnforcementUpdate(
      base,
      {
        decisionNo: '公處字第115000099號',
        decisionDate: '2026-11-26',
        decisionUrl: 'https://www.ftc.gov.tw/internet/enterprise/decision/decisionList.aspx',
        summary: '公平會認定標示不實並處罰鍰。'
      },
      '匿名查核者',
      '2026-11-26'
    );
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.updated.officialEnforcement.status, 'penalized');
    assert.strictEqual(res.updated.officialEnforcement.decisionNo, '公處字第115000099號');
    assert.strictEqual(res.updated.revisions.length, base.revisions.length + 1);
    assert.strictEqual(res.updated.timeline[res.updated.timeline.length - 1].type, 'enforcement');
    assert.strictEqual(res.updated.timeline[res.updated.timeline.length - 1].epistemic, '政府正式處分');
  });

  runTest('T32: applyOfficialEnforcementUpdate 拒絕缺字號、非 https 網址與含個資摘錄且不汙染原物件', () => {
    const base = sandbox.normalizeCase(initialCases[0]);
    const bad1 = sandbox.applyOfficialEnforcementUpdate(base, { decisionNo: '', decisionUrl: 'https://www.ftc.gov.tw/' }, 'A', '2026-11-26');
    assert.strictEqual(bad1.ok, false);
    const bad2 = sandbox.applyOfficialEnforcementUpdate(base, { decisionNo: '公處字第1號', decisionUrl: 'javascript:alert(1)' }, 'A', '2026-11-26');
    assert.strictEqual(bad2.ok, false);
    const bad3 = sandbox.applyOfficialEnforcementUpdate(base, { decisionNo: '公處字第1號', decisionUrl: 'https://www.ftc.gov.tw/', summary: '承辦人電話 0912-345-678' }, 'A', '2026-11-26');
    assert.strictEqual(bad3.ok, false);
    assert.strictEqual(base.officialEnforcement.status, 'advisory_only');
  });

  runTest('T33: 頁面包含零 CDN 離線備援樣式與執行期偵測啟動腳本', () => {
    assert(html.includes('id="offline-fallback-css"'));
    assert(html.includes('html.offline-fallback'));
    assert(html.includes('activateOfflineCssFallbackIfNeeded'));
  });

  runTest('T34: 詳情視窗包含補登官方正式處分書互動表單與專屬時間軸標記', () => {
    assert(html.includes('id="form-official-enforcement"'));
    assert(html.includes('id="enf-decision-no"'));
    assert(html.includes("t.type === 'enforcement'"));
  });

  runTest('T35: buildPublicCsv 輸出正式處分欄位並中和處分書字號潛在公式注入', () => {
    const base = sandbox.normalizeCase(initialCases[0]);
    base.officialEnforcement = { status: 'penalized', decisionNo: '=CMD|calc', decisionDate: '2026-11-26', decisionUrl: 'https://www.ftc.gov.tw/', summary: '' };
    const csv = sandbox.buildPublicCsv([base]);
    assert(csv.includes('penalized'));
    assert(csv.includes("'=CMD|calc"));
  });

  runTest('T36: buildAggregateStats 跨領域、平台、機關與處分統計數學守恆一致', () => {
    const c1 = sandbox.normalizeCase(initialCases[0]);
    const c2 = sandbox.normalizeCase({
      id: 'YC-2026-002', domain: 'traffic', title: '紅線違停熱點', platform: '忠孝東路四段',
      agency: '臺北市政府警察局', letterNo: '警字第1號', letterDate: '2026-11-26',
      productUrl: 'https://168.motc.gov.tw/', summary: '實測仍在', verifyStatus: 'persists',
      officialEnforcement: { status: 'penalized', decisionNo: '罰字第1號', decisionDate: '2026-11-26', decisionUrl: 'https://168.motc.gov.tw/', summary: '' }
    });
    const c3 = sandbox.normalizeCase({
      id: 'YC-2026-003', domain: 'noise', title: '冷氣低頻噪音', platform: '忠孝東路四段',
      agency: '臺北市政府環保局', letterNo: '環字第2號', letterDate: '2026-11-26',
      productUrl: 'https://ww3.moenv.gov.tw/', summary: '已改善', verifyStatus: 'modified'
    });
    const stats = sandbox.buildAggregateStats([c1, c2, c3]);
    assert.strictEqual(stats.totalCases, 3);
    const statusSum = Object.values(stats.byStatus).reduce((a, b) => a + b, 0);
    const domainSum = stats.byDomain.reduce((a, r) => a + r.total, 0);
    const platformSum = stats.byPlatform.reduce((a, r) => a + r.total, 0);
    assert.strictEqual(statusSum, 3);
    assert.strictEqual(domainSum, 3);
    assert.strictEqual(platformSum, 3);
    assert.strictEqual(stats.byEnforcement.penalized, 1);
    assert.strictEqual(stats.byEnforcement.advisory_only, 2);
  });

  runTest('T37: buildStatsCsv 含 UTF-8 BOM、防公式注入且零個資洩漏', () => {
    const evil = sandbox.normalizeCase({
      id: 'YC-2026-009', domain: 'consumer', title: '測試品', platform: '=HYPERLINK("http://evil")',
      agency: '+SUM(1,2)', letterNo: '字第9號', letterDate: '2026-11-26',
      productUrl: 'https://example.com/', summary: '客觀摘要'
    });
    const csv = sandbox.buildStatsCsv(sandbox.buildAggregateStats([evil]));
    assert(csv.startsWith('\uFEFF'));
    assert(csv.includes("'=HYPERLINK("));
    assert(csv.includes("'+SUM(1,2)"));
    assert(!csv.includes('privateVault'));
  });

  runTest('T38: buildStatsJson 含中立免責聲明且為合法 JSON', () => {
    const raw = sandbox.buildStatsJson(sandbox.buildAggregateStats([sandbox.normalizeCase(initialCases[0])]));
    const parsed = JSON.parse(raw);
    assert(parsed.disclaimer.includes('不構成主管機關違法或裁罰認定'));
    assert.strictEqual(parsed.totalCases, 1);
  });

  runTest('T39: 零 CDN 生產建置驗證（已移除 cdn.tailwindcss.com、內嵌預編譯樣式與 PWA 註冊）', () => {
    assert(!html.includes('cdn.tailwindcss.com'));
    assert(html.includes('id="compiled-tailwind-css"'));
    assert(html.includes('rel="manifest"'));
    assert(html.includes('registerPwaServiceWorker'));
  });

  runTest('T40: 熱點統計面板包含 CSV 與 JSON 客觀統計匯出按鈕', () => {
    assert(html.includes('id="btn-export-stats-csv"'));
    assert(html.includes('id="btn-export-stats-json"'));
  });

  runTest('T41: safeImageDataUrl 允許合法 data:image 與 https 並攔截 XSS 屬性跳脫', () => {
    assert.strictEqual(sandbox.safeImageDataUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
    assert.strictEqual(sandbox.safeImageDataUrl('https://example.com/a.png'), 'https://example.com/a.png');
    assert.strictEqual(sandbox.safeImageDataUrl('" onerror="alert(1)'), '');
    assert.strictEqual(sandbox.safeImageDataUrl('javascript:alert(1)'), '');
    assert.strictEqual(sandbox.safeImageDataUrl('data:text/html;base64,PHNjcmlwdD4='), '');
  });

  runTest('T42: safeHref 允許 http/https 並中和 javascript: 與 data: 協定', () => {
    assert.strictEqual(sandbox.safeHref('https://24h.pchome.com.tw/prod/DAAC1P-A900IY4J5'), 'https://24h.pchome.com.tw/prod/DAAC1P-A900IY4J5');
    assert.strictEqual(sandbox.safeHref('javascript:alert(1)'), '#');
    assert.strictEqual(sandbox.safeHref('data:text/html,hi'), '#');
  });

  runTest('T43: buildCitationBlock 嚴格呈現行政勸導與正式處分法律分層並附雜湊', () => {
    const c1 = sandbox.normalizeCase(initialCases[0]);
    const cite1 = sandbox.buildCitationBlock(c1);
    assert(cite1.includes('YC-2026-001'));
    assert(cite1.includes('非主管機關違法或裁罰認定'));
    assert(cite1.includes(c1.integrityHash));

    const c2 = { ...c1, officialEnforcement: { status: 'penalized', decisionNo: '公處字第115000012號', decisionDate: '2026-11-26', decisionUrl: 'https://www.ftc.gov.tw/', summary: '' } };
    const cite2 = sandbox.buildCitationBlock(c2);
    assert(cite2.includes('已查核正式處分（公處字第115000012號'));
  });

  runTest('T44: 多維度篩選 URL Hash 編解碼往返一致且不干擾單案 #case= 連結', () => {
    const hash = sandbox.serializeFiltersToHash({ domain: 'traffic', status: 'persists', search: '忠孝東路', onlyWatched: true });
    const parsed = sandbox.parseFiltersFromHash(hash);
    assert.strictEqual(parsed.domain, 'traffic');
    assert.strictEqual(parsed.status, 'persists');
    assert.strictEqual(parsed.search, '忠孝東路');
    assert.strictEqual(parsed.onlyWatched, true);
    assert.strictEqual(sandbox.parseFiltersFromHash('#case=YC-2026-001'), null);
  });

  runTest('T45: toggleWatchId 切換本機關注清單且不汙染原陣列', () => {
    const orig = ['YC-2026-001'];
    const added = sandbox.toggleWatchId(orig, 'YC-2026-002');
    assert.deepStrictEqual(orig, ['YC-2026-001']);
    assert.deepStrictEqual(added, ['YC-2026-001', 'YC-2026-002']);
    const removed = sandbox.toggleWatchId(added, 'YC-2026-001');
    assert.deepStrictEqual(removed, ['YC-2026-002']);
  });

  runTest('T46: 全部 8 個 Modal 皆具備 role="dialog" 與 aria-modal="true" 無障礙屬性', () => {
    const modalIds = ['modal-detail', 'modal-relay', 'modal-new-case', 'modal-github', 'modal-guide', 'modal-reset', 'modal-lightbox', 'modal-redact-img'];
    for (const id of modalIds) {
      assert(html.includes(`id="${id}" role="dialog" aria-modal="true"`), `Missing ARIA on ${id}`);
    }
  });

  runTest('T47: 頁面包含引用卡複製、關注清單與篩選分享按鈕', () => {
    assert(html.includes('id="btn-copy-citation"'));
    assert(html.includes('id="btn-toggle-watch-detail"'));
    assert(html.includes('id="btn-filter-watched"'));
    assert(html.includes('id="btn-share-view"'));
  });

  runTest('T48: v1.3 零外部 JS 依賴驗證（HTML 中無任何外部 <script src="http..."> 標籤）', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html), 'Found external script tag');
    assert(html.includes('id="inline-svg-icons"'));
  });

  runTest('T49: v1.3 內嵌 SVG 圖示引擎 100% 覆蓋全頁所有 data-lucide 圖示名稱', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    assert(used.length >= 30);
    for (const name of used) {
      assert(html.includes(`'${name}':`), `Missing inline SVG definition for icon: ${name}`);
    }
  });

  await runAsyncTest('T50: v1.4 buildEvidenceBundle 產出 64 碼 SHA-256 證據包並排除私密欄位', async () => {
    const c = { ...sandbox.normalizeCase(initialCases[0]), privateVault: 'SECRET_SHOULD_NOT_LEAK' };
    const bundle = await sandbox.buildEvidenceBundle(c);
    assert.strictEqual(bundle.schema, 'yc-evidence-bundle-v1');
    assert.strictEqual(bundle.algorithm, 'SHA-256');
    assert(/^[0-9a-f]{64}$/.test(bundle.sha256));
    assert(!JSON.stringify(bundle).includes('SECRET_SHOULD_NOT_LEAK'));
  });

  await runAsyncTest('T51: v1.4 verifyEvidenceBundle 驗證原檔通過並即時攔截 1 字元竄改', async () => {
    const bundle = await sandbox.buildEvidenceBundle(sandbox.normalizeCase(initialCases[0]));
    const okRes = await sandbox.verifyEvidenceBundle(bundle);
    assert.strictEqual(okRes.ok, true);
    assert.strictEqual(okRes.id, 'YC-2026-001');

    const tampered = JSON.parse(JSON.stringify(bundle));
    tampered.record.summary += '。';
    const failRes = await sandbox.verifyEvidenceBundle(tampered);
    assert.strictEqual(failRes.ok, false);
    assert(failRes.reason.includes('SHA-256'));
  });

  runTest('T52: v1.4 canonicalJsonString 鍵序無關決定性序列化', () => {
    const a = sandbox.canonicalJsonString({ b: 2, a: { y: 1, x: 0 } });
    const b = sandbox.canonicalJsonString({ a: { x: 0, y: 1 }, b: 2 });
    assert.strictEqual(a, b);
  });

  runTest('T53: v1.5 頁面內建 @media print 正式檔案列印樣式', () => {
    assert(html.includes('id="print-dossier-css"'));
    assert(html.includes('@media print'));
  });

  runTest('T54: v1.5 highlightSearchText 高亮關鍵字且完全阻擋 XSS 標籤注入', () => {
    const out = sandbox.highlightSearchText('<script>alert("乳膠")</script> 乳膠手套', '乳膠');
    assert(!out.includes('<script>'));
    assert(out.includes('&lt;script&gt;'));
    assert(out.includes('<mark class="bg-amber-200/80 text-zinc-900 rounded px-0.5">乳膠</mark>'));
  });

  runTest('T55: v1.6 findDuplicateCases 偵測重複公文字號（含空白差異）與重複來源網址', () => {
    const base = [sandbox.normalizeCase(initialCases[0])];
    const hit1 = sandbox.findDuplicateCases(base, { letterNo: '公競字 第1150016256號', productUrl: 'https://other.example.com' });
    assert.strictEqual(hit1.hasDuplicate, true);
    const hit2 = sandbox.findDuplicateCases(base, { letterNo: '他案第999號', productUrl: 'https://24h.pchome.com.tw/prod/DAAC1P-A900IY4J5' });
    assert.strictEqual(hit2.hasDuplicate, true);
    const miss = sandbox.findDuplicateCases(base, { letterNo: '他案第999號', productUrl: 'https://other.example.com' });
    assert.strictEqual(miss.hasDuplicate, false);
  });

  runTest('T56: v1.6 analyzeBatchImport 精準分類新增、重複、無效與個資攔截件數', () => {
    const base = [sandbox.normalizeCase(initialCases[0])];
    const incoming = [
      { title: '全新合法案', letterNo: '公競字第1159999999號', productUrl: 'https://example.com/ok', summary: '客觀差異' },
      { title: '重複案', letterNo: '公競字第1150016256號', productUrl: 'https://example.com/dup', summary: '重複' },
      { title: '', letterNo: '' },
      { title: '含手機案', letterNo: '公競字第1158888888號', productUrl: 'https://example.com/pii', summary: '聯絡 0912-345-678' }
    ];
    const r = sandbox.analyzeBatchImport(base, incoming);
    assert.strictEqual(r.newCount, 1);
    assert.strictEqual(r.duplicateCount, 1);
    assert.strictEqual(r.invalidCount, 1);
    assert.strictEqual(r.piiBlockedCount, 1);
  });

  runTest('T57: 詳情頁與協作視窗包含 SHA-256 證據包匯出與獨立驗證器控制項', () => {
    assert(html.includes('id="btn-export-evidence"'));
    assert(html.includes('id="evidence-verifier-card"'));
    assert(html.includes('id="input-verify-evidence"'));
  });

  runTest('T58: safeHref 與 safeImageDataUrl 拒絕 vbscript:、file:// 與畸形字串', () => {
    assert.strictEqual(sandbox.safeHref('vbscript:msgbox(1)'), '#');
    assert.strictEqual(sandbox.safeHref('file:///etc/passwd'), '#');
    assert.strictEqual(sandbox.safeImageDataUrl('file:///etc/passwd'), '');
    assert.strictEqual(sandbox.safeImageDataUrl('not a url'), '');
  });

  await runAsyncTest('T59: verifyEvidenceBundle 遇到損毀 JSON 不拋出未捕獲例外', async () => {
    const res = await sandbox.verifyEvidenceBundle('{broken json');
    assert.strictEqual(res.ok, false);
  });

  await runAsyncTest('T60: buildEvidenceBundle 必含中立免責聲明且不含 privateVault 鍵', async () => {
    const b = await sandbox.buildEvidenceBundle(sandbox.normalizeCase(initialCases[0]));
    assert(b.disclaimer.includes('不代表主管機關法律判定'));
    assert(!('privateVault' in b.record));
  });

  runTest('T61: v2.1 WCAG 無障礙強化（Skip Link、#main-content 與 Toast aria-live）', () => {
    assert(html.includes('href="#main-content"'));
    assert(html.includes('id="main-content"'));
    assert(html.includes('role="status" aria-live="polite"'));
  });

  runTest('T62: v2.4 全部 9 個 Modal（含並排比較視窗）皆具備 role="dialog" aria-modal="true"', () => {
    const modalIds = ['modal-detail', 'modal-relay', 'modal-new-case', 'modal-github', 'modal-guide', 'modal-reset', 'modal-lightbox', 'modal-redact-img', 'modal-compare'];
    for (const id of modalIds) {
      assert(html.includes(`id="${id}" role="dialog" aria-modal="true"`), `Missing ARIA on ${id}`);
    }
  });

  runTest('T63: v2.5 toggleCompareId 強制上限 3 筆並支援不汙染原陣列之增刪切換', () => {
    const base = ['YC-1', 'YC-2', 'YC-3'];
    const over = sandbox.toggleCompareId(base, 'YC-4', 3);
    assert.strictEqual(over.limitReached, true);
    assert.deepStrictEqual(Array.from(over.ids), ['YC-1', 'YC-2', 'YC-3']);
    const rem = sandbox.toggleCompareId(base, 'YC-2', 3);
    assert.strictEqual(rem.limitReached, false);
    assert.deepStrictEqual(Array.from(rem.ids), ['YC-1', 'YC-3']);
    assert.deepStrictEqual(base, ['YC-1', 'YC-2', 'YC-3']);
  });

  runTest('T64: v2.5 buildComparisonMatrix 正確對齊多領域案件之 10 項客觀欄位', () => {
    const c1 = sandbox.normalizeCase(initialCases[0]);
    const c2 = sandbox.normalizeCase({
      id: 'YC-2026-002', domain: 'traffic', title: '紅線違停 | 測試管線跳脫', platform: '忠孝東路',
      agency: '臺北市政府警察局', letterNo: '警字第2號', letterDate: '2026-11-26',
      productUrl: 'https://168.motc.gov.tw/', summary: '實測仍在'
    });
    const m = sandbox.buildComparisonMatrix([c1, c2], ['YC-2026-001', 'YC-2026-002']);
    assert.strictEqual(m.cases.length, 2);
    assert.strictEqual(m.rows.length, 10);
    assert.deepStrictEqual(m.rows[0].values, ['YC-2026-001', 'YC-2026-002']);
  });

  runTest('T65: v2.6 buildComparisonMarkdown 輸出合法對照表、跳脫管線符號並附中立免責聲明', () => {
    const c1 = sandbox.normalizeCase(initialCases[0]);
    const c2 = sandbox.normalizeCase({
      id: 'YC-2026-002', domain: 'traffic', title: '紅線 | 測試', platform: '忠孝東路',
      agency: '警察局', letterNo: '警字第2號', letterDate: '2026-11-26',
      productUrl: 'https://168.motc.gov.tw/', summary: '實測仍在'
    });
    const md = sandbox.buildComparisonMarkdown(sandbox.buildComparisonMatrix([c1, c2], ['YC-2026-001', 'YC-2026-002']));
    assert(md.includes('| 比較項目 | YC-2026-001 | YC-2026-002 |'));
    assert(md.includes('紅線 ｜ 測試'));
    assert(md.includes('不構成主管機關違法或裁罰認定'));
  });

  runTest('T66: v2.7 shouldShowOnboarding 正確判斷首次導覽顯示與關閉狀態', () => {
    assert.strictEqual(sandbox.shouldShowOnboarding(''), true);
    assert.strictEqual(sandbox.shouldShowOnboarding(null), true);
    assert.strictEqual(sandbox.shouldShowOnboarding('1'), false);
    assert.strictEqual(sandbox.shouldShowOnboarding(true), false);
  });

  runTest('T67: v2.8 頁面包含首次導覽橫幅、並排比較視窗與 Markdown 複製控制項', () => {
    assert(html.includes('id="onboarding-banner"'));
    assert(html.includes('id="btn-dismiss-onboarding"'));
    assert(html.includes('id="btn-open-compare"'));
    assert(html.includes('id="modal-compare"'));
    assert(html.includes('id="btn-copy-compare-md"'));
  });

  runTest('T68: v2.2 頁面包含鍵盤 Focus Trap 與 Escape 焦點回歸保護機制', () => {
    assert(html.includes('bindV30AccessibleAndCompare'));
    assert(html.includes("e.key === 'Tab'"));
    assert(html.includes("e.key === 'Escape'"));
  });

  runTest('T69: v3.0 仍維持零外部 JS 腳本（0 個 http/https script 標籤）', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
  });

  runTest('T70: v3.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) {
      assert(html.includes(`'${name}':`), `Missing inline SVG definition for icon: ${name}`);
    }
  });

  runTest('T71: v4.0 buildRelatedCasesIndex 正確串連同平台或同主管機關案件並排除自身', () => {
    const c1 = sandbox.normalizeCase(initialCases[0]);
    const c2 = sandbox.normalizeCase({ id: 'YC-2026-002', domain: 'consumer', title: '同平台他案', platform: 'PChome 24h購物', agency: '經濟部標檢局', letterNo: '標字第2號', letterDate: '2026-11-26', productUrl: 'https://example.com/2', summary: '測試' });
    const c3 = sandbox.normalizeCase({ id: 'YC-2026-003', domain: 'consumer', title: '同機關他案', platform: 'momo購物網', agency: '公平交易委員會', letterNo: '公字第3號', letterDate: '2026-11-26', productUrl: 'https://example.com/3', summary: '測試' });
    const c4 = sandbox.normalizeCase({ id: 'YC-2026-004', domain: 'traffic', title: '無關案件', platform: '忠孝東路', agency: '警察局', letterNo: '警字第4號', letterDate: '2026-11-26', productUrl: 'https://example.com/4', summary: '測試' });
    const rel = sandbox.buildRelatedCasesIndex([c1, c2, c3, c4], c1);
    assert.strictEqual(rel.length, 2);
    assert.strictEqual(rel[0].id, 'YC-2026-002');
    assert(rel[0].reasons.includes('同平台／路段'));
    assert.strictEqual(rel[1].id, 'YC-2026-003');
    assert(rel[1].reasons.includes('同主管機關'));
  });

  runTest('T72: v4.0 JSON 匯入流程已接通 analyzeBatchImport 進行個資與重複過濾', () => {
    assert(html.includes('const analysis = analyzeBatchImport(state.cases, imported);'));
    assert(html.includes('攔截個資'));
  });

  runTest('T73: v4.0 卡片標題渲染已接通 XSS 安全 highlightSearchText 關鍵字高亮', () => {
    assert(html.includes('${highlightSearchText(c.title, state.search)}'));
  });

  runTest('T74: v4.0 新案表單包含即時重複案號預警橫幅與事件監聽', () => {
    assert(html.includes('id="new-case-dup-warning"'));
    assert(html.includes('bindV40IntegrityAndLinks'));
  });

  runTest('T75: v4.0 詳情視窗包含站內自動關聯案件跳轉按鈕', () => {
    assert(html.includes('data-open-related-id='));
    assert(html.includes('const relatedCasesHtml ='));
  });

  runTest('T76: v5.0 buildDossierHtml 產出零 CDN 獨立可列印單案簡報 HTML', () => {
    const c = sandbox.normalizeCase(initialCases[0]);
    const doc = sandbox.buildDossierHtml(c);
    assert(doc.startsWith('<!DOCTYPE html>'));
    assert(doc.includes('非政府官方網站'));
    assert(doc.includes(c.letterNo));
    assert(doc.includes(c.integrityHash));
    assert(!/<script/i.test(doc));
  });

  runTest('T77: v5.0 buildDossierHtml 完全跳脫 XSS 標籤並中和不安全連結', () => {
    const evil = sandbox.normalizeCase({
      id: 'YC-XSS', domain: 'consumer', title: '<script>alert(1)</script>測試',
      platform: '平台', agency: '機關', letterNo: '字第1號', letterDate: '2026-11-26',
      productUrl: 'javascript:alert(1)', summary: '<img src=x onerror=alert(1)>'
    });
    const doc = sandbox.buildDossierHtml(evil);
    assert(!doc.includes('<script>alert(1)</script>'));
    assert(doc.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert(!doc.includes('href="javascript:'));
  });

  runTest('T78: v5.0 runSelfDiagnostics 對乾淨基準案回報健康無異常', () => {
    const res = sandbox.runSelfDiagnostics([sandbox.normalizeCase(initialCases[0])], {}, ['YC-2026-001']);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(res.issues.length, 0);
    assert.strictEqual(res.watchCount, 1);
  });

  runTest('T79: v5.0 runSelfDiagnostics 準確抓出未遮罩個資、重複文號與不安全網址', () => {
    const c1 = sandbox.normalizeCase(initialCases[0]);
    const bad = sandbox.normalizeCase({
      id: 'YC-BAD', domain: 'consumer', title: '問題案', platform: '平台', agency: '機關',
      letterNo: c1.letterNo, letterDate: '2026-11-26', productUrl: 'javascript:alert(1)',
      summary: '聯絡手機 0912-345-678'
    });
    const res = sandbox.runSelfDiagnostics([c1, bad], {}, []);
    assert.strictEqual(res.ok, false);
    assert(res.issues.some((i) => i.message.includes('個資')));
    assert(res.issues.some((i) => i.message.includes('重複')));
    assert(res.issues.some((i) => i.message.includes('網址')));
  });

  runTest('T80: v5.0 頁面包含單案簡報 HTML 匯出與自我健康檢查控制項', () => {
    assert(html.includes('id="btn-export-dossier"'));
    assert(html.includes('id="self-diagnostics-card"'));
    assert(html.includes('id="btn-run-diagnostics"'));
    assert(html.includes('id="diagnostics-output"'));
  });

  runTest('T81: v5.0 維持零外部 JS 腳本依賴', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
  });

  runTest('T82: v5.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) {
      assert(html.includes(`'${name}':`), `Missing inline SVG definition for icon: ${name}`);
    }
  });

  runTest('T83: v6.0 normalizeSearchText 正規化臺／台異體字與全形英數', () => {
    assert.strictEqual(sandbox.normalizeSearchText('臺北市 ＰＣｈｏｍｅ １１５'), '台北市 pchome 115');
    assert.strictEqual(sandbox.normalizeSearchText('  公競字第１１５００１６２５６號 '), '公競字第1150016256號');
  });

  runTest('T84: v6.0 findDuplicateCases 跨全形半形偵測重複公文字號', () => {
    const base = [sandbox.normalizeCase(initialCases[0])];
    const hit = sandbox.findDuplicateCases(base, { letterNo: '公競字第１１５００１６２５６號', productUrl: 'https://other.example.com' });
    assert.strictEqual(hit.hasDuplicate, true);
  });

  runTest('T85: v6.0 buildFoiaRequestText 產出符合《政府資訊公開法》規範之申請書範本', () => {
    const c = sandbox.normalizeCase(initialCases[0]);
    const txt = sandbox.buildFoiaRequestText(c, '2026-11-26');
    assert(txt.includes('政府資訊公開法'));
    assert(txt.includes('115年11月26日') || txt.includes('民國 115 年 11 月 26 日'));
    assert(txt.includes(c.letterNo));
    assert(txt.includes(c.integrityHash));
    assert(txt.includes('切勿公開張貼於網路'));
  });

  runTest('T86: v6.0 頁面包含合法 Schema.org Dataset JSON-LD 結構化公開資料標記', () => {
    const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert(m, 'Missing JSON-LD block');
    const ld = JSON.parse(m[1]);
    assert.strictEqual(ld['@type'], 'Dataset');
    assert.strictEqual(ld.isAccessibleForFree, true);
    assert(ld.license.includes('creativecommons.org/publicdomain/zero/1.0'));
  });

  runTest('T87: v6.0 詳情視窗包含《政府資訊公開法》申請書下載按鈕與處理函式', () => {
    assert(html.includes('id="btn-export-foia"'));
    assert(html.includes('bindV60FoiaExporter'));
  });

  runTest('T88: v6.0 維持零外部 JS 腳本依賴', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
  });

  runTest('T89: v6.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) {
      assert(html.includes(`'${name}':`), `Missing inline SVG definition for icon: ${name}`);
    }
  });

  runTest('T90: v7.0 detectPii 與 redactPii 全面攔截原型式 3-3 機車車牌並放行技術縮寫', () => {
    const h1 = sandbox.detectPii('違停機車車牌 ABC-123 與 888-XYZ 及汽車 AJF-5678');
    assert(h1.some((x) => x.type === '車牌號碼'));
    const masked = sandbox.redactPii('車牌 ABC-123 與 888-XYZ，雜湊 SHA-256，案號 YC-2026-001');
    assert(!masked.includes('ABC-123'));
    assert(!masked.includes('888-XYZ'));
    assert(masked.includes('SHA-256'));
    assert(masked.includes('YC-2026-001'));
    assert.strictEqual(sandbox.detectPii('加密採用 AES-256 與 SHA-256，標準 ISO-8601，案號 YC-2026-001').length, 0);
  });

  runTest('T91: v7.0 部署版 index.html 包含嚴格 Content-Security-Policy 標頭防禦外部腳本注入', () => {
    if (htmlPath === 'tools.html') {
      assert(html.includes('http-equiv="Content-Security-Policy"'));
      assert(html.includes("object-src 'none'"));
      assert(html.includes("base-uri 'self'"));
    } else {
      assert(!html.includes('http-equiv="Content-Security-Policy"'));
    }
  });

  runTest('T92: v7.0 說明手冊內建刑法第 310、311 條與個資法官方邊界參考', () => {
    assert(html.includes('5. 法律邊界與善意合理評論參考'));
    assert(html.includes('mojlaw.moj.gov.tw'));
    assert(html.includes('pdpc.gov.tw'));
  });

  runTest('T93: v7.0 全頁零內聯 onclick/onerror HTML 事件屬性', () => {
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T94: v7.0 維持零外部 JS 腳本依賴', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
  });

  runTest('T95: v7.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) {
      assert(html.includes(`'${name}':`), `Missing inline SVG definition for icon: ${name}`);
    }
  });

  runTest('T96: v8.0 buildWaybackSaveUrl 產生合法存檔連結並拒絕不安全協定', () => {
    assert.strictEqual(sandbox.buildWaybackSaveUrl('https://24h.pchome.com.tw/prod/DAAC1P-A900IY4J5'), 'https://web.archive.org/save/https://24h.pchome.com.tw/prod/DAAC1P-A900IY4J5');
    assert.strictEqual(sandbox.buildWaybackSaveUrl('javascript:alert(1)'), '');
  });

  runTest('T97: v8.0 analyzeArchiveCoverage 精準計算抗連結失效存檔覆蓋率', () => {
    const cov = sandbox.analyzeArchiveCoverage([
      { waybackUrl: 'https://web.archive.org/web/2026/https://a.com' },
      { waybackUrl: '' },
      { waybackUrl: 'javascript:alert(1)' },
      { waybackUrl: 'https://web.archive.org/web/2026/https://b.com' }
    ]);
    assert.strictEqual(cov.total, 4);
    assert.strictEqual(cov.archived, 2);
    assert.strictEqual(cov.coveragePct, 50);
  });

  runTest('T98: v8.0 parseOfficialReply 區分正式裁處書與一般行政勸導書函', () => {
    const pen = sandbox.parseOfficialReply('公平交易委員會115年11月26日公處字第115000012號裁處書，處新臺幣10萬元罰鍰。');
    assert.strictEqual(pen.isFormalPenaltyHint, true);
    assert.strictEqual(pen.docType, '主管機關正式處分書');
    const adv = sandbox.parseOfficialReply('本會業以115年11月20日公競字第1150016256號書函請業者注意廣告內容。');
    assert.strictEqual(adv.isFormalPenaltyHint, false);
  });

  runTest('T99: v8.0 詳情視窗包含一鍵送 Wayback 存檔連結與 runSelfDiagnostics 存檔覆蓋率欄位', () => {
    assert(html.includes('id="btn-wayback-save"'));
    const diag = sandbox.runSelfDiagnostics([sandbox.normalizeCase(initialCases[0])], {}, []);
    assert.strictEqual(typeof diag.archiveCoveragePct, 'number');
  });

  runTest('T100: v8.0 維持零外部 JS 腳本依賴與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T101: v8.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) {
      assert(html.includes(`'${name}':`), `Missing inline SVG definition for icon: ${name}`);
    }
  });

  runTest('T102: v9.0 computeTextDiffHtml 正確標記增刪文字且完全阻擋 XSS 標籤注入', () => {
    const diff = sandbox.computeTextDiffHtml('乳膠手套', 'PVC手套');
    assert(diff.includes('<del'));
    assert(diff.includes('<ins'));
    assert(diff.includes('手套'));
    const xssDiff = sandbox.computeTextDiffHtml('<script>a</script>', '<img onerror=1>');
    assert(!xssDiff.includes('<script>'));
    assert(!xssDiff.includes('<img '));
    assert(xssDiff.includes('&lt;') && xssDiff.includes('&gt;') && !xssDiff.includes('<script') && !xssDiff.includes('<img'));
  });

  runTest('T103: v9.0 computeTextDiffHtml 面對超長字串安全降級不發生記憶體溢位', () => {
    const longA = '甲'.repeat(500);
    const longB = '乙'.repeat(500);
    const diff = sandbox.computeTextDiffHtml(longA, longB);
    assert(diff.includes('<del') && diff.includes('<ins'));
  });

  runTest('T104: v9.0 createEmptyPrivateVaultState 回傳全新空物件供共用電腦安全清除', () => {
    const empty = sandbox.createEmptyPrivateVaultState();
    assert.strictEqual(Object.keys(empty).length, 0);
  });

  runTest('T105: v9.0 頁面包含共用電腦一鍵清空私密檔案庫按鈕與安全處理函式', () => {
    assert(html.includes('id="btn-wipe-private-vault"'));
    assert(html.includes('bindV90PrivacyWipe'));
  });

  runTest('T106: v9.0 維持零外部 JS 腳本依賴與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T107: v9.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) {
      assert(html.includes(`'${name}':`), `Missing inline SVG definition for icon: ${name}`);
    }
  });

  runTest('T108: v9.1 詳情視窗已接通宣稱 vs 規格文字差異比對面板', () => {
    assert(html.includes('id="claim-spec-diff-panel"'));
    assert(html.includes('computeTextDiffHtml(c.pageClaim, c.specText)'));
  });

  runTest('T109: v9.2 parseCsvRows 正確解析含 BOM、雙引號與逗號之 RFC-4180 CSV', () => {
    const csv = sandbox.buildPublicCsv([sandbox.normalizeCase(initialCases[0])]);
    const rows = sandbox.parseCsvRows(csv);
    assert.strictEqual(rows.length, 2);
    assert.strictEqual(rows[0][0], '案件編號');
    assert.strictEqual(rows[1][0], 'YC-2026-001');
  });

  runTest('T110: v9.4 computeElapsedStats 正確計算實測仍在案件之最短／中位／最長存續天數', () => {
    const c1 = { ...sandbox.normalizeCase(initialCases[0]), letterDate: '2026-11-20', verifyStatus: 'persists' };
    const c2 = { ...sandbox.normalizeCase(initialCases[0]), id: 'YC-2', letterDate: '2026-11-10', verifyStatus: 'persists' };
    const c3 = { ...sandbox.normalizeCase(initialCases[0]), id: 'YC-3', letterDate: '2026-11-01', verifyStatus: 'persists' };
    const st = sandbox.computeElapsedStats([c1, c2, c3], '2026-11-26');
    assert.strictEqual(st.sampleCount, 3);
    assert.strictEqual(st.minDays, 6);
    assert.strictEqual(st.medianDays, 16);
    assert.strictEqual(st.maxDays, 25);
  });

  runTest('T111: v9.5 頁面包含高對比無障礙閱讀模式 CSS 與切換按鈕', () => {
    assert(html.includes('id="high-contrast-css"'));
    assert(html.includes('id="btn-toggle-contrast"'));
    assert(html.includes('bindHighContrastToggle'));
  });

  runTest('T112: v9.6 isValidLuhnCard 精準辨識合法與無效 16 碼卡號', () => {
    assert.strictEqual(sandbox.isValidLuhnCard('4532-0151-1283-0366'), true);
    assert.strictEqual(sandbox.isValidLuhnCard('4532-0151-1283-0367'), false);
    assert.strictEqual(sandbox.isValidLuhnCard('12345'), false);
  });

  runTest('T113: v9.6 detectPii 攔截新式居留證號（A8/A9）與合法 16 碼信用卡號', () => {
    assert(sandbox.detectPii('居留證號 A800000014').some((x) => x.type === '身分證字號'));
    assert(sandbox.detectPii('刷卡卡號 4532-0151-1283-0366').some((x) => x.type === '信用卡號'));
    assert.strictEqual(sandbox.detectPii('無效數字 4532-0151-1283-0367').some((x) => x.type === '信用卡號'), false);
  });

  runTest('T114: v9.0 之後市話正則絕不誤判 64 碼 SHA-256 雜湊字串', () => {
    assert.strictEqual(sandbox.detectPii('sha256=b7dc8c602113248fa35a8e37fec6f44050a27163085f3c32f0578e33b67ed68c').length, 0);
  });

  runTest('T115: v10.0 維持零阻塞原生 confirm()/alert() 呼叫', () => {
    assert(!/window\.confirm\(/.test(html));
  });

  runTest('T116: v10.0 維持零外部 JS 腳本依賴與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T117: v10.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) {
      assert(html.includes(`'${name}':`), `Missing inline SVG definition for icon: ${name}`);
    }
  });

  runTest('T118: v10.3 匯入控制項支援 .json 與 .csv 雙格式並接通 importPublicCsvToCases', () => {
    assert(html.includes('accept=".json,.csv,application/json,text/csv"'));
    assert(html.includes('importPublicCsvToCases(reader.result)'));
  });

  runTest('T119: v10.5 detectPii 透過 NFKC 攔截全形手機與全形車牌', () => {
    assert(sandbox.detectPii('０９１２－３４５－６７８').some((x) => x.type === '手機號碼'));
    assert(sandbox.detectPii('ＡＢＣ－１２３４').some((x) => x.type === '車牌號碼'));
  });

  runTest('T120: v10.6 詳情視窗包含一鍵列印此案按鈕與處理函式', () => {
    assert(html.includes('id="btn-print-case"'));
    assert(html.includes('bindPrintCaseBtn'));
  });

  runTest('T121: v10.7 mergeCaseTimelines 依日期排序、去重並保留遠端與本機紀錄', () => {
    const merged = sandbox.mergeCaseTimelines(
      [{ date: '2026-11-26', actor: '本機', type: 'check_persists', note: '仍在' }],
      [{ date: '2026-11-20', actor: '機關', type: 'warning', note: '發函' }]
    );
    assert.strictEqual(merged.length, 2);
    assert.strictEqual(merged[0].date, '2026-11-20');
    assert.strictEqual(merged[1].date, '2026-11-26');
  });

  runTest('T122: v11.0 維持零外部 JS、零阻塞原生彈窗與 100% 內嵌圖示覆蓋', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });

  runTest('T123: v12.0 mergeLedgerRecords 遠端同步時無損保留本機未上傳實測時間軸', () => {
    const localC = { ...sandbox.normalizeCase(initialCases[0]), timeline: [...initialCases[0].timeline, { date: '2026-11-27', actor: '本機查核者', type: 'check_persists', epistemic: '使用者實測觀察', note: '本機實測仍在' }] };
    const remoteC = { ...sandbox.normalizeCase(initialCases[0]), timeline: [...initialCases[0].timeline, { date: '2026-11-28', actor: '遠端社群', type: 'correction', epistemic: '商家／當事人澄清', note: '遠端澄清' }] };
    const merged = sandbox.mergeLedgerRecords([localC], [remoteC]).cases;
    assert.strictEqual(merged.length, 1);
    assert(merged[0].timeline.some((t) => t.actor === '本機查核者'));
    assert(merged[0].timeline.some((t) => t.actor === '遠端社群'));
  });

  runTest('T124: v12.0 協作視窗包含 4 步驟 GitHub Pages 上線檢查表', () => {
    assert(html.includes('id="deploy-checklist-card"'));
    assert(html.includes('npm run check:all'));
  });

  runTest('T125: v12.0 維持零外部 JS、零原生阻塞彈窗與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T126: v12.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });

  runTest('T127: v13.0 computeLedgerSyncDiff 精準區分僅本機草稿、僅遠端新案與共有案件', () => {
    const c1 = sandbox.normalizeCase(initialCases[0]);
    const localOnly = sandbox.normalizeCase({ id: 'YC-LOCAL', letterNo: '本機字第1號', title: '本機案', productUrl: 'https://a.com', summary: 'A' });
    const remoteOnly = sandbox.normalizeCase({ id: 'YC-REMOTE', letterNo: '遠端字第2號', title: '遠端案', productUrl: 'https://b.com', summary: 'B' });
    const diff = sandbox.computeLedgerSyncDiff([c1, localOnly], [c1, remoteOnly]);
    assert.deepStrictEqual(Array.from(diff.onlyLocal), ['YC-LOCAL']);
    assert.deepStrictEqual(Array.from(diff.onlyRemote), ['YC-REMOTE']);
    assert.deepStrictEqual(Array.from(diff.shared), ['YC-2026-001']);
  });

  runTest('T128: v13.0 buildShortShareText 產出精簡中立短版文字（含非違法認定標註與案號）', () => {
    const txt = sandbox.buildShortShareText(sandbox.normalizeCase(initialCases[0]));
    assert(txt.length <= 280, `Short share too long: ${txt.length}`);
    assert(txt.includes('非違法認定'));
    assert(txt.includes('YC-2026-001'));
    assert(txt.includes('公競字第1150016256號'));
  });

  runTest('T129: v13.0 詳情視窗包含短版社群分享按鈕與事件處理', () => {
    assert(html.includes('id="btn-copy-short-share"'));
    assert(html.includes('bindShortShareBtn'));
  });

  runTest('T130: v13.0 維持零外部 JS、零原生阻塞彈窗與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T131: v13.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });

  runTest('T132: v14.0 頁面包含手機窄螢幕觸控友善樣式 #mobile-touch-css', () => {
    assert(html.includes('id="mobile-touch-css"'));
    assert(html.includes('min-height: 36px'));
  });

  runTest('T133: v14.0 buildStatusBarHtml 產出零外掛狀態分布條與百分比圖例', () => {
    const c1 = sandbox.normalizeCase(initialCases[0]);
    const c2 = sandbox.normalizeCase({ id: 'YC-2', domain: 'noise', title: '噪音案', platform: '大安區', agency: '環保局', letterNo: '環字第2號', letterDate: '2026-11-26', productUrl: 'https://ww3.moenv.gov.tw/', summary: '已改善', verifyStatus: 'modified' });
    const bar = sandbox.buildStatusBarHtml([c1, c2]);
    assert(bar.includes('id="status-dist-bar"'));
    assert(bar.includes('50%'));
    assert.strictEqual(sandbox.buildStatusBarHtml([]), '');
  });

  runTest('T134: v14.0 熱點統計面板包含狀態分布條掛載點 #status-dist-slot', () => {
    assert(html.includes('id="status-dist-slot"'));
  });

  runTest('T135: v14.0 維持零外部 JS、零原生阻塞彈窗與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T136: v14.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });

  runTest('T137: v15.0 filterTimelineByCategory 精準依政府公文／實測觀察／商家澄清分類時間軸', () => {
    const tl = [
      { date: '2026-11-15', type: 'report', epistemic: '使用者實測觀察', note: '1' },
      { date: '2026-11-20', type: 'warning', epistemic: '政府正式回覆', note: '2' },
      { date: '2026-11-25', type: 'correction', epistemic: '商家／當事人澄清', note: '3' }
    ];
    assert.strictEqual(sandbox.filterTimelineByCategory(tl, 'all').length, 3);
    assert.strictEqual(sandbox.filterTimelineByCategory(tl, 'government').length, 1);
    assert.strictEqual(sandbox.filterTimelineByCategory(tl, 'observation').length, 1);
    assert.strictEqual(sandbox.filterTimelineByCategory(tl, 'correction').length, 1);
  });

  runTest('T138: v15.0 buildMultiCaseBriefingMd 產出含免責聲明、統計摘要與 Markdown 表格之批次簡報', () => {
    const md = sandbox.buildMultiCaseBriefingMd([sandbox.normalizeCase(initialCases[0])]);
    assert(md.includes('非政府官方網站'));
    assert(md.includes('YC-2026-001'));
    assert(md.includes('公競字第1150016256號'));
    assert(md.includes('| 編號 | 領域 |'));
  });

  runTest('T139: v15.0 buildMultiCaseBriefingMd 安全跳脫表格管線符號避免破版', () => {
    const c = { ...sandbox.normalizeCase(initialCases[0]), title: 'A|B|C 測試' };
    const md = sandbox.buildMultiCaseBriefingMd([c]);
    assert(md.includes('A｜B｜C 測試'));
  });

  runTest('T140: v15.0 統計面板包含批次篩選簡報匯出按鈕 #btn-export-filtered-md', () => {
    assert(html.includes('id="btn-export-filtered-md"'));
    assert(html.includes('bindFilteredBriefingExport'));
  });

  runTest('T141: v15.0 維持零外部 JS、零原生阻塞彈窗與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T142: v15.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });

  runTest('T143: v16.0 renderTimelineItemsHtml 渲染分層時間軸、空狀態並中和 XSS 與不安全存檔連結', () => {
    const emptyHtml = sandbox.renderTimelineItemsHtml([]);
    assert(emptyHtml.includes('此事實分層目前尚無紀錄'));
    const xssHtml = sandbox.renderTimelineItemsHtml([
      {
        date: '2026-11-28',
        actor: '<img src=x onerror=alert(1)>',
        type: 'check_persists',
        epistemic: '使用者實測觀察',
        note: '<script>alert(1)</script>仍標示乳膠',
        archiveUrl: 'javascript:alert(1)'
      }
    ]);
    assert(!xssHtml.includes('<script>'));
    assert(!xssHtml.includes('<img src=x'));
    assert(xssHtml.includes('&lt;img'));
    assert(!xssHtml.includes('javascript:alert'));
    assert(xssHtml.includes('仍標示乳膠'));
  });

  runTest('T144: v16.0 filterTimelineByCategory 涵蓋無 epistemic 標籤之 legacy relay 紀錄', () => {
    const tl = [
      { type: 'warning', note: '勸導' },
      { type: 'relay', note: '接力複查' }
    ];
    assert.strictEqual(sandbox.filterTimelineByCategory(tl, 'observation').length, 1);
  });

  runTest('T145: v16.0 詳情視窗已接通時間軸事實分層互動篩選列 #detail-timeline-filters', () => {
    assert(html.includes('id="detail-timeline-filters"'));
    assert(html.includes('id="detail-timeline-list"'));
    assert(html.includes('data-tl-filter="government"'));
    assert(html.includes('data-tl-filter="observation"'));
    assert(html.includes('data-tl-filter="correction"'));
  });

  runTest('T146: v16.0 遠端同步流程已接通 computeLedgerSyncDiff 並顯示保留本機草稿數', () => {
    assert(html.includes('const syncDiff = computeLedgerSyncDiff(state.cases, records);'));
    assert(html.includes('保留僅本機草稿'));
  });

  runTest('T147: v16.0 維持零外部 JS、零原生阻塞彈窗與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T148: v16.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });

  runTest('T149: v17.0 buildRevisionAuditCsv 含 UTF-8 BOM、時間軸與修訂軌跡並防禦公式注入', () => {
    const c = {
      ...sandbox.normalizeCase(initialCases[0]),
      timeline: [
        { date: '2026-11-28', actor: '=CMD|calc', epistemic: '使用者實測觀察', note: '+SUM(1,2) 測試', archiveUrl: 'javascript:alert(1)' }
      ],
      revisions: [
        { at: '2026-11-28', actor: '@admin', action: '-1+1 修訂' }
      ]
    };
    const csv = sandbox.buildRevisionAuditCsv(c);
    assert(csv.startsWith('\uFEFF'));
    assert(csv.includes('時間軸'));
    assert(csv.includes('稽核修訂軌跡'));
    assert(csv.includes("'=CMD|calc"));
    assert(csv.includes("'+SUM(1,2)"));
    assert(csv.includes("'@admin"));
    assert(!csv.includes('javascript:alert'));
  });

  runTest('T150: v17.0 詳情視窗包含單案稽核軌跡 CSV 匯出按鈕 #btn-export-audit-csv', () => {
    assert(html.includes('id="btn-export-audit-csv"'));
    assert(html.includes('buildRevisionAuditCsv(c)'));
  });

  runTest('T151: v17.0 頁面支援 ? 鍵盤快捷鍵開啟說明與法律邊界視窗 #modal-guide', () => {
    assert(html.includes("e.key === '?'"));
    assert(html.includes("document.getElementById('modal-guide')"));
  });

  runTest('T152: v17.0 維持零外部 JS、零原生阻塞彈窗、零內聯事件屬性與 100% 內嵌圖示覆蓋', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });

  runTest('T153: v18.0 說明手冊 #modal-guide 內建第 6 節鍵盤快捷鍵一覽 #guide-shortcuts', () => {
    assert(html.includes('id="guide-shortcuts"'));
    assert(html.includes('聚焦關鍵字搜尋列'));
    assert(html.includes('開啟本說明與法律邊界手冊'));
  });

  runTest('T154: v18.0 時間軸篩選群組具備無障礙 role="group" 與 aria-label', () => {
    assert(html.includes('role="group" aria-label="時間軸事實分層篩選"'));
  });

  runTest('T155: v18.0 維持零外部 JS、零原生阻塞彈窗與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T156: v18.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });

  runTest('T157: v19.0 filterAndSortCases 對稱支援臺／台異體字與全形文號檢索', () => {
    const sample = [
      sandbox.normalizeCase({ ...initialCases[0], title: '臺北市信義區測試案件', letterNo: '府授第１１５００９９號' })
    ];
    assert.strictEqual(sandbox.filterAndSortCases(sample, { search: '台北市' }).length, 1);
    assert.strictEqual(sandbox.filterAndSortCases(sample, { search: '1150099' }).length, 1);
    assert.strictEqual(sandbox.filterAndSortCases(sample, { search: '不存在關鍵字' }).length, 0);
  });

  runTest('T158: v19.0 filterAndSortCases 支援 onlyPenalized 隔離正式處分案件與 last_checked 排序', () => {
    const sample = [
      sandbox.normalizeCase({ ...initialCases[0], id: 'YC-2026-001', lastCheckedDate: '2026-11-20', officialEnforcement: { status: 'advisory_only' } }),
      sandbox.normalizeCase({ ...initialCases[0], id: 'YC-2026-002', lastCheckedDate: '2026-11-27', officialEnforcement: { status: 'penalized', decisionNo: '公處字第115001號', decisionUrl: 'https://www.ftc.gov.tw/decision/1' } })
    ];
    const sorted = sandbox.filterAndSortCases(sample, { sortBy: 'last_checked' });
    assert.strictEqual(sorted[0].id, 'YC-2026-002');
    const penOnly = sandbox.filterAndSortCases(sample, { onlyPenalized: true });
    assert.strictEqual(penOnly.length, 1);
    assert.strictEqual(penOnly[0].id, 'YC-2026-002');
  });

  runTest('T159: v19.0 介面包含正式處分快速篩選按鈕 #btn-filter-penalized 與最近實測日排序選項', () => {
    assert(html.includes('id="btn-filter-penalized"'));
    assert(html.includes('id="penalized-count-badge"'));
    assert(html.includes('value="last_checked"'));
  });

  runTest('T160: v19.0 維持零外部 JS、零原生阻塞彈窗、零內聯事件屬性與 100% 內嵌圖示覆蓋', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });

  runTest('T161: v20.0 serializeFiltersToHash 與 parseFiltersFromHash 雙向支援 onlyPenalized 與 sortBy', () => {
    const hash = sandbox.serializeFiltersToHash({
      domain: 'consumer',
      onlyPenalized: true,
      sortBy: 'last_checked',
      search: '乳膠'
    });
    assert(hash.includes('penalized=1'));
    assert(hash.includes('sort=last_checked'));
    const parsed = sandbox.parseFiltersFromHash(hash);
    assert.strictEqual(parsed.domain, 'consumer');
    assert.strictEqual(parsed.onlyPenalized, true);
    assert.strictEqual(parsed.sortBy, 'last_checked');
    assert.strictEqual(parsed.search, '乳膠');
  });

  runTest('T162: v20.0 parseFiltersFromHash 忽略非白名單 sort 參數並保留合法篩選條件', () => {
    const parsed = sandbox.parseFiltersFromHash('#domain=noise&sort=evil_injection&penalized=1');
    assert.strictEqual(parsed.domain, 'noise');
    assert.strictEqual(parsed.onlyPenalized, true);
    assert.strictEqual(parsed.sortBy, undefined);
  });

  runTest('T163: v20.0 URL 還原流程已接通 renderCases() 並同步更新排序與正式處分按鈕狀態', () => {
    assert(html.includes("if (restored.onlyPenalized)"));
    assert(html.includes("if (restored.sortBy)"));
    assert(html.includes("if (typeof renderCases === 'function') renderCases();"));
  });

  runTest('T164: v20.0 維持零外部 JS、零原生阻塞彈窗、零內聯事件屬性與 100% 內嵌圖示覆蓋', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });

  runTest('T165: v21.0 buildWatchlistBriefingMd 僅輸出已關注案件並附中立免責聲明', () => {
    const sample = [
      sandbox.normalizeCase({ ...initialCases[0], id: 'YC-2026-001', title: '關注案件甲' }),
      sandbox.normalizeCase({ ...initialCases[0], id: 'YC-2026-002', title: '未關注案件乙' })
    ];
    const md = sandbox.buildWatchlistBriefingMd(sample, ['YC-2026-001']);
    assert(md.includes('本機關注清單公開簡報'));
    assert(md.includes('關注案件甲'));
    assert(!md.includes('未關注案件乙'));
    assert(md.includes('非政府官方網站'));
  });

  runTest('T166: v21.0 buildWatchlistBriefingMd 面對空關注清單安全回傳 0 筆簡報', () => {
    const md = sandbox.buildWatchlistBriefingMd([sandbox.normalizeCase(initialCases[0])], []);
    assert(md.includes('收錄案件總數：**0** 筆'));
  });

  runTest('T167: v21.0 維持零外部 JS、零原生阻塞彈窗與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T168: v21.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });


  runTest('T169: v22.0 統計面板包含關注清單簡報匯出按鈕 #btn-export-watchlist-md 與事件綁定', () => {
    assert(html.includes('id="btn-export-watchlist-md"'));
    assert(html.includes('bindWatchlistBriefingExport'));
    assert(html.includes('yellow_card_watchlist_briefing_'));
  });

  runTest('T170: v22.0 buildWatchlistBriefingMd 輸出已關注案件欄位並排除未關注案件', () => {
    const sample = [
      sandbox.normalizeCase({ ...initialCases[0], id: 'YC-2026-001', title: '關注一號', letterNo: '公競字第1150016256號' }),
      sandbox.normalizeCase({ ...initialCases[0], id: 'YC-2026-002', title: '未關注二號', letterNo: '公競字第1150099999號' })
    ];
    const md = sandbox.buildWatchlistBriefingMd(sample, ['YC-2026-001']);
    assert(md.includes('YC-2026-001') && md.includes('關注一號') && !md.includes('未關注二號'));
  });

  runTest('T171: v22.0 維持零外部 JS、零原生阻塞彈窗與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T172: v22.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });


  runTest('T173: v23.0 countActiveFilters 精準統計領域／狀態／機關／搜尋／關注／處分／排序啟用項數', () => {
    assert.strictEqual(sandbox.countActiveFilters({ domainFilter: 'all', statusFilter: 'all', agencyFilter: 'all', search: '', onlyWatched: false, onlyPenalized: false, sortBy: 'newest' }), 0);
    assert.strictEqual(sandbox.countActiveFilters({ domainFilter: 'consumer', statusFilter: 'persists', agencyFilter: '公平交易委員會', search: '乳膠', onlyWatched: true, onlyPenalized: true, sortBy: 'last_checked' }), 7);
  });

  runTest('T174: v23.0 主工具列包含一鍵清除篩選按鈕 #btn-clear-filters 與事件綁定', () => {
    assert(html.includes('id="btn-clear-filters"'));
    assert(html.includes('bindClearFiltersBtn'));
  });

  runTest('T175: v23.0 維持零外部 JS、零原生阻塞彈窗與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T176: v23.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });


  runTest('T177: v24.0 buildPublicNdjson 輸出合法 NDJSON 並強制排除 privateVault', () => {
    const nd = sandbox.buildPublicNdjson([{ ...initialCases[0], privateVault: { rawEmail: 'secret' } }]);
    const lines = nd.trim().split('\n');
    assert.strictEqual(lines.length, 1);
    const parsed = JSON.parse(lines[0]);
    assert.strictEqual(parsed.id, 'YC-2026-001');
    assert(!Object.prototype.hasOwnProperty.call(parsed, 'privateVault'));
  });

  runTest('T178: v24.0 buildComparisonCsv 含 UTF-8 BOM、中立免責聲明並防禦公式注入', () => {
    const c1 = sandbox.normalizeCase({ ...initialCases[0], id: 'YC-2026-001', title: '=CMD|evil' });
    const matrix = sandbox.buildComparisonMatrix([c1], ['YC-2026-001']);
    const csv = sandbox.buildComparisonCsv(matrix);
    assert(csv.startsWith('\uFEFF'));
    assert(csv.includes('非政府官方網站'));
    assert(!csv.includes(',=CMD'));
  });

  runTest('T179: v24.0 介面包含 NDJSON 與並排比較 CSV 匯出按鈕與事件綁定', () => {
    assert(html.includes('id="btn-export-ndjson"'));
    assert(html.includes('id="btn-export-compare-csv"'));
    assert(html.includes('bindV24Exports'));
  });

  runTest('T180: v24.0 維持零外部 JS、零原生阻塞彈窗、零內聯事件屬性與 100% 內嵌圖示覆蓋', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });


  await runAsyncTest('T181: v25.0 buildLedgerEvidenceBundle 與 verifyLedgerEvidenceBundle 驗證通過並即時攔截 1 字元竄改', async () => {
    const bundle = await sandbox.buildLedgerEvidenceBundle([{ ...initialCases[0], privateVault: { secret: 'must-strip' } }]);
    assert.strictEqual(bundle.schema, 'yc-ledger-bundle-v1');
    assert.strictEqual(bundle.totalCases, 1);
    assert(/^[0-9a-f]{64}$/.test(bundle.sha256));
    assert(!Object.prototype.hasOwnProperty.call(bundle.records[0], 'privateVault'));
    const ok = await sandbox.verifyLedgerEvidenceBundle(bundle);
    assert.strictEqual(ok.ok, true);
    const tampered = JSON.parse(JSON.stringify(bundle));
    tampered.records[0].title += 'X';
    const fail = await sandbox.verifyLedgerEvidenceBundle(tampered);
    assert.strictEqual(fail.ok, false);
  });

  runTest('T182: v25.0 統計面板包含全庫證據包匯出按鈕 #btn-export-ledger-bundle 與事件綁定', () => {
    assert(html.includes('id="btn-export-ledger-bundle"'));
    assert(html.includes('bindLedgerBundleExport'));
  });

  runTest('T183: v25.0 維持零外部 JS、零原生阻塞彈窗與零內聯事件屬性', () => {
    assert(!/<script[^>]+src=["']https?:\/\//i.test(html));
    assert(!/window\.confirm\(/.test(html));
    assert(!/\bon(?:click|error|load|submit|change|input)=["']/i.test(html));
  });

  runTest('T184: v25.0 內嵌 SVG 引擎維持 100% 覆蓋全頁所有圖示', () => {
    const used = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
    for (const name of used) assert(html.includes(`'${name}':`), `Missing icon ${name}`);
  });

  const passed = results.filter((r) => r.status === 'PASS').length;
  console.log(JSON.stringify({ total: results.length, passed, failed: results.length - passed, results }, null, 2));
  if (passed !== results.length) process.exit(1);
})();
