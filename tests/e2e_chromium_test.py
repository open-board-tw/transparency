import json
import pathlib
import re
import shutil
import subprocess
import sys

html_candidates = [
    pathlib.Path('index.html'),
    pathlib.Path('artifacts/file_generation/ttl=63d/output/consumer_relay_board.html')
]
html_file = next((p for p in html_candidates if p.exists()), None)
if html_file is None:
    print('ERROR: Could not find index.html or consumer_relay_board.html', file=sys.stderr)
    sys.exit(1)
src = html_file.read_text(encoding='utf-8')

# Strip external CDN scripts/links so headless Chromium runs 100% offline without hanging
offline = re.sub(r'<script[^>]+src="https://[^"]+"[^>]*></script>', '', src)
offline = re.sub(r'<link[^>]+href="https://[^"]+"[^>]*>', '', offline)

# Inject mock lucide + automated real-DOM E2E test runner
e2e_script = """
<script>
window.lucide = { createIcons: function() {} };
window.__e2eErrors = [];
window.addEventListener('error', function(ev) { window.__e2eErrors.push(String(ev.message || ev)); });
window.addEventListener('load', function() {
  setTimeout(function() {
    var e2e = [];
    function check(name, cond) {
      e2e.push({ name: name, status: cond ? 'PASS' : 'FAIL' });
    }
    try {
      // E2E-1: Initial render shows 1 real case YC-2026-001
      check('E2E-01: 初始畫面渲染真實案件 YC-2026-001 與公競字第1150016256號',
        document.getElementById('stat-total').textContent === '1' &&
        document.getElementById('case-list').textContent.includes('公競字第1150016256號'));

      // E2E-2: Switch to traffic domain -> shows empty state (no fake data)
      document.querySelector('[data-domain="traffic"]').click();
      check('E2E-02: 切換至交通違停領域正確顯示無虛構案件空狀態',
        document.getElementById('case-list').textContent.includes('不預載虛構案件'));
      document.querySelector('[data-domain="all"]').click();

      // E2E-3: Open New Case modal, fill & submit a traffic case
      document.getElementById('btn-open-new-case').click();
      document.getElementById('new-domain').value = 'traffic';
      document.getElementById('new-domain').dispatchEvent(new Event('change'));
      document.getElementById('new-title').value = '中山路與文化巷口紅線常態違停';
      document.getElementById('new-platform').value = '新北市金山區中山路';
      document.getElementById('new-url').value = 'https://168.motc.gov.tw/';
      document.getElementById('new-page-claim').value = '路口十公尺紅線禁停';
      document.getElementById('new-spec-text').value = '晚間實測多輛車停放';
      document.getElementById('new-summary').value = '已透過 110 報案紀錄';
      document.getElementById('new-letter-no').value = '1999-20261125-001';
      document.getElementById('new-deid-check').checked = true;
      document.getElementById('form-new-case').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      check('E2E-03: 實際填表送出交通陳情案後總案數變為 2 且立即渲染',
        document.getElementById('stat-total').textContent === '2' &&
        document.getElementById('case-list').textContent.includes('1999-20261125-001'));

      // E2E-4: Open YC-2026-001 detail modal & submit a contradictory "modified" check -> triggers contested
      document.querySelector('[data-action="open-detail"][data-id="YC-2026-001"]').click();
      document.getElementById('tl-result').value = 'modified';
      document.getElementById('tl-actor').value = '匿名 C 君';
      document.getElementById('tl-note').value = '實測頁面已將標題改為 PVC';
      document.getElementById('form-add-timeline').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      check('E2E-04: 提交矛盾實測後詳情頁與統計條立即顯示「矛盾待複查」',
        document.getElementById('detail-body').textContent.includes('偵測到矛盾實測紀錄') &&
        document.getElementById('stat-contested').textContent === '1');
      document.getElementById('btn-close-detail').click();

      // E2E-5: Switch to high-density table view
      document.getElementById('btn-view-table').click();
      check('E2E-05: 切換高密度清單模式正確渲染 <table>',
        Boolean(document.querySelector('#case-list table')));

      // E2E-6: Canvas mosaic algorithm runs in real Chromium Canvas2D
      var c = document.getElementById('redact-canvas');
      c.width = 40; c.height = 40;
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, 20, 40);
      ctx.fillStyle = '#0000ff'; ctx.fillRect(20, 0, 20, 40);
      var before = ctx.getImageData(0, 0, 40, 40);
      var after = applyMosaicToImageData(before, 0, 0, 40, 40, 40);
      ctx.putImageData(after, 0, 0);
      var px = ctx.getImageData(5, 5, 1, 1).data;
      check('E2E-06: 真實 Chromium Canvas2D 馬賽克像素不可逆混合運算正常',
        px[0] > 100 && px[0] < 160 && px[2] > 100 && px[2] < 160);

      // E2E-7: Remote mergeLedgerRecords deduplicates & merges timeline cleanly
      var merged = mergeLedgerRecords(state.cases, [
        { id: 'YC-REMOTE-99', domain: 'noise', title: '遠端同步噪音案', platform: '大安區', productUrl: 'https://ww3.moenv.gov.tw/', agency: '環境部／地方環保局', letterNo: 'EPB-999', letterDate: '2026-11-24', summary: '遠端測試' }
      ]);
      check('E2E-07: mergeLedgerRecords 正確合併遠端公開案件並保留本機草稿',
        merged.added === 1 && merged.cases.length === 3);

      // E2E-8: Safe HTTPS URL guard blocks localhost & http://
      check('E2E-08: 遠端網址安全檢查允許公開 https:// 並阻擋 localhost 與 http://',
        isSafePublicHttpsUrl('https://civic-tw.github.io/ledger/public_ledger.json') === true &&
        isSafePublicHttpsUrl('http://example.com/a.json') === false &&
        isSafePublicHttpsUrl('https://localhost/a.json') === false);

      // E2E-9: v16/v17 Detail modal interactive epistemic timeline filter & audit CSV button
      openDetailModal('YC-2026-001');
      var tlFilters = document.getElementById('detail-timeline-filters');
      var auditCsvBtn = document.getElementById('btn-export-audit-csv');
      var govBtn = tlFilters ? tlFilters.querySelector('[data-tl-filter="government"]') : null;
      if (govBtn) govBtn.click();
      check('E2E-09: 詳情頁時間軸分層篩選列與稽核軌跡 CSV 匯出按鈕運作正常',
        !!tlFilters && !!auditCsvBtn && govBtn && govBtn.getAttribute('aria-pressed') === 'true');
      closeDetailModal();

      // E2E-10: v17/v18 '?' shortcut opens #modal-guide with keyboard shortcut guide
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '?' }));
      var guideModal = document.getElementById('modal-guide');
      var guideOpen = guideModal && !guideModal.classList.contains('hidden');
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      check('E2E-10: ? 鍵盤快捷鍵開啟說明手冊且 Esc 正確關閉',
        guideOpen && !!document.getElementById('guide-shortcuts') && guideModal.classList.contains('hidden'));

      // E2E-11: v22.0 Watchlist briefing export button & penalized filter toggle
      var wlExpBtn = document.getElementById('btn-export-watchlist-md');
      var penBtn = document.getElementById('btn-filter-penalized');
      if (penBtn) penBtn.click();
      var penPressed = penBtn && penBtn.getAttribute('aria-pressed') === 'true';
      if (penBtn) penBtn.click();
      check('E2E-11: 關注清單簡報匯出按鈕 #btn-export-watchlist-md 與正式處分篩選切換正常',
        !!wlExpBtn && !!penBtn && penPressed && penBtn.getAttribute('aria-pressed') === 'false');

      // E2E-12: v23.0 One-click Clear All Filters button resets stacked filters cleanly
      var clrBtn = document.getElementById('btn-clear-filters');
      var srch = document.getElementById('input-search');
      if (srch) { srch.value = '乳膠'; state.search = '乳膠'; }
      if (penBtn) penBtn.click();
      if (clrBtn) clrBtn.click();
      check('E2E-12: 一鍵清除篩選按鈕 #btn-clear-filters 正確重設搜尋欄與正式處分篩選狀態',
        !!clrBtn && srch && srch.value === '' && penBtn && penBtn.getAttribute('aria-pressed') === 'false');

      // E2E-13: v24.0 NDJSON & Side-by-Side Comparison CSV export buttons present
      check('E2E-13: 公開 NDJSON 與並排比較 CSV 匯出按鈕存在於頁面 DOM',
        !!document.getElementById('btn-export-ndjson') && !!document.getElementById('btn-export-compare-csv'));

      // E2E-14: v25.0 Full-ledger SHA-256 evidence bundle export button present
      check('E2E-14: 全庫 SHA-256 證據包匯出按鈕 #btn-export-ledger-bundle 存在於頁面 DOM',
        !!document.getElementById('btn-export-ledger-bundle'));

      // E2E-15: v25.1 regression guard — 全程點擊不得出現任何未捕捉 JS 錯誤（曾因 todayStr 未定義導致詳情頁整個打不開）
      openDetailModal('YC-2026-001');
      var bodyOk = !!document.getElementById('tl-result') && !!document.getElementById('enf-decision-date');
      closeDetailModal();
      check('E2E-15: 詳情頁完整渲染且全程無未捕捉 JS 錯誤 (' + window.__e2eErrors.join(' / ') + ')',
        bodyOk && window.__e2eErrors.length === 0);
    } catch (err) {
      e2e.push({ name: 'E2E-FATAL', status: 'FAIL', error: err.message });
    }
    var out = document.createElement('div');
    out.id = 'e2e-result';
    out.textContent = JSON.stringify({ total: e2e.length, passed: e2e.filter(function(x){return x.status==='PASS';}).length, results: e2e });
    document.body.appendChild(out);
  }, 100);
});
</script>
"""

# 注入點必須是「最後一個」</body>：app.js 的單案簡報匯出模板字串內也含有 </body>，
# 若用 replace(..., 1) 會把測試腳本插進 JS 字串中間，造成 SyntaxError 與 NO_E2E_RESULT_IN_DOM。
_head, _sep, _tail = offline.rpartition('</body>')
if not _sep:
    print('ERROR: </body> not found', file=sys.stderr)
    sys.exit(1)
offline = _head + e2e_script + '\n</body>' + _tail
tmp_path = pathlib.Path('/tmp/offline_e2e_board.html')
tmp_path.write_text(offline, encoding='utf-8')

cmd = [
    'timeout', '60',
    (shutil.which('chromium') or shutil.which('chromium-browser') or shutil.which('google-chrome') or '/usr/bin/chromium'), '--headless', '--no-sandbox', '--disable-gpu',
    '--virtual-time-budget=2500', '--dump-dom',
    f'file://{tmp_path}'
]
proc = subprocess.run(cmd, capture_output=True, text=True)
if proc.returncode == 124:
    # v25.1：GitHub runner 偶發 Chromium 冷啟動逾時（rc=124），重試一次以免誤判
    print('CHROMIUM_TIMEOUT_RETRY', file=sys.stderr)
    proc = subprocess.run(cmd, capture_output=True, text=True)
if proc.returncode != 0:
    print('CHROMIUM_FAILED:', proc.returncode, proc.stderr[:500])
    sys.exit(1)

m = re.search(r'<div id="e2e-result">(.*?)</div>', proc.stdout, re.S)
if not m:
    print('NO_E2E_RESULT_IN_DOM')
    sys.exit(1)

report = json.loads(m.group(1))
print(json.dumps(report, ensure_ascii=False, indent=2))
if report['passed'] != report['total']:
    sys.exit(1)
