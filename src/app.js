    const STORAGE_KEY = 'yellow_card_relay_cases_v6';

    // v25.1 修復：todayStr() 自 v5 起被 10 處呼叫（詳情頁處分表單、私密庫備份、統計／證據包／簡報匯出檔名）
    // 卻從未定義，導致點開任何案件詳情即拋 ReferenceError。以使用者本地時區產生 YYYY-MM-DD。
    function todayStr() {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }
    const PRIVATE_VAULT_KEY = 'yellow_card_private_vault_v6';
    const GITHUB_REPO_KEY = 'yellow_card_github_repo_v6';
    const REMOTE_URL_KEY = 'yellow_card_remote_url_v7';

    function csvSafeCell(val) {
      let s = String(val == null ? '' : val).replace(/\r\n|\r|\n/g, ' ');
      // Neutralize Excel/Sheets CSV Formula Injection (=, +, -, @, tab)
      if (/^[=+\-@\t]/.test(s)) {
        s = "'" + s;
      }
      if (/[",]/.test(s)) {
        return '"' + s.replace(/"/g, '""') + '"';
      }
      return s;
    }

    function buildPublicCsv(casesList) {
      const headers = [
        '案件編號', '領域', '標的名稱', '平台或路段', '規格或時段', '分類',
        '主管機關', '公文或案號', '發文日期', '公文性質', '最近實測狀態',
        '最近實測日期', '實測次數', '正式處分狀態', '處分書字號', '來源網址', '網頁存檔網址', '客觀差異摘要', '完整性雜湊'
      ];
      const rows = (casesList || []).map((c) => {
        const sum = deriveVerificationSummary(c);
        const dMeta = DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer;
        return [
          c.id, dMeta.label, c.title, c.platform, c.sku || '', c.category,
          c.agency, c.letterNo, c.letterDate, c.docType || '',
          getVerifyMeta(sum.effectiveStatus).label, c.lastCheckedDate || '',
          sum.checkCount, (c.officialEnforcement && c.officialEnforcement.status) || 'advisory_only', (c.officialEnforcement && c.officialEnforcement.decisionNo) || '', c.productUrl, c.waybackUrl || '', c.summary, c.integrityHash || ''
        ].map(csvSafeCell).join(',');
      });
      return '\uFEFF' + [headers.map(csvSafeCell).join(','), ...rows].join('\r\n');
    }

    function buildAggregateStats(casesList) {
      const list = Array.isArray(casesList) ? casesList : [];
      const byDomainMap = {};
      const byPlatformMap = {};
      const byAgencyMap = {};
      const byStatus = { persists: 0, unchecked: 0, modified: 0, delisted: 0, contested: 0 };
      const byEnforcement = { advisory_only: 0, penalized: 0, none: 0 };

      function touch(map, name) {
        const key = String(name || '未填寫').trim() || '未填寫';
        if (!map[key]) {
          map[key] = { name: key, total: 0, persists: 0, unchecked: 0, modified: 0, delisted: 0, contested: 0, penalized: 0 };
        }
        return map[key];
      }

      for (const raw of list) {
        const c = normalizeCase(raw);
        const sum = deriveVerificationSummary(c);
        const eff = sum.effectiveStatus || 'unchecked';
        const enf = (c.officialEnforcement && c.officialEnforcement.status) || 'advisory_only';
        const dMeta = DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer;

        if (byStatus[eff] !== undefined) byStatus[eff]++;
        if (byEnforcement[enf] !== undefined) byEnforcement[enf]++;

        for (const row of [touch(byDomainMap, dMeta.label), touch(byPlatformMap, c.platform), touch(byAgencyMap, c.agency)]) {
          row.total++;
          if (row[eff] !== undefined) row[eff]++;
          if (enf === 'penalized') row.penalized++;
        }
      }

      const sortRows = (m) => Object.values(m).sort((a, b) => (b.persists - a.persists) || (b.total - a.total) || a.name.localeCompare(b.name, 'zh-Hant'));
      return {
        generatedAt: new Date().toISOString(),
        disclaimer: '本統計僅呈現公開收錄之客觀件數與實測分布，不構成主管機關違法或裁罰認定。',
        totalCases: list.length,
        byStatus,
        byEnforcement,
        byDomain: sortRows(byDomainMap),
        byPlatform: sortRows(byPlatformMap),
        byAgency: sortRows(byAgencyMap)
      };
    }

    function buildStatsCsv(stats) {
      const headers = ['統計維度', '項目名稱', '總收錄件數', '實測仍在', '待複查', '已改善', '已下架或無法重現', '矛盾待複查', '已查核正式處分'];
      const rows = [];
      const pushGroup = (dim, arr) => {
        for (const r of (arr || [])) {
          rows.push([dim, r.name, r.total, r.persists, r.unchecked, r.modified, r.delisted, r.contested, r.penalized].map(csvSafeCell).join(','));
        }
      };
      pushGroup('監督領域', stats.byDomain);
      pushGroup('平台或路段', stats.byPlatform);
      pushGroup('主管機關', stats.byAgency);
      return '\uFEFF' + [headers.map(csvSafeCell).join(','), ...rows].join('\r\n');
    }



    const ONBOARDING_SEEN_KEY = 'yellow_card_onboarding_seen_v3';

    function shouldShowOnboarding(seenFlag) {
      return seenFlag !== '1' && seenFlag !== true;
    }

    function toggleCompareId(currentIds, caseId, maxItems = 3) {
      const id = String(caseId || '').trim();
      const arr = Array.isArray(currentIds) ? [...currentIds] : [];
      if (!id) return { ids: arr, limitReached: false };
      const idx = arr.indexOf(id);
      if (idx !== -1) {
        arr.splice(idx, 1);
        return { ids: arr, limitReached: false };
      }
      if (arr.length >= maxItems) {
        return { ids: arr, limitReached: true };
      }
      arr.push(id);
      return { ids: arr, limitReached: false };
    }

    function buildComparisonMatrix(casesList, selectedIds) {
      const ids = Array.isArray(selectedIds) ? selectedIds : [];
      const list = Array.isArray(casesList) ? casesList : [];
      const selected = ids
        .map((id) => list.find((c) => c && c.id === id))
        .filter(Boolean)
        .map(normalizeCase);

      const rows = [
        { label: '案件編號', values: selected.map((c) => c.id) },
        { label: '監督領域', values: selected.map((c) => (DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer).label) },
        { label: '標的名稱', values: selected.map((c) => c.title) },
        { label: '平台／路段', values: selected.map((c) => c.platform) },
        { label: '主管機關與文號', values: selected.map((c) => `${c.agency} ${c.letterNo}`) },
        { label: '發函日期', values: selected.map((c) => c.letterDate || '未載明') },
        { label: '公文性質', values: selected.map((c) => c.docType || '行政勸導') },
        { label: '最近實測狀態', values: selected.map((c) => getVerifyMeta(deriveVerificationSummary(c).effectiveStatus).label) },
        { label: '正式處分狀態', values: selected.map((c) => (c.officialEnforcement && c.officialEnforcement.status === 'penalized') ? `已查核處分（${c.officialEnforcement.decisionNo}）` : '僅止於行政勸導／陳情') },
        { label: 'FNV-1a 雜湊', values: selected.map((c) => c.integrityHash) }
      ];
      return { cases: selected, rows };
    }

    function buildComparisonMarkdown(matrix) {
      if (!matrix || !matrix.cases || matrix.cases.length === 0) return '';
      const header = '| 比較項目 | ' + matrix.cases.map((c) => c.id).join(' | ') + ' |';
      const sep = '| :--- | ' + matrix.cases.map(() => ':---').join(' | ') + ' |';
      const body = matrix.rows.map((r) => '| ' + r.label + ' | ' + r.values.map((v) => String(v || '').replace(/\|/g, '｜')).join(' | ') + ' |');
      return [header, sep, ...body, '', '> 註：本對照表僅呈現公開收錄之客觀欄位與實測狀態，不構成主管機關違法或裁罰認定。'].join('\n');
    }

    const WATCHLIST_KEY = 'yellow_card_watchlist_v12';


    // v1.5: XSS-safe Search Term Highlighter (escapes HTML before wrapping matches)

    // v6.0: Taiwan Traditional Chinese & Full/Half-Width Search Normalizer (台/臺 + NFKC)
    function normalizeSearchText(str) {
      return String(str == null ? '' : str)
        .normalize('NFKC')
        .replace(/臺/g, '台')
        .toLowerCase()
        .trim();
    }

    // v6.0: Taiwan Freedom of Government Information Law (政府資訊公開法) Formal Request Builder
    function buildFoiaRequestText(rawCase, requestDateStr) {
      const c = normalizeCase(rawCase);
      const reqDate = requestDateStr || (typeof todayStr === 'function' ? todayStr() : new Date().toISOString().slice(0, 10));
      const rocReqDate = typeof toRocDate === 'function' ? toRocDate(reqDate) : reqDate;
      const rocLetterDate = typeof toRocDate === 'function' ? toRocDate(c.letterDate) : (c.letterDate || '未載明');
      const timelineLines = (c.timeline || [])
        .map((t, i) => `  ${i + 1}. ${t.date || ''} [${t.epistemic || '紀錄'}] ${t.note || ''}`)
        .join('\n');

      return [
        '【政府資訊公開申請書（參考範本）】',
        '',
        `受文機關：${c.agency || '（請填寫主管機關全銜）'}`,
        `申請日期：${rocReqDate}`,
        '申請人姓名／聯絡方式：（請於送件前自行填寫，切勿公開張貼於網路）',
        '',
        '一、法源依據：',
        '    依《政府資訊公開法》第 5 條、第 9 條及第 10 條規定，申請提供貴機關既有之公開政府資訊（去個資化版本即可）。',
        '',
        '二、申請公開之政府資訊標的：',
        `    1. 案關公文／陳情案號：${c.letterNo || '（請填寫）'}（原發函／收文日：${rocLetterDate}）`,
        `    2. 案關標的與平台／地點：${c.title}（${c.platform}）`,
        `    3. 請求提供內容：上開案件經貴機關行政勸導／處理後，業者或相關單位是否已回覆改善情形、貴機關有無後續複查紀錄，以及是否已另案作成行政處分（請依法遮蔽自然人個資及營業秘密後提供）。`,
        '',
        '三、公開檔案庫客觀時間軸參考（非主管機關認定）：',
        timelineLines || '  （尚無時間軸紀錄）',
        '',
        `四、備註：本申請書由「黃牌接力板」公開檔案庫（案件編號 ${c.id}｜雜湊 ${c.integrityHash}）協助產生，僅供公民依法行使資訊近用權。`
      ].join('\n');
    }

    function highlightSearchText(text, query) {
      const safeText = escapeHtml(text || '');
      const q = String(query || '').trim();
      if (!q) return safeText;
      const escapedQ = escapeHtml(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      try {
        return safeText.replace(new RegExp(`(${escapedQ})`, 'gi'), '<mark class="bg-amber-200/80 text-zinc-900 rounded px-0.5">$1</mark>');
      } catch (e) {
        return safeText;
      }
    }

    // v1.6: Duplicate Official Letter / Source URL Detector
    function findDuplicateCases(casesList, candidate) {
      const list = Array.isArray(casesList) ? casesList : [];
      const candLetter = normalizeSearchText((candidate && candidate.letterNo) || '').replace(/\s+/g, '');
      const candUrl = String((candidate && candidate.productUrl) || '').trim().toLowerCase();
      const matches = [];
      for (const item of list) {
        if (!item) continue;
        const itemLetter = normalizeSearchText(item.letterNo || '').replace(/\s+/g, '');
        const itemUrl = String(item.productUrl || '').trim().toLowerCase();
        const letterHit = Boolean(candLetter && itemLetter && candLetter === itemLetter);
        const urlHit = Boolean(candUrl && itemUrl && candUrl === itemUrl);
        if (letterHit || urlHit) {
          matches.push({
            id: item.id,
            title: item.title,
            reason: letterHit && urlHit ? '公文字號與來源網址皆重複' : (letterHit ? '公文字號重複' : '來源網址重複')
          });
        }
      }
      return { hasDuplicate: matches.length > 0, matches };
    }

    // v1.6: Safe Batch Import Diff & PII Pre-check Analyzer
    function analyzeBatchImport(existingCases, incomingCases) {
      const existing = Array.isArray(existingCases) ? existingCases : [];
      const incoming = Array.isArray(incomingCases) ? incomingCases : [];
      let newCount = 0;
      let duplicateCount = 0;
      let invalidCount = 0;
      let piiBlockedCount = 0;
      const accepted = [];

      for (const raw of incoming) {
        if (!raw || typeof raw !== 'object' || !raw.title || !raw.letterNo) {
          invalidCount++;
          continue;
        }
        const pii = detectPii([raw.title, raw.summary, raw.agencyReplyExcerpt].filter(Boolean).join('\n'));
        if (pii.length > 0) {
          piiBlockedCount++;
          continue;
        }
        const dup = findDuplicateCases(existing, raw);
        if (dup.hasDuplicate) {
          duplicateCount++;
          continue;
        }
        newCount++;
        accepted.push(normalizeCase(raw));
      }
      return { newCount, duplicateCount, invalidCount, piiBlockedCount, accepted };
    }


    // v4.0: Related Cases Cross-Linking Index (same platform/location or same agency)
    function buildRelatedCasesIndex(casesList, targetCase) {
      if (!targetCase || !Array.isArray(casesList)) return [];
      const targetPlatform = String(targetCase.platform || '').trim().toLowerCase();
      const targetAgency = String(targetCase.agency || '').trim().toLowerCase();
      const related = [];
      for (const item of casesList) {
        if (!item || item.id === targetCase.id) continue;
        const reasons = [];
        if (targetPlatform && String(item.platform || '').trim().toLowerCase() === targetPlatform) {
          reasons.push('同平台／路段');
        }
        if (targetAgency && String(item.agency || '').trim().toLowerCase() === targetAgency) {
          reasons.push('同主管機關');
        }
        if (reasons.length > 0) {
          related.push({ id: item.id, title: item.title, letterNo: item.letterNo, reasons });
        }
      }
      return related.slice(0, 6);
    }

    function toggleWatchId(watchList, caseId) {
      const id = String(caseId || '').trim();
      const set = new Set(Array.isArray(watchList) ? watchList : []);
      if (!id) return Array.from(set);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      return Array.from(set);
    }

    function serializeFiltersToHash(filters) {
      const f = filters || {};
      const params = new URLSearchParams();
      if (f.domain && f.domain !== 'all') params.set('domain', f.domain);
      if (f.status && f.status !== 'all') params.set('status', f.status);
      if (f.agency && f.agency !== 'all') params.set('agency', f.agency);
      if (f.search && String(f.search).trim()) params.set('q', String(f.search).trim());
      if (f.onlyWatched) params.set('watched', '1');
      if (f.onlyPenalized) params.set('penalized', '1');
      if (f.sortBy && f.sortBy !== 'newest' && ['oldest', 'relays', 'last_checked'].includes(f.sortBy)) {
        params.set('sort', f.sortBy);
      }
      const qs = params.toString();
      return qs ? '#' + qs : '';
    }

    function parseFiltersFromHash(hashStr) {
      const raw = String(hashStr || '').replace(/^#/, '');
      if (!raw || raw.startsWith('case=')) return null;
      const params = new URLSearchParams(raw);
      const out = {};
      if (params.has('domain')) out.domain = params.get('domain');
      if (params.has('status')) out.status = params.get('status');
      if (params.has('agency')) out.agency = params.get('agency');
      if (params.has('q')) out.search = params.get('q');
      if (params.get('watched') === '1') out.onlyWatched = true;
      if (params.get('penalized') === '1') out.onlyPenalized = true;
      const s = params.get('sort');
      if (s && ['newest', 'oldest', 'relays', 'last_checked'].includes(s)) out.sortBy = s;
      return Object.keys(out).length ? out : null;
    }


    // v5.0: Standalone Print-Ready Civic Dossier HTML Exporter (Zero-CDN, XSS-safe)
    function buildDossierHtml(rawCase) {
      const c = normalizeCase(rawCase);
      const dMeta = DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer;
      const sum = deriveVerificationSummary(c);
      const meta = getVerifyMeta(sum.effectiveStatus);
      const isPenalized = c.officialEnforcement && c.officialEnforcement.status === 'penalized';
      const legalStatusText = isPenalized
        ? `已查核正式處分：${c.officialEnforcement.decisionNo}`
        : '目前僅止於行政勸導／陳情紀錄（非主管機關違法或裁罰認定）';

      const tlRows = (c.timeline || []).map((t) => `
        <tr>
          <td>${escapeHtml(t.date || '')}</td>
          <td>${escapeHtml(t.actor || '')}</td>
          <td>${escapeHtml(t.epistemic || '')}</td>
          <td>${escapeHtml(t.note || '')}</td>
        </tr>`).join('');

      return `<!DOCTYPE html>
<html lang="zh-Hant-TW">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(c.id)}｜${escapeHtml(c.title)} — 黃牌接力板公開簡報</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Noto Sans TC", "Microsoft JhengHei", sans-serif; max-width: 820px; margin: 24px auto; padding: 0 20px; color: #18181b; line-height: 1.6; }
    .banner { background: #18181b; color: #f4f4f5; padding: 8px 12px; font-size: 12px; border-radius: 6px; margin-bottom: 18px; }
    h1 { font-size: 20px; margin: 0 0 8px; }
    .meta { font-size: 12px; color: #52525b; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 13px; }
    th, td { border: 1px solid #d4d4d8; padding: 8px 10px; text-align: left; vertical-align: top; }
    th { background: #f4f4f5; width: 150px; }
    .box { border: 1px solid #e4e4e7; background: #fafaf9; padding: 12px; border-radius: 8px; margin: 12px 0; font-size: 13px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    @media print { body { margin: 0; padding: 0; } }
  </style>
</head>
<body>
  <div class="banner">民間獨立公民科技檔案庫（非政府官方網站）｜本簡報僅呈現去個資公開事實與實測軌跡，不作違法定罪判斷</div>
  <h1>${escapeHtml(c.title)}</h1>
  <div class="meta">案件編號：<span class="mono">${escapeHtml(c.id)}</span> ｜ 領域：${escapeHtml(dMeta.label)} ｜ 最近實測：${escapeHtml(meta.label)} ｜ FNV-1a 雜湊：<span class="mono">${escapeHtml(c.integrityHash)}</span></div>
  <table>
    <tr><th>銷售平台／地點</th><td>${escapeHtml(c.platform || '')}</td></tr>
    <tr><th>主管機關與文號</th><td>${escapeHtml(c.agency || '')} ${escapeHtml(c.letterNo || '')}（發函日：${escapeHtml(c.letterDate || '未載明')}）</td></tr>
    <tr><th>法律地位分層</th><td>${escapeHtml(legalStatusText)}</td></tr>
    <tr><th>原始來源網址</th><td><a href="${escapeHtml(safeHref(c.productUrl))}" rel="noopener noreferrer">${escapeHtml(safeHref(c.productUrl))}</a></td></tr>
    <tr><th>客觀事實摘要</th><td>${escapeHtml(c.summary || '')}</td></tr>
  </table>
  ${c.agencyReplyExcerpt ? `<div class="box"><strong>政府機關正式回覆摘錄（去個資版）：</strong><br/>${escapeHtml(c.agencyReplyExcerpt)}</div>` : ''}
  <h2>時間軸與接力實測紀錄</h2>
  <table>
    <thead><tr><th style="width:100px">日期</th><th style="width:120px">紀錄者</th><th style="width:120px">事實分層</th><th>內容</th></tr></thead>
    <tbody>${tlRows}</tbody>
  </table>
</body>
</html>`;
    }

    // v5.0: In-Browser Local Ledger Self-Diagnostics (PII, Duplicates, Unsafe URLs, Quota)

    // v8.0: Wayback Machine One-Click Archival Link Builder & Link-Rot Coverage Analyzer

    // v9.0: Zero-Dependency XSS-Safe Text Diff Visualizer (LCS token diff)

    // v9.2: RFC-4180 CSV Row Parser (supports round-trip of exported public CSV & strips formula-guard quote)
    function parseCsvRows(csvText) {
      const s = String(csvText || '').replace(/^\uFEFF/, '');
      const rows = [];
      let row = [];
      let cell = '';
      let inQuotes = false;
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (inQuotes) {
          if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
          else if (ch === '"') { inQuotes = false; }
          else { cell += ch; }
        } else {
          if (ch === '"') { inQuotes = true; }
          else if (ch === ',') { row.push(cell); cell = ''; }
          else if (ch === '\r' && s[i + 1] === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; i++; }
          else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
          else { cell += ch; }
        }
      }
      if (cell.length > 0 || row.length > 0) { row.push(cell); rows.push(row); }
      return rows;
    }

    // v9.4: Objective Elapsed Days Distribution Stats (min / median / max for persists cases)

    // v10.3: Convert exported Public CSV rows back into normalized case objects (strips leading formula-guard quote)
    function importPublicCsvToCases(csvText) {
      const rows = parseCsvRows(csvText);
      if (rows.length < 2) return [];
      const header = rows[0].map((h) => String(h || '').trim());
      const col = (name) => header.indexOf(name);
      const iId = col('案件編號');
      const iTitle = col('標的名稱');
      const iLetter = col('公文或案號');
      if (iTitle === -1 || iLetter === -1) return [];
      const unguard = (v) => {
        const s = String(v == null ? '' : v).trim();
        return /^'[=+\-@\t]/.test(s) ? s.slice(1) : s;
      };
      const domainFromLabel = (lbl) => {
        if (String(lbl).includes('交通')) return 'traffic';
        if (String(lbl).includes('噪音')) return 'noise';
        return 'consumer';
      };
      const out = [];
      for (let r = 1; r < rows.length; r++) {
        const row = rows[r];
        if (!row || row.length < 3) continue;
        const title = unguard(row[iTitle]);
        const letterNo = unguard(row[iLetter]);
        if (!title || !letterNo) continue;
        out.push(normalizeCase({
          id: iId !== -1 && unguard(row[iId]) ? unguard(row[iId]) : `YC-CSV-${r}`,
          domain: col('領域') !== -1 ? domainFromLabel(unguard(row[col('領域')])) : 'consumer',
          title,
          platform: col('平台或路段') !== -1 ? unguard(row[col('平台或路段')]) : '',
          sku: col('規格或時段') !== -1 ? unguard(row[col('規格或時段')]) : '',
          category: col('分類') !== -1 ? unguard(row[col('分類')]) : '消費行政勸導',
          agency: col('主管機關') !== -1 ? unguard(row[col('主管機關')]) : '',
          letterNo,
          letterDate: col('發文日期') !== -1 ? unguard(row[col('發文日期')]) : '',
          docType: col('公文性質') !== -1 ? unguard(row[col('公文性質')]) : '',
          productUrl: col('來源網址') !== -1 ? unguard(row[col('來源網址')]) : '',
          waybackUrl: col('網頁存檔網址') !== -1 ? unguard(row[col('網頁存檔網址')]) : '',
          summary: col('客觀差異摘要') !== -1 ? unguard(row[col('客觀差異摘要')]) : ''
        }));
      }
      return out;
    }

    // v10.7: Conflict-Safe Timeline Merger (preserves both remote updates & local unsynced checks)
    function mergeCaseTimelines(localTimeline, remoteTimeline) {
      const seen = new Set();
      const combined = [];
      for (const item of [...(Array.isArray(remoteTimeline) ? remoteTimeline : []), ...(Array.isArray(localTimeline) ? localTimeline : [])]) {
        if (!item) continue;
        const key = `${item.date || ''}|${item.actor || ''}|${item.type || ''}|${String(item.note || '').trim()}`;
        if (!seen.has(key)) {
          seen.add(key);
          combined.push(item);
        }
      }
      return combined.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    }

    function computeElapsedStats(casesList, refDateStr) {
      const list = Array.isArray(casesList) ? casesList : [];
      const ref = refDateStr || (typeof todayStr === 'function' ? todayStr() : new Date().toISOString().slice(0, 10));
      const days = [];
      for (const raw of list) {
        const c = normalizeCase(raw);
        if (deriveVerificationSummary(c).effectiveStatus === 'persists' && c.letterDate) {
          const d = daysBetween(c.letterDate, ref);
          if (typeof d === 'number' && !Number.isNaN(d) && d >= 0) days.push(d);
        }
      }
      days.sort((a, b) => a - b);
      if (days.length === 0) return { sampleCount: 0, minDays: 0, medianDays: 0, maxDays: 0 };
      const mid = Math.floor(days.length / 2);
      const medianDays = days.length % 2 === 1 ? days[mid] : Math.round((days[mid - 1] + days[mid]) / 2);
      return { sampleCount: days.length, minDays: days[0], medianDays, maxDays: days[days.length - 1] };
    }

    // v9.6: Luhn Checksum Validator for 16-digit Payment Card Numbers (prevents order-receipt PII leaks)
    function isValidLuhnCard(digits) {
      const d = String(digits || '').replace(/\D/g, '');
      if (d.length < 13 || d.length > 19) return false;
      let sum = 0;
      let alt = false;
      for (let i = d.length - 1; i >= 0; i--) {
        let n = parseInt(d[i], 10);
        if (alt) { n *= 2; if (n > 9) n -= 9; }
        sum += n;
        alt = !alt;
      }
      return sum % 10 === 0;
    }

    function computeTextDiffHtml(beforeText, afterText) {
      const a = Array.from(String(beforeText || ''));
      const b = Array.from(String(afterText || ''));
      if (a.length > 400 || b.length > 400) {
        return `<del class="bg-rose-100 text-rose-900 line-through px-0.5">${escapeHtml(beforeText)}</del> → <ins class="bg-emerald-100 text-emerald-900 no-underline px-0.5">${escapeHtml(afterText)}</ins>`;
      }
      const m = a.length, n = b.length;
      const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
      for (let i = m - 1; i >= 0; i--) {
        for (let j = n - 1; j >= 0; j--) {
          dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
      const chunks = [];
      const pushOp = (op, ch) => {
        if (chunks.length && chunks[chunks.length - 1].op === op) chunks[chunks.length - 1].text += ch;
        else chunks.push({ op, text: ch });
      };
      let i = 0, j = 0;
      while (i < m && j < n) {
        if (a[i] === b[j]) { pushOp('eq', a[i]); i++; j++; }
        else if (dp[i + 1][j] >= dp[i][j + 1]) { pushOp('del', a[i]); i++; }
        else { pushOp('ins', b[j]); j++; }
      }
      while (i < m) pushOp('del', a[i++]);
      while (j < n) pushOp('ins', b[j++]);
      return chunks.map((c) => {
        const s = escapeHtml(c.text);
        if (c.op === 'del') return `<del class="bg-rose-100 text-rose-900 line-through">${s}</del>`;
        if (c.op === 'ins') return `<ins class="bg-emerald-100 text-emerald-900 no-underline">${s}</ins>`;
        return s;
      }).join('');
    }

    // v9.0: Pure Private Vault Wipe Helper (for shared/public computers)
    function createEmptyPrivateVaultState() {
      return {};
    }

    function buildWaybackSaveUrl(rawUrl) {
      const safe = safeHref(rawUrl);
      if (safe === '#') return '';
      return 'https://web.archive.org/save/' + encodeURI(safe);
    }

    function analyzeArchiveCoverage(casesList) {
      const list = Array.isArray(casesList) ? casesList : [];
      const total = list.length;
      const archived = list.filter((c) => c && c.waybackUrl && safeHref(c.waybackUrl) !== '#').length;
      const coveragePct = total === 0 ? 0 : Math.round((archived / total) * 100);
      return { total, archived, unarchived: total - archived, coveragePct };
    }

    function runSelfDiagnostics(casesList, vaultObj, watchlist) {
      const list = Array.isArray(casesList) ? casesList : [];
      const issues = [];
      const seenLetters = new Set();

      for (const raw of list) {
        const c = normalizeCase(raw);
        const pii = detectPii([c.title, c.summary, c.agencyReplyExcerpt, c.platform].filter(Boolean).join('\n'));
        if (pii.length > 0) {
          issues.push({ level: 'error', id: c.id, message: `疑似含未遮罩個資（${pii.map((x) => x.type).join('、')}）` });
        }
        const normLetter = String(c.letterNo || '').replace(/\s+/g, '').trim();
        if (normLetter) {
          if (seenLetters.has(normLetter)) {
            issues.push({ level: 'warn', id: c.id, message: `公文字號重複（${normLetter}）` });
          }
          seenLetters.add(normLetter);
        }
        if (safeHref(c.productUrl) === '#') {
          issues.push({ level: 'error', id: c.id, message: '來源網址無效或非 http/https 協定' });
        }
      }

      const usage = estimateStorageUsage(list, vaultObj || {});
      if (usage.nearLimit) {
        issues.push({ level: 'warn', id: 'STORAGE', message: `本機儲存空間已使用 ${usage.pct}%，建議加密備份並清理舊截圖` });
      }
      return {
        ok: issues.filter((i) => i.level === 'error').length === 0,
        totalCases: list.length,
        vaultCount: Object.keys(vaultObj || {}).length,
        watchCount: Array.isArray(watchlist) ? watchlist.length : 0,
        storagePct: usage.pct,
        archiveCoveragePct: analyzeArchiveCoverage(list).coveragePct,
        issues
      };
    }


    // v13.0: Local vs Remote Sync Diff Analyzer (identifies unsynced local drafts & new remote records)

    // v14.0: Zero-Library Accessible Status Distribution Stacked Bar HTML

    // v15.0: Timeline Epistemic Category Filter (all / government / observation / correction)
    function filterTimelineByCategory(timeline, category) {
      const list = Array.isArray(timeline) ? timeline : [];
      if (!category || category === 'all') return list;
      return list.filter((t) => {
        if (!t) return false;
        if (category === 'government') return t.type === 'warning' || t.type === 'enforcement' || String(t.epistemic || '').includes('政府');
        if (category === 'correction') return t.type === 'correction' || String(t.epistemic || '').includes('澄清');
        if (category === 'observation') return t.type === 'report' || t.type === 'relay' || String(t.type || '').startsWith('check_') || String(t.epistemic || '').includes('實測');
        return true;
      });
    }

    // v16.0: Reusable Epistemic Timeline List Renderer (XSS-safe, zero inline handlers)
    function renderTimelineItemsHtml(timeline) {
      const items = Array.isArray(timeline) ? timeline : [];
      if (items.length === 0) {
        return '<li class="text-xs text-zinc-400 py-2">此事實分層目前尚無紀錄。</li>';
      }
      return items.map((t) => {
        if (!t || typeof t !== 'object') return '';
        const dotCls = t.type === 'warning'
          ? 'bg-amber-500'
          : (t.type === 'relay' || t.type === 'check_persists')
            ? 'bg-rose-600'
            : t.type === 'check_modified'
              ? 'bg-emerald-600'
              : t.type === 'correction'
                ? 'bg-blue-600'
              : t.type === 'enforcement'
                ? 'bg-indigo-600'
              : t.type === 'check_delisted' || t.type === 'check_unreproducible'
                ? 'bg-zinc-500'
                : 'bg-zinc-400';
        const safeArch = t.archiveUrl ? escapeHtml(safeHref(t.archiveUrl)) : '';
        const safeShot = t.screenshot ? escapeHtml(safeImageDataUrl(t.screenshot)) : '';
        return `
          <li class="relative pl-5 pb-4 last:pb-0 border-l hairline ml-1.5">
            <span class="w-2.5 h-2.5 rounded-full ${dotCls} absolute -left-[5.5px] top-1 ring-4 ring-white"></span>
            <div class="flex flex-wrap items-center gap-2 text-xs">
              <span class="font-semibold text-zinc-900 tabular-nums">${escapeHtml(t.date || '')}</span>
              <span class="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-medium text-[11px]">${escapeHtml(t.actor || '')}</span>
              ${t.epistemic ? `<span class="px-1.5 py-0.5 rounded border hairline bg-white text-zinc-500 text-[10px]">${escapeHtml(t.epistemic)}</span>` : ''}
            </div>
            <p class="text-xs text-zinc-600 mt-1 leading-relaxed">${escapeHtml(t.note || '')}</p>
            ${safeArch && safeArch !== '#' ? `<a href="${safeArch}" target="_blank" rel="noopener noreferrer" class="inline-block mt-1 text-[11px] text-blue-700 hover:underline">實測存檔：${escapeHtml(t.archiveUrl)}</a>` : ''}
            ${safeShot ? `<button type="button" aria-label="放大檢視實測截圖" data-lightbox-src="${safeShot}" class="mt-2 rounded-md overflow-hidden border hairline block"><img src="${safeShot}" alt="實測截圖" class="h-20 w-auto object-cover" /></button>` : ''}
          </li>
        `;
      }).join('');
    }

    // v17.0: Single-Case Chronological Audit Trail CSV (timeline + revisions, UTF-8 BOM + formula-injection safe)
    function buildRevisionAuditCsv(c) {
      const norm = normalizeCase(c || {});
      const headers = ['案件編號', '紀錄類別', '日期', '行為主體', '事實分層／動作', '客觀內容摘錄', '存檔連結'];
      const rows = [headers.map(csvSafeCell).join(',')];
      const tl = Array.isArray(norm.timeline) ? norm.timeline : [];
      for (const t of tl) {
        if (!t || typeof t !== 'object') continue;
        rows.push([
          norm.id,
          '時間軸',
          t.date || '',
          t.actor || '',
          t.epistemic || t.type || '',
          t.note || '',
          safeHref(t.archiveUrl) === '#' ? '' : (t.archiveUrl || '')
        ].map(csvSafeCell).join(','));
      }
      const revs = Array.isArray(norm.revisions) ? norm.revisions : [];
      for (const r of revs) {
        if (!r || typeof r !== 'object') continue;
        rows.push([
          norm.id,
          '稽核修訂軌跡',
          r.at || '',
          r.actor || '',
          '修訂紀錄',
          r.action || '',
          ''
        ].map(csvSafeCell).join(','));
      }
      return '\uFEFF' + rows.join('\r\n') + '\r\n';
    }

    // v15.0: Batch Civic Briefing Markdown Generator for Filtered Cases (journalists / councilors)
    function buildMultiCaseBriefingMd(casesList, heading = '黃牌接力板｜篩選案件公開簡報') {
      const list = (Array.isArray(casesList) ? casesList : []).map(normalizeCase);
      const stats = buildAggregateStats(list);
      const lines = [
        `# ${heading}`,
        '',
        `> 民間獨立公民科技公開檔案庫（非政府官方網站）。本簡報僅彙整去個資公開公文與實測紀錄，不構成主管機關違法或裁罰認定。`,
        '',
        `- 收錄案件總數：**${stats.totalCases}** 筆`,
        `- 實測仍在：${stats.byStatus.persists}｜待複查：${stats.byStatus.unchecked}｜已改善：${stats.byStatus.modified}｜已下架：${stats.byStatus.delisted}｜矛盾待複查：${stats.byStatus.contested}`,
        `- 正式處分已查核：${stats.byEnforcement.penalized} 筆｜僅止於行政勸導／陳情：${stats.byEnforcement.advisory_only} 筆`,
        '',
        '| 編號 | 領域 | 標的名稱 | 平台／路段 | 主管機關與文號 | 發函日 | 最近實測 | 雜湊 |',
        '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |'
      ];
      for (const c of list) {
        const dMeta = DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer;
        const eff = getVerifyMeta(deriveVerificationSummary(c).effectiveStatus).label;
        const safeCell = (v) => String(v || '').replace(/\|/g, '｜').replace(/\r?\n/g, ' ');
        lines.push(`| ${safeCell(c.id)} | ${safeCell(dMeta.label)} | ${safeCell(c.title)} | ${safeCell(c.platform)} | ${safeCell(c.agency)} ${safeCell(c.letterNo)} | ${safeCell(c.letterDate)} | ${safeCell(eff)} | \`${safeCell(c.integrityHash)}\` |`);
      }
      return lines.join('\n') + '\n';
    }

    function buildStatusBarHtml(casesList) {
      const stats = buildAggregateStats(casesList);
      const total = stats.totalCases || 0;
      if (total === 0) return '';
      const segs = [
        { key: 'persists', label: '實測仍在', color: 'bg-rose-600' },
        { key: 'unchecked', label: '待複查', color: 'bg-amber-500' },
        { key: 'modified', label: '已改善', color: 'bg-emerald-600' },
        { key: 'delisted', label: '已下架／無法重現', color: 'bg-zinc-400' },
        { key: 'contested', label: '矛盾待複查', color: 'bg-violet-600' }
      ].map((s) => ({ ...s, count: stats.byStatus[s.key] || 0, pct: Math.round(((stats.byStatus[s.key] || 0) / total) * 100) }))
       .filter((s) => s.count > 0);

      const bars = segs.map((s) => `<div class="${s.color} h-2" style="width:${s.pct}%" title="${escapeHtml(s.label)}：${s.count} 筆（${s.pct}%）"></div>`).join('');
      const legend = segs.map((s) => `<span class="inline-flex items-center gap-1 text-[11px] text-zinc-600"><span class="w-2 h-2 rounded-full ${s.color}"></span>${escapeHtml(s.label)} ${s.count}（${s.pct}%）</span>`).join('');
      return `<div id="status-dist-bar" aria-label="公開案件實測狀態分布" class="mb-3 space-y-1.5"><div class="w-full h-2 rounded-full overflow-hidden flex bg-zinc-200">${bars}</div><div class="flex flex-wrap gap-x-3 gap-y-1">${legend}</div></div>`;
    }

    function computeLedgerSyncDiff(localCases, remoteCases) {
      const keyOf = (c) => (c && c.letterNo ? normalizeSearchText(c.letterNo).replace(/\s+/g, '') : (c && c.id) || '');
      const localMap = new Map((Array.isArray(localCases) ? localCases : []).map((c) => [keyOf(c), normalizeCase(c)]));
      const remoteMap = new Map((Array.isArray(remoteCases) ? remoteCases : []).map((c) => [keyOf(c), normalizeCase(c)]));
      const onlyLocal = [];
      const onlyRemote = [];
      const shared = [];
      for (const [k, lc] of localMap.entries()) {
        if (!remoteMap.has(k)) onlyLocal.push(lc.id);
        else shared.push(lc.id);
      }
      for (const [k, rc] of remoteMap.entries()) {
        if (!localMap.has(k)) onlyRemote.push(rc.id);
      }
      return { onlyLocal, onlyRemote, shared };
    }

    // v13.0: Crisp Neutral Social Share Builder (<280 chars for LINE / Threads / PTT)
    function buildShortShareText(rawCase) {
      const c = normalizeCase(rawCase);
      const dMeta = DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer;
      const eff = getVerifyMeta(deriveVerificationSummary(c).effectiveStatus).label;
      const isPen = c.officialEnforcement && c.officialEnforcement.status === 'penalized';
      const statusTag = isPen ? `已查核處分(${c.officialEnforcement.decisionNo})` : '行政勸導/陳情(非違法認定)';
      const shortTitle = String(c.title || '').length > 42 ? String(c.title).slice(0, 41) + '…' : String(c.title || '');
      return `【黃牌接力板｜${dMeta.label}】${shortTitle}｜${c.agency} ${c.letterNo}｜${statusTag}｜最近實測：${eff}｜來源：${safeHref(c.productUrl)} #${c.id}`;
    }

    function buildCitationBlock(rawCase) {
      const c = normalizeCase(rawCase);
      const dMeta = DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer;
      const sum = deriveVerificationSummary(c);
      const meta = getVerifyMeta(sum.effectiveStatus);
      const isPenalized = c.officialEnforcement && c.officialEnforcement.status === 'penalized';
      const legalLine = isPenalized
        ? `已查核正式處分（${c.officialEnforcement.decisionNo}，官方來源：${c.officialEnforcement.decisionUrl}）`
        : '目前僅止於行政勸導／陳情紀錄，非主管機關違法或裁罰認定';
      return [
        `【黃牌接力板｜公開檔案引用】${c.id}（${dMeta.label}）`,
        `標的：${c.title}（${c.platform}）`,
        `主管機關與公文字號：${c.agency} ${c.letterNo}（發函日：${c.letterDate || '未載明'}）`,
        `法律地位分層：${legalLine}`,
        `最近實測狀態：${meta.label}（最後複查：${c.lastCheckedDate || '尚無'}）`,
        `原始來源：${safeHref(c.productUrl)}`,
        c.waybackUrl ? `Wayback 存檔：${safeHref(c.waybackUrl)}` : '',
        `FNV-1a 完整性雜湊：${c.integrityHash}`
      ].filter(Boolean).join('\n');
    }

    function buildStatsJson(stats) {
      return JSON.stringify(stats, null, 2);
    }



    const OFFICIAL_ENFORCEMENT_PORTALS = {
      consumer: { label: '公平會行政決定公開查詢', url: 'https://www.ftc.gov.tw/internet/enterprise/decision/decisionList.aspx' },
      traffic: { label: '交通部 168 違停舉發法規說明', url: 'https://168.motc.gov.tw/theme/news/post/2205062003495' },
      noise: { label: '環境部公害污染陳情與噪音查詢', url: 'https://ww3.moenv.gov.tw/' }
    };

    function validateOfficialEnforcement(raw) {
      const e = raw && typeof raw === 'object' ? raw : {};
      const status = ['none', 'advisory_only', 'penalized'].includes(e.status) ? e.status : 'advisory_only';
      const decisionNo = String(e.decisionNo || '').trim();
      const decisionDate = String(e.decisionDate || '').trim();
      const decisionUrl = String(e.decisionUrl || '').trim();
      const summary = String(e.summary || '').trim();

      if (status === 'penalized') {
        if (!decisionNo) {
          return { ok: false, error: '登錄「已遭正式處分」必須填寫主管機關處分書字號。' };
        }
        if (!decisionUrl || !isSafePublicHttpsUrl(decisionUrl)) {
          return { ok: false, error: '登錄「已遭正式處分」必須附上公開可查之 https:// 官方處分書網址。' };
        }
      }
      if (decisionUrl && !isSafePublicHttpsUrl(decisionUrl)) {
        return { ok: false, error: '官方處分網址必須為公開 https:// 網址。' };
      }
      return {
        ok: true,
        value: { status, decisionNo, decisionDate, decisionUrl, summary }
      };
    }

    function applyOfficialEnforcementUpdate(caseObj, input, actor, dateStr) {
      if (!caseObj || typeof caseObj !== 'object') {
        return { ok: false, error: '找不到目標案件紀錄。' };
      }
      const val = validateOfficialEnforcement({
        status: 'penalized',
        decisionNo: input && input.decisionNo,
        decisionDate: (input && input.decisionDate) || dateStr || '',
        decisionUrl: input && input.decisionUrl,
        summary: input && input.summary
      });
      if (!val.ok) return val;

      const scanText = [val.value.decisionNo, val.value.summary].filter(Boolean).join('\n');
      const pii = detectPii(scanText);
      if (pii.length > 0) {
        return { ok: false, error: '處分摘錄疑似含未遮罩個資（' + pii.map((x) => x.type).join('、') + '），請去識別化後再送出。' };
      }

      const when = dateStr || (typeof todayStr === 'function' ? todayStr() : new Date().toISOString().slice(0, 10));
      const who = String(actor || '匿名查核者').trim() || '匿名查核者';
      const cloned = JSON.parse(JSON.stringify(caseObj));
      cloned.officialEnforcement = val.value;
      cloned.revisions = [
        ...(Array.isArray(cloned.revisions) ? cloned.revisions : []),
        { at: when, actor: who, action: `補登官方正式處分書：${val.value.decisionNo}` }
      ];
      cloned.timeline = [
        ...(Array.isArray(cloned.timeline) ? cloned.timeline : []),
        {
          date: val.value.decisionDate || when,
          actor: cloned.agency || '主管機關',
          type: 'enforcement',
          epistemic: '政府正式處分',
          note: `已查核正式處分書（${val.value.decisionNo}）：${val.value.summary || '主管機關已作成正式行政處分，詳見官方處分公開網址。'}（來源：${val.value.decisionUrl}）`
        }
      ];
      return { ok: true, updated: normalizeCase(cloned) };
    }


    function bytesToBase64(bytes) {
      let binary = '';
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      if (typeof btoa === 'function') return btoa(binary);
      if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
      throw new Error('環境不支援 Base64 編碼');
    }

    function base64ToBytes(b64) {
      if (typeof atob === 'function') {
        const binary = atob(b64);
        const out = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
        return out;
      }
      if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
      throw new Error('環境不支援 Base64 解碼');
    }

    function getCryptoRuntime() {
      const c = (typeof globalThis !== 'undefined' && globalThis.crypto) || (typeof window !== 'undefined' && window.crypto);
      if (!c || !c.subtle) throw new Error('目前環境不支援 Web Crypto API（需 HTTPS 或現代瀏覽器）');
      return c;
    }

    async function deriveAesGcmKey(passphrase, saltBytes, iterations) {
      const c = getCryptoRuntime();
      const enc = new TextEncoder();
      const baseKey = await c.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
      return c.subtle.deriveKey(
        { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
    }

    async function encryptPrivateVault(vaultObj, passphrase) {
      const pw = String(passphrase || '');
      if (pw.length < 8) throw new Error('加密口令至少須 8 個字元。');
      const c = getCryptoRuntime();
      const salt = new Uint8Array(16);
      const iv = new Uint8Array(12);
      c.getRandomValues(salt);
      c.getRandomValues(iv);
      const iterations = 120000;
      const key = await deriveAesGcmKey(pw, salt, iterations);
      const plaintext = new TextEncoder().encode(JSON.stringify(vaultObj || {}));
      const cipherBuf = await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
      return {
        format: 'yc-private-vault-v1',
        kdf: 'PBKDF2-SHA256',
        iterations,
        cipher: 'AES-256-GCM',
        salt: bytesToBase64(salt),
        iv: bytesToBase64(iv),
        ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
        exportedAt: new Date().toISOString()
      };
    }


    function canonicalJsonString(obj) {
      if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
      if (Array.isArray(obj)) return '[' + obj.map(canonicalJsonString).join(',') + ']';
      const keys = Object.keys(obj).sort();
      return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJsonString(obj[k])).join(',') + '}';
    }

    async function computeSha256Hex(str) {
      const c = getCryptoRuntime();
      const bytes = new TextEncoder().encode(String(str || ''));
      const digest = await c.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }

    async function buildEvidenceBundle(rawCase) {
      const c = normalizeCase(rawCase);
      // Explicitly strip any accidental private fields before signing
      const publicPayload = {
        id: c.id,
        domain: c.domain,
        title: c.title,
        platform: c.platform,
        sku: c.sku || '',
        productUrl: safeHref(c.productUrl),
        waybackUrl: c.waybackUrl ? safeHref(c.waybackUrl) : '',
        category: c.category || '',
        pageClaim: c.pageClaim || '',
        specText: c.specText || '',
        summary: c.summary || '',
        agency: c.agency || '',
        docType: c.docType || '',
        letterNo: c.letterNo || '',
        letterDate: c.letterDate || '',
        replyDate: c.replyDate || '',
        verifyStatus: c.verifyStatus || 'unchecked',
        lastCheckedDate: c.lastCheckedDate || '',
        agencyReplyExcerpt: c.agencyReplyExcerpt || '',
        officialEnforcement: c.officialEnforcement || { status: 'advisory_only', decisionNo: '', decisionDate: '', decisionUrl: '', summary: '' },
        revisions: Array.isArray(c.revisions) ? c.revisions : [],
        timeline: Array.isArray(c.timeline) ? c.timeline : [],
        integrityHash: c.integrityHash
      };
      const sha256 = await computeSha256Hex(canonicalJsonString(publicPayload));
      return {
        schema: 'yc-evidence-bundle-v1',
        algorithm: 'SHA-256',
        generatedAt: new Date().toISOString(),
        disclaimer: '本證據包僅保存公開去個資紀錄與時間軸雜湊，不代表主管機關法律判定。',
        sha256,
        record: publicPayload
      };
    }

    async function verifyEvidenceBundle(bundleOrJson) {
      try {
        const b = typeof bundleOrJson === 'string' ? JSON.parse(bundleOrJson) : bundleOrJson;
        if (!b || b.schema !== 'yc-evidence-bundle-v1' || !b.sha256 || !b.record) {
          return { ok: false, reason: '檔案格式不符（需為 yc-evidence-bundle-v1）' };
        }
        const expected = await computeSha256Hex(canonicalJsonString(b.record));
        if (expected !== b.sha256) {
          return { ok: false, reason: 'SHA-256 指紋不符：內容可能已遭修改或損毀', expected, actual: b.sha256 };
        }
        const pii = detectPii(JSON.stringify(b.record));
        return { ok: true, id: b.record.id, sha256: expected, piiCount: pii.length };
      } catch (e) {
        return { ok: false, reason: 'JSON 解析失敗：' + (e.message || '格式錯誤') };
      }
    }

    async function decryptPrivateVault(envelopeOrJson, passphrase) {
      const pw = String(passphrase || '');
      if (!pw) throw new Error('請輸入解密口令。');
      const env = typeof envelopeOrJson === 'string' ? JSON.parse(envelopeOrJson) : envelopeOrJson;
      if (!env || env.format !== 'yc-private-vault-v1' || env.cipher !== 'AES-256-GCM' || !env.salt || !env.iv || !env.ciphertext) {
        throw new Error('加密備份檔格式不符（需為 yc-private-vault-v1）。');
      }
      const c = getCryptoRuntime();
      const salt = base64ToBytes(env.salt);
      const iv = base64ToBytes(env.iv);
      const cipherBytes = base64ToBytes(env.ciphertext);
      const iterations = Number(env.iterations) || 120000;
      const key = await deriveAesGcmKey(pw, salt, iterations);
      let plainBuf;
      try {
        plainBuf = await c.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipherBytes);
      } catch (e) {
        throw new Error('解密失敗：口令錯誤或加密檔已遭竄改。');
      }
      const decoded = new TextDecoder().decode(plainBuf);
      const parsed = JSON.parse(decoded);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('解密後資料結構異常。');
      }
      return parsed;
    }

    function estimateStorageUsage(casesList, vaultObj) {
      const publicBytes = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(JSON.stringify(casesList || [])).length : JSON.stringify(casesList || []).length * 2;
      const privateBytes = typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(JSON.stringify(vaultObj || {})).length : JSON.stringify(vaultObj || {}).length * 2;
      const totalBytes = publicBytes + privateBytes;
      const quotaBytes = 5 * 1024 * 1024;
      const pct = Math.min(100, Math.round((totalBytes / quotaBytes) * 1000) / 10);
      return {
        publicKB: Math.round((publicBytes / 1024) * 10) / 10,
        privateKB: Math.round((privateBytes / 1024) * 10) / 10,
        totalKB: Math.round((totalBytes / 1024) * 10) / 10,
        quotaKB: 5120,
        pct,
        nearLimit: pct >= 75
      };
    }

    function isSafePublicHttpsUrl(urlStr) {
      const s = String(urlStr || '').trim();
      if (!s) return false;
      try {
        const u = new URL(s);
        if (u.protocol !== 'https:') return false;
        const host = u.hostname.toLowerCase();
        if (host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local') || /^10\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(host)) {
          return false;
        }
        return true;
      } catch (e) {
        return false;
      }
    }

    function mergeLedgerRecords(localCases, remoteCases) {
      const merged = (localCases || []).map((c) => normalizeCase(c));
      const byId = new Map(merged.map((c) => [c.id, c]));
      const byLetter = new Map(
        merged.filter((c) => c.letterNo).map((c) => [normalizeSearchText(c.letterNo).replace(/\s+/g, ''), c])
      );
      let added = 0;
      let updated = 0;
      (remoteCases || []).forEach((raw) => {
        if (!raw || !raw.title || !raw.letterNo) return;
        const norm = normalizeCase({ ...raw, syncSource: 'remote' });
        const normLetter = normalizeSearchText(norm.letterNo).replace(/\s+/g, '');
        const existing = byId.get(norm.id) || (normLetter ? byLetter.get(normLetter) : null);
        if (!existing) {
          merged.push(norm);
          byId.set(norm.id, norm);
          if (normLetter) byLetter.set(normLetter, norm);
          added += 1;
        } else {
          const prevLen = (existing.timeline || []).length;
          existing.timeline = mergeCaseTimelines(existing.timeline, norm.timeline);
          const addedEntries = existing.timeline.length - prevLen;
          if (addedEntries > 0) {
            existing.revisions = existing.revisions || [];
            existing.revisions.push({ at: state.refDate || REAL_TODAY, actor: '遠端同步', action: `合併遠端 ${addedEntries} 筆時間軸紀錄` });
            updated += 1;
          }
        }
      });
      return { cases: merged, added, updated };
    }

    function applyMosaicToImageData(imgData, x, y, w, h, blockSize) {
      const bs = Math.max(4, Number(blockSize) || 14);
      const data = imgData.data;
      const width = imgData.width;
      const height = imgData.height;
      const x0 = Math.max(0, Math.floor(x));
      const y0 = Math.max(0, Math.floor(y));
      const x1 = Math.min(width, Math.ceil(x + w));
      const y1 = Math.min(height, Math.ceil(y + h));
      for (let by = y0; by < y1; by += bs) {
        for (let bx = x0; bx < x1; bx += bs) {
          let r = 0, g = 0, b = 0, count = 0;
          const maxY = Math.min(by + bs, y1);
          const maxX = Math.min(bx + bs, x1);
          for (let py = by; py < maxY; py += 1) {
            for (let px = bx; px < maxX; px += 1) {
              const idx = (py * width + px) * 4;
              r += data[idx]; g += data[idx + 1]; b += data[idx + 2]; count += 1;
            }
          }
          if (count === 0) continue;
          const ar = Math.round(r / count), ag = Math.round(g / count), ab = Math.round(b / count);
          for (let py = by; py < maxY; py += 1) {
            for (let px = bx; px < maxX; px += 1) {
              const idx = (py * width + px) * 4;
              data[idx] = ar; data[idx + 1] = ag; data[idx + 2] = ab;
            }
          }
        }
      }
      return imgData;
    }
    const REAL_TODAY = todayStr(); // v25.1：原寫死 '2026-11-25'，使「經過天數」凍結不動

    const DOMAIN_META = {
      consumer: {
        label: '消費行政勸導',
        hint: '紀錄公平會／消保／商品標示之行政勸導書函與商品頁實測',
        defaultAgency: '公平交易委員會',
        defaultPortal: 'https://mailbox.ftc.gov.tw/mailbox',
        privacyTip: '消費領域提醒：請確認截圖與文字不含訂單編號、個人收件地址或帳號資訊。'
      },
      traffic: {
        label: '交通違停陳情',
        hint: '紀錄常態紅黃線違停熱點之 110／1999 報案與警局處理回覆（嚴禁公開車牌）',
        defaultAgency: '地方警察局／交通局（110／1999）',
        defaultPortal: 'https://168.motc.gov.tw/theme/news/post/2205062003495',
        privacyTip: '交通領域法規與隱私提醒：依《道交條例》第 7 條之 1，一般路旁紅黃線違停須撥打 110 請員警到場處理（路口 10m 內、公車招呼站等法定項目始得檢舉）；公開紀錄嚴禁揭露個人車牌號碼。'
      },
      noise: {
        label: '環境噪音公害',
        hint: '紀錄環境部公害陳情案號（ww3.moenv.gov.tw）、稽查回覆與持續實測',
        defaultAgency: '環境部／地方環保局',
        defaultPortal: 'https://ww3.moenv.gov.tw/',
        privacyTip: '噪音領域提醒：請以路段或公開營業場所名稱描述，勿揭露私人住宅門牌號碼與個人姓名。'
      }
    };

    const AGENCY_PORTALS = {
      '公平交易委員會': 'https://mailbox.ftc.gov.tw/mailbox',
      '經濟部／縣市商管（商品標示）': 'https://appeal.cpc.ey.gov.tw/',
      '消保處／地方消保官': 'https://appeal.cpc.ey.gov.tw/',
      '地方警察局／交通局（110／1999）': 'https://168.motc.gov.tw/theme/news/post/2205062003495',
      '環境部／地方環保局': 'https://ww3.moenv.gov.tw/',
      '衛福部／地方衛生局': 'https://appeal.cpc.ey.gov.tw/'
    };

    const KNOWN_AGENCY_PHONES = ['02-23517588', '0223517588', '1950', '165', '1999', '110'];

    function computeDigest(str) {
      let h = 2166136261;
      const s = String(str || '');
      for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0).toString(16).padStart(8, '0');
    }


    function safeHref(raw) {
      const s = String(raw || '').trim();
      if (!s) return '#';
      try {
        const u = new URL(s);
        if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
      } catch (e) { /* invalid URL */ }
      return '#';
    }

    function safeImageDataUrl(raw) {
      const s = String(raw || '').trim();
      if (!s) return '';
      if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(s)) {
        return s.replace(/\s+/g, '');
      }
      try {
        const u = new URL(s);
        if (u.protocol === 'https:') return u.toString();
      } catch (e) { /* invalid */ }
      return '';
    }

    function escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    function toRocDate(isoDate) {
      if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '';
      const [y, m, d] = isoDate.split('-').map(Number);
      return `${y - 1911}年${m}月${d}日`;
    }

    function isValidCalendarDate(y, m, d) {
      if (y < 1912 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
      const dt = new Date(Date.UTC(y, m - 1, d));
      return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
    }

    function parseRocDateString(yStr, mStr, dStr) {
      const rocY = Number(yStr);
      const m = Number(mStr);
      const d = Number(dStr);
      const y = rocY + 1911;
      if (!isValidCalendarDate(y, m, d)) return null;
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }

    function daysBetween(startIso, endIso) {
      const a = new Date(startIso + 'T00:00:00');
      const b = new Date(endIso + 'T00:00:00');
      if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
      return Math.floor((b - a) / 86400000);
    }

    // Comprehensive PII & License Plate Detector
    function detectPii(text) {
      const s = String(text || '').normalize('NFKC');
      const findings = [];

      const mobiles = s.match(/09\d{2}[-\s]?\d{3}[-\s]?\d{3}/g);
      if (mobiles && mobiles.length) findings.push({ type: '手機號碼', samples: mobiles.slice(0, 2) });

      const landlines = (s.match(/(?<![A-Za-z0-9])(?:\(0\d{1,2}\)|0\d{1,2})[-\s]?\d{6,8}(?![A-Za-z0-9])/g) || [])
        .filter((num) => !KNOWN_AGENCY_PHONES.some((ok) => num.replace(/[-\s()]/g, '').includes(ok.replace(/-/g, ''))));
      if (landlines.length) findings.push({ type: '市話號碼', samples: landlines.slice(0, 2) });

      const emails = s.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g);
      if (emails && emails.length) findings.push({ type: '電子郵件', samples: emails.slice(0, 2) });

      const twids = s.match(/\b[A-Z][1289]\d{8}\b/g);
      const cardCandidates = (s.match(/(?<![A-Za-z0-9])(?:\d{4}[-\s]?){3}\d{4}(?![A-Za-z0-9])/g) || []).filter(isValidLuhnCard);
      if (cardCandidates.length) findings.push({ type: '信用卡號', samples: ['[卡號格式]'] });
      if (twids && twids.length) findings.push({ type: '身分證字號', samples: ['[證號格式]'] });

      // Taiwan vehicle license plates (e.g. ABC-1234, 1234-AB, AB-1234) excluding YC-2026 case IDs
      const plates = (s.match(/\b(?:[A-Z]{2,3}-\d{3,4}|\d{3,4}-[A-Z]{2,3})\b/g) || [])
        .filter((p) => !/^(?:YC|SHA|AES|UTF|FNV|ISO|E2E|CC0|DOC|PDF|PNG|JPG|API|URL)-/i.test(p) && !/-(?:BIT|HEX|PNG|JPG|SVG|PDF|CSV|XML|API)$/i.test(p));
      if (plates.length) findings.push({ type: '車牌號碼', samples: plates.slice(0, 2) });

      const addresses = s.match(/[\u4e00-\u9fff]{2,3}[縣市][\u4e00-\u9fff]{1,4}[鄉鎮市區][^\n，。；]{4,28}[號樓]/g);
      if (addresses && addresses.length) findings.push({ type: '疑似地址', samples: addresses.slice(0, 1) });

      const salutations = s.match(/^[^\n]{1,6}(?:君|先生|小姐)\s*您好[：:]/gm);
      if (salutations && salutations.length) findings.push({ type: '收件人稱謂', samples: salutations.slice(0, 2) });

      const handlers = s.match(/承辦人[：:]\s*[\u4e00-\u9fff]{2,4}/g);
      if (handlers && handlers.length) findings.push({ type: '承辦人姓名', samples: handlers.slice(0, 1) });

      return findings;
    }

    function redactPii(text) {
      let out = String(text || '');
      out = out.replace(/09\d{2}[-\s]?\d{3}[-\s]?\d{3}/g, '[已遮蔽手機]');
      out = out.replace(/(?<![A-Za-z0-9])(?:\(0\d{1,2}\)|0\d{1,2})[-\s]?\d{6,8}(?![A-Za-z0-9])/g, (m) => {
        const clean = m.replace(/[-\s()]/g, '');
        if (KNOWN_AGENCY_PHONES.some((ok) => clean.includes(ok.replace(/-/g, '')))) return m;
        return '[已遮蔽電話]';
      });
      out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[已遮蔽信箱]');
      out = out.replace(/\b[A-Z][12]\d{8}\b/g, '[已遮蔽證號]');
      out = out.replace(/\b(?:[A-Z]{2,3}-\d{3,4}|\d{3,4}-[A-Z]{2,3})\b/g, (m) => (/^(?:YC|SHA|AES|UTF|FNV|ISO|E2E|CC0|DOC|PDF|PNG|JPG|API|URL)-/i.test(m) ? m : '[已遮蔽車牌]'));
      out = out.replace(/[\u4e00-\u9fff]{2,3}[縣市][\u4e00-\u9fff]{1,4}[鄉鎮市區][^\n，。；]{4,28}[號樓]/g, '[已遮蔽地址]');
      out = out.replace(/^[^\n]{1,6}(?:君|先生|小姐)\s*您好[：:]\s*/gm, '');
      out = out.replace(/(承辦人[：:]\s*)[\u4e00-\u9fff]{2,4}/g, '$1[已遮蔽姓名]');
      return out.trim();
    }

    function checkNeutralityIssues(text, docType) {
      const s = String(text || '');
      const warnings = [];
      if (String(docType || '').includes('行政勸導') || String(docType || '').includes('陳情')) {
        const terms = ['違法', '裁罰', '罰鍰', '罰款', '定罪', '詐欺', '犯罪', '黑心', '騙人'];
        const hit = terms.filter((t) => s.includes(t));
        if (hit.length > 0) {
          warnings.push(`偵測到「${hit.join('、')}」等字眼：勸導或陳情回覆並非正式違法裁罰認定，請改以客觀事實描述。`);
        }
      }
      return warnings;
    }

    function parseOfficialReply(rawText) {
      const text = String(rawText || '').trim();
      const out = { parsedFields: [], warnings: [], rawLength: text.length };
      if (!text) {
        out.warnings.push('輸入內容為空');
        return out;
      }

      const letterMatch = text.match(/(?:業以|依據|文號[：:]?\s*)?(?:\d{2,3}年\d{1,2}月\d{1,2}日\s*)?([\u4e00-\u9fff]{2,8}字第[A-Za-z0-9-]{6,16}號)/)
        || text.match(/(?:陳情案號|案件編號)[：:]?\s*([A-Za-z0-9-]{6,20})/);
      if (letterMatch) {
        out.letterNo = letterMatch[1];
        out.parsedFields.push('公文／案號');
      } else {
        out.warnings.push('未辨識到標準公文字號或陳情案號');
      }

      const nearDateMatch = text.match(/(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日(?=[^\n]{0,16}字第)/)
        || text.match(/(\d{2,3})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
      if (nearDateMatch) {
        const iso = parseRocDateString(nearDateMatch[1], nearDateMatch[2], nearDateMatch[3]);
        if (iso) {
          out.letterDate = iso;
          out.parsedFields.push('發文日期');
        } else {
          out.warnings.push(`偵測到無效日期「${nearDateMatch[0]}」，已略過未填入`);
        }
      }

      if (text.includes('公處字') || text.includes('裁處書') || text.includes('處新臺幣') || text.includes('罰鍰')) {
        out.docType = '主管機關正式處分書';
        out.isFormalPenaltyHint = true;
        out.parsedFields.push('正式處分性質');
      } else if (text.includes('行政勸導') || text.includes('書函') || text.includes('注意廣告內容')) {
        if (!out.isFormalPenaltyHint) out.docType = '行政勸導（無明定改正期限）';
        out.isFormalPenaltyHint = false;
      }

      if (text.includes('公平交易委員會') || text.includes('公競字') || text.includes('公處字')) {
        out.agency = '公平交易委員會';
        out.domain = 'consumer';
        out.parsedFields.push('主管機關');
      } else if (text.includes('環保局') || text.includes('環境部') || text.includes('噪音管制')) {
        out.agency = '環境部／地方環保局';
        out.domain = 'noise';
        out.parsedFields.push('主管機關');
      } else if (text.includes('警察局') || text.includes('交通隊') || text.includes('110')) {
        out.agency = '地方警察局／交通局（110／1999）';
        out.domain = 'traffic';
        out.parsedFields.push('主管機關');
      } else if (text.includes('商品標示') || text.includes('經濟部') || text.includes('經發局')) {
        out.agency = '經濟部／縣市商管（商品標示）';
        out.domain = 'consumer';
        out.parsedFields.push('主管機關');
      } else if (text.includes('消保官') || text.includes('消費者保護')) {
        out.agency = '消保處／地方消保官';
        out.domain = 'consumer';
        out.parsedFields.push('主管機關');
      }

      const platforms = ['PChome 24h購物', 'PChome', 'momo購物網', 'momo', '蝦皮購物', '蝦皮', 'Yahoo購物中心', '酷澎', 'Coupang', '博客來', '東森購物'];
      for (const p of platforms) {
        if (text.toLowerCase().includes(p.toLowerCase())) {
          out.platform = p;
          out.parsedFields.push('販售平台');
          break;
        }
      }

      const prodMatch = text.match(/銷售([^\n。，(（]{4,55})商品/);
      if (prodMatch) {
        out.title = prodMatch[1].trim();
        out.parsedFields.push('商品名稱');
      }

      if (text.includes('處分書') || (text.includes('限期') && (text.includes('改正') || text.includes('停止')))) {
        out.docType = '限期改正處分書';
      } else if (out.domain === 'traffic' || out.domain === 'noise') {
        out.docType = '陳情派案／稽查回覆';
      } else {
        if (!out.isFormalPenaltyHint) out.docType = '行政勸導（無明定改正期限）';
      }

      let cleaned = text
        .replace(/\*本信件由系統自動發送[\s\S]*$/m, '')
        .replace(/公平交易委員會\s*敬啟[\s\S]*$/m, '')
        .trim();
      cleaned = redactPii(cleaned);
      out.excerpt = cleaned;
      return out;
    }

    function deriveVerificationSummary(c) {
      const history = c.timeline || [];
      const checks = history.filter((t) => ['check_persists', 'check_modified', 'check_delisted', 'check_unreproducible', 'relay'].includes(t.type));
      const hasPersists = checks.some((t) => t.type === 'check_persists' || t.type === 'relay');
      const hasModified = checks.some((t) => t.type === 'check_modified');
      const hasConflict = hasPersists && hasModified;
      return {
        checkCount: checks.length,
        hasConflict,
        latestCheck: checks.length > 0 ? checks[checks.length - 1] : null,
        effectiveStatus: hasConflict && c.verifyStatus !== 'delisted' ? 'contested' : (c.verifyStatus || 'unchecked')
      };
    }

    function getVerifyMeta(effectiveStatus) {
      if (effectiveStatus === 'persists') {
        return { label: '實測：狀況仍在', shortLabel: '實測仍在', dot: 'bg-rose-600', badge: 'bg-rose-50 text-rose-800 border-rose-200', rail: 'border-l-rose-600' };
      }
      if (effectiveStatus === 'modified') {
        return { label: '實測：已修改改善', shortLabel: '已改善', dot: 'bg-emerald-600', badge: 'bg-emerald-50 text-emerald-800 border-emerald-200', rail: 'border-l-emerald-600' };
      }
      if (effectiveStatus === 'delisted') {
        return { label: '已下架／無法重現', shortLabel: '已下架/失效', dot: 'bg-zinc-500', badge: 'bg-zinc-100 text-zinc-700 border-zinc-300', rail: 'border-l-zinc-400' };
      }
      if (effectiveStatus === 'contested') {
        return { label: '存在矛盾實測（待交叉複查）', shortLabel: '矛盾待複查', dot: 'bg-violet-600', badge: 'bg-violet-50 text-violet-800 border-violet-200', rail: 'border-l-violet-600' };
      }
      return { label: '待首次複查', shortLabel: '待複查', dot: 'bg-amber-500', badge: 'bg-amber-50 text-amber-900 border-amber-200', rail: 'border-l-amber-500' };
    }

    function buildGitHubIssueUrl(repoSlug, c) {
      const slug = String(repoSlug || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '');
      if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug)) return null;
      const title = `[${c.id}] ${c.title} (${c.letterNo})`;
      const body = buildCaseMarkdown(c);
      const label = encodeURIComponent(c.domain || 'consumer');
      return `https://github.com/${slug}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}&labels=${label}`;
    }

    function buildDomainRelayLetter(c, checkDate, obs, args) {
      const domain = c.domain || 'consumer';
      if (domain === 'traffic') {
        return [
          `【主旨】反映 ${c.platform}「${c.title}」常態違停熱點經前案 ${c.letterNo} 通報後仍持續發生，請惠予加強巡邏或檢討標線設施`,
          '',
          `${c.agency} 您好：`,
          '',
          `反映路段／熱點：${c.platform}（${c.title}）`,
          c.sku ? `常發生時段：${c.sku}` : '',
          `前案通報／公文字號：${c.letterNo}（${toRocDate(c.letterDate)}）`,
          '',
          `一、本人於 ${toRocDate(checkDate)} 實地觀察該路段，發現違停情形仍持續存在：${obs || c.summary}`,
          '二、查現行《道路交通管理處罰條例》第 7 條之 1 規定，一般路旁紅黃線違停不開放民眾事後舉發而須由員警到場處理（若涉及路口 10 公尺內、公車招呼站或消防栓等法定項目則另行依法檢具事證）。',
          '三、懇請貴單位針對本路段常態違停時段加強巡邏勸導或取締，並評估增設實體阻隔或標線改善措施，以維用路人通行安全。'
        ].filter(Boolean).join('\n');
      }
      if (domain === 'noise') {
        return [
          `【主旨】續行陳情 ${c.platform}「${c.title}」噪音公害（援引前案 ${c.letterNo}），請依《噪音管制法》派員稽查量測`,
          '',
          `${c.agency} 您好：`,
          '',
          `陳情地點／噪音源：${c.platform}（${c.title}）`,
          c.sku ? `發生時段：${c.sku}` : '',
          `前案陳情／公文字號：${c.letterNo}（${toRocDate(c.letterDate)}）`,
          '',
          `一、本案前經陳情並由貴局處置在案（${c.letterNo}）。惟本人於 ${toRocDate(checkDate)} 再次記錄，發現噪音狀況仍持續發生：${obs || c.summary}`,
          '二、懇請貴局依《噪音管制法》及噪音管制標準，於上述常發生時段派員到場稽查量測，並將處置結果依法回覆，以維護周邊居民安寧權益。'
        ].filter(Boolean).join('\n');
      }

      const points = [];
      if (args.includes('repeat_offense')) {
        points.push(`一、經查貴會業於 ${toRocDate(c.letterDate)} 以「${c.letterNo}」書函請 ${c.platform} 及案關商品供應商注意廣告內容應清楚明確並與事實相符。惟本人於 ${toRocDate(checkDate)} 檢視原銷售頁面，發現頁面標示仍如下：${obs || '商品顯著標題與實際材質規格仍存在明顯差異。'}`);
      } else {
        points.push(`一、本人於 ${toRocDate(checkDate)} 檢視 ${c.platform} 銷售之「${c.title}」頁面，發現：${obs || c.summary}`);
      }
      if (args.includes('p7_2')) {
        points.push('二、依《公平交易委員會對於公平交易法第二十一條案件之處理原則》第 7 點第 2 款規定，表示或表徵之內容以特別顯著方式為之，而其特別顯著之主要部分易形成消費者決定是否交易之主要因素者，得就該特別顯著之主要部分單獨加以觀察而判定。本案商品最顯眼之主標題與實際材質不符，已足令普通注意力消費者產生錯誤認知。');
      }
      if (args.includes('p7_4')) {
        points.push('三、復依同處理原則第 7 點第 4 款規定，重要交易資訊於版面排版、位置及字體大小顯不成比例者，有引起相關交易相對人錯誤認知或決定之虞。本案真實材質並未呈現於第一屏主標題或主圖，而隱藏於下方規格說明中，顯不成比例。');
      }
      if (args.includes('search_flow')) {
        points.push('四、消費者以標題關鍵字搜尋商品時，即會直接被導流至本商品頁並依標題內容作成交易決定，並非僅以頁面底部小字即可消弭誤導效果。');
      }

      return [
        `【主旨】反映 ${c.platform} 銷售「${c.title}」經貴會 ${c.letterNo} 書函勸導後頁面仍未修正，請惠予續行查處（接力補件）`,
        '',
        `${c.agency} 您好：`,
        '',
        `案關商品：${c.title}`,
        `販售平台：${c.platform}`,
        `商品網址：${c.productUrl}`,
        `前案公文字號：${c.letterNo}（${toRocDate(c.letterDate)}）`,
        '',
        ...points,
        '',
        '綜上，懇請貴會就本案業者經勸導後之頁面現況，依《公平交易法》第 21 條及第 42 條規定續行調查並依法審認，以維護市場公平競爭與消費者權益。隨信檢附本日商品頁面截圖供參。'
      ].join('\n');
    }

    const INITIAL_CASES = [
      {
        id: 'YC-2026-001',
        domain: 'consumer',
        title: 'UdiLife 生活大師 百研加長乳膠防滑家事手套/洗碗手套/多用途手套-1雙入',
        platform: 'PChome 24h購物',
        sku: 'M / L 號（1雙入）',
        productUrl: 'https://24h.pchome.com.tw/prod/DAAC1P-A900IY4J5',
        waybackUrl: '',
        category: '材質標示不符',
        pageClaim: '商品頁主標題標示「乳膠」，主圖標示「嚴選材質」',
        specText: '第 4 張商品縮圖及「規格說明」載明「材質：PVC聚氯乙烯」',
        summary: '商品名稱提及「乳膠」，但同一銷售頁面第 4 張縮圖及規格說明出現「PVC聚氯乙烯」之不同材質描述，第一屏未顯示 PVC。',
        agency: '公平交易委員會',
        agencyPortal: 'https://mailbox.ftc.gov.tw/mailbox',
        docType: '行政勸導（無明定改正期限）',
        statutoryDeadline: '',
        letterNo: '公競字第1150016256號',
        reportDate: '2026-11-15',
        letterDate: '2026-11-20',
        replyDate: '2026-11-25',
        submittedBy: '匿名 A 君',
        submittedAt: '2026-11-25',
        verifyStatus: 'persists',
        lastCheckedDate: '2026-11-25',
        lastCheckedBy: '匿名 A 君',
        agencyContact: '公平交易委員會（02-23517588 分機 411）',
        agencyReplyExcerpt: '查案關商品於PChome 24h購物網站銷售頁面之商品圖片及「規格說明」均載有「……材質：PVC聚氯乙烯……」，是業者已於購買頁面揭示商品材質資訊，故現階段尚不足以產生廣告不實之情事。為避免爭議，本會業以115年11月20日公競字第1150016256號書函請PChome 24h購物網站及轉知案關商品供應商注意廣告內容應清楚明確並與事實相符。',
        screenshots: [],
        crossPlatformLinks: [],
        revisions: [
          { at: '2026-11-25', actor: '匿名 A 君', action: '初始建檔（已移除收件人稱謂與承辦人姓氏）' }
        ],
        timeline: [
          { date: '2026-11-15', actor: '匿名 A 君', type: 'report', epistemic: '使用者實測觀察', note: '向公平交易委員會反映該商品標題標示「乳膠」但規格說明載明為「PVC聚氯乙烯」。' },
          { date: '2026-11-20', actor: '公平交易委員會', type: 'warning', epistemic: '政府正式回覆', note: '發函（公競字第1150016256號）請 PChome 24h 購物網站及轉知供應商注意廣告內容應清楚明確並與事實相符。' },
          { date: '2026-11-25', actor: '匿名 A 君', type: 'check_persists', epistemic: '使用者實測觀察', note: '收到公平會回函（案號 1151115006），當日實測原商品頁主標題仍保留「乳膠」字樣，建檔開放後續接力查核。' }
        ]
      }
    ];

    function normalizeCase(c) {
      let verifyStatus = c.verifyStatus;
      if (!verifyStatus) {
        if (c.status === 'resolved') verifyStatus = 'modified';
        else if (c.status === 'ready') verifyStatus = 'persists';
        else verifyStatus = 'unchecked';
      }
      const norm = {
        domain: 'consumer',
        sku: '',
        waybackUrl: '',
        pageClaim: '',
        specText: '',
        docType: '行政勸導（無明定改正期限）',
        statutoryDeadline: '',
        submittedBy: '匿名初報人',
        submittedAt: c.replyDate || c.letterDate || '',
        lastCheckedDate: c.replyDate || c.letterDate || '',
        lastCheckedBy: '匿名初報人',
        screenshots: [],
        crossPlatformLinks: [],
        revisions: [],
        officialEnforcement: { status: 'advisory_only', decisionNo: '', decisionDate: '', decisionUrl: '', summary: '' },
        ...c,
        verifyStatus
      };
      norm.integrityHash = computeDigest(JSON.stringify({
        id: norm.id, domain: norm.domain, title: norm.title, productUrl: norm.productUrl, letterNo: norm.letterNo, letterDate: norm.letterDate
      }));
      return norm;
    }

    let state = {
      cases: [],
      privateVault: {},
      githubRepo: '',
      remoteUrl: '',
      refDate: REAL_TODAY,
      domainFilter: 'all',
      search: '',
      statusFilter: 'all',
      agencyFilter: 'all',
      sortBy: 'newest',
      viewMode: 'card',
      leaderboardOpen: false,
      onlyWatched: false,
      compareIds: [],
      watchlist: (() => { try { return JSON.parse(localStorage.getItem(WATCHLIST_KEY) || '[]') || []; } catch (e) { return []; } })(),
      activeDetailId: null,
      activeRelayId: null,
      relayTab: 'complaint',
      pendingNewScreenshot: null,
      pendingTimelineScreenshot: null
    };

    function loadCases() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('yellow_card_relay_cases_v4');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed.map(normalizeCase);
        }
      } catch (e) { /* sandbox safe */ }
      return INITIAL_CASES.map(normalizeCase);
    }

    function loadPrivateVault() {
      try {
        const raw = localStorage.getItem(PRIVATE_VAULT_KEY);
        if (raw) return JSON.parse(raw) || {};
      } catch (e) { /* sandbox safe */ }
      return {};
    }

    function loadRemoteUrl() {
      try { return localStorage.getItem(REMOTE_URL_KEY) || ''; } catch (e) { return ''; }
    }
    function saveRemoteUrl(url) {
      state.remoteUrl = url;
      try { localStorage.setItem(REMOTE_URL_KEY, url); } catch (e) { /* ignore */ }
    }
    function loadGithubRepo() {
      try { return localStorage.getItem(GITHUB_REPO_KEY) || ''; } catch (e) { return ''; }
    }

    function saveCases() {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.cases)); } catch (e) { showToast('本機空間已滿，請先匯出 JSON 備份'); }
    }
    function savePrivateVault() {
      try { localStorage.setItem(PRIVATE_VAULT_KEY, JSON.stringify(state.privateVault)); } catch (e) { /* ignore */ }
    }
    function saveGithubRepo(slug) {
      state.githubRepo = slug;
      try { localStorage.setItem(GITHUB_REPO_KEY, slug); } catch (e) { /* ignore */ }
    }

    let toastTimer = null;
    function showToast(msg) {
      const el = document.getElementById('toast');
      document.getElementById('toast-msg').textContent = msg;
      el.classList.remove('hidden');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
    }

    function copyText(text, successMsg) {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          () => showToast(successMsg || '已複製到剪貼簿'),
          () => fallbackCopy(text, successMsg)
        );
      } else {
        fallbackCopy(text, successMsg);
      }
    }

    function fallbackCopy(text, successMsg) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      try { document.execCommand('copy'); showToast(successMsg || '已複製到剪貼簿'); } catch (e) { showToast('複製失敗，請手動選取'); }
      document.body.removeChild(ta);
    }

    function downloadTextFile(filename, content, mime) {
      const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }

    function compressImageFile(file, callback) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const maxW = 900;
          const scale = img.width > maxW ? maxW / img.width : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          callback(canvas.toDataURL('image/jpeg', 0.72));
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    }

    let redactor = {
      mode: 'black',
      history: [],
      baseImageData: null,
      dragging: false,
      startX: 0,
      startY: 0,
      onComplete: null
    };

    function updateRedactorModeUI() {
      const b1 = document.getElementById('btn-redact-mode-black');
      const b2 = document.getElementById('btn-redact-mode-mosaic');
      if (redactor.mode === 'black') {
        b1.className = 'px-2.5 py-1 text-xs font-semibold rounded bg-zinc-900 text-white transition';
        b2.className = 'px-2.5 py-1 text-xs font-medium rounded text-zinc-600 hover:text-zinc-900 transition';
      } else {
        b2.className = 'px-2.5 py-1 text-xs font-semibold rounded bg-zinc-900 text-white transition';
        b1.className = 'px-2.5 py-1 text-xs font-medium rounded text-zinc-600 hover:text-zinc-900 transition';
      }
      const count = Math.max(0, redactor.history.length - 1);
      document.getElementById('redact-count-hint').textContent = `已套用 ${count} 處遮蔽（在圖片上拖曳即可框選）`;
    }

    function openImageRedactor(file, onComplete) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const maxW = 900;
          const scale = img.width > maxW ? maxW / img.width : 1;
          const canvas = document.getElementById('redact-canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
          redactor.baseImageData = snap;
          redactor.history = [snap];
          redactor.mode = 'black';
          redactor.onComplete = onComplete;
          updateRedactorModeUI();
          document.getElementById('modal-redact-img').classList.remove('hidden');
          if (window.lucide) window.lucide.createIcons();
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    }

    function closeImageRedactor() {
      document.getElementById('modal-redact-img').classList.add('hidden');
      redactor.dragging = false;
      redactor.onComplete = null;
    }

    function getCanvasPoint(canvas, ev) {
      const rect = canvas.getBoundingClientRect();
      const clientX = ev.touches ? ev.touches[0].clientX : ev.clientX;
      const clientY = ev.touches ? ev.touches[0].clientY : ev.clientY;
      return {
        x: (clientX - rect.left) * (canvas.width / rect.width),
        y: (clientY - rect.top) * (canvas.height / rect.height)
      };
    }

    async function syncRemoteLedger(silent) {
      if (!state.remoteUrl) {
        if (!silent) showToast('請先設定遠端公開 JSON 網址');
        return;
      }
      if (!isSafePublicHttpsUrl(state.remoteUrl)) {
        document.getElementById('remote-sync-status').textContent = '同步略過：僅允許公開 https:// 網址。';
        if (!silent) showToast('僅支援公開 https:// 網址');
        return;
      }
      const statusEl = document.getElementById('remote-sync-status');
      statusEl.textContent = '正在連線同步遠端公開檔...';
      try {
        const res = await fetch(state.remoteUrl, { mode: 'cors' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const records = Array.isArray(data) ? data : (Array.isArray(data.cases) ? data.cases : null);
        if (!records) throw new Error('JSON 格式須為案件陣列');
        const syncDiff = computeLedgerSyncDiff(state.cases, records);
        const merged = mergeLedgerRecords(state.cases, records);
        state.cases = merged.cases;
        saveCases();
        renderCases();
        statusEl.textContent = `同步完成：新增 ${merged.added} 筆、合併 ${merged.updated} 筆遠端紀錄，保留僅本機草稿 ${syncDiff.localOnly.length} 筆。`;
        if (!silent) showToast(`遠端同步完成（+${merged.added} 筆）`);
      } catch (err) {
        statusEl.textContent = `同步失敗（${err.message || '網路或 CORS 限制'}），仍保留本機檔案運作。`;
        if (!silent) showToast('遠端同步失敗，已維持本機資料');
      }
    }

    function updateNewFormDomainUI(domain) {
      const meta = DOMAIN_META[domain] || DOMAIN_META.consumer;
      const tip = document.getElementById('new-domain-privacy-tip');
      tip.textContent = meta.privacyTip;
      tip.classList.remove('hidden');
      document.getElementById('new-agency').value = meta.defaultAgency;
    }

    function checkNewFormGuards() {
      const textFields = ['new-title', 'new-platform', 'new-page-claim', 'new-spec-text', 'new-summary', 'new-reply-excerpt'];
      const combined = textFields.map((id) => document.getElementById(id).value).join('\n');
      const piiHits = detectPii(combined);
      const piiBanner = document.getElementById('new-pii-warning');
      if (piiHits.length > 0) {
        document.getElementById('new-pii-msg').textContent = `偵測到疑似：${piiHits.map((h) => h.type).join('、')}，請確認是否遮蔽。`;
        piiBanner.classList.remove('hidden');
      } else {
        piiBanner.classList.add('hidden');
      }

      const docType = document.getElementById('new-doc-type').value;
      const neutWarnings = checkNeutralityIssues(
        document.getElementById('new-summary').value + '\n' + document.getElementById('new-page-claim').value,
        docType
      );
      const neutBanner = document.getElementById('new-neutrality-warning');
      if (neutWarnings.length > 0) {
        document.getElementById('new-neutrality-msg').textContent = neutWarnings[0];
        neutBanner.classList.remove('hidden');
      } else {
        neutBanner.classList.add('hidden');
      }
    }

    function filterAndSortCases(casesList, opts = {}) {
      const q = normalizeSearchText(opts.search || '');
      const domainFilter = opts.domainFilter || 'all';
      const statusFilter = opts.statusFilter || 'all';
      const agencyFilter = opts.agencyFilter || 'all';
      const onlyWatched = !!opts.onlyWatched;
      const watchlist = Array.isArray(opts.watchlist) ? opts.watchlist : [];
      const onlyPenalized = !!opts.onlyPenalized;
      const sortBy = opts.sortBy || 'newest';

      let list = (Array.isArray(casesList) ? casesList : []).filter((c) => {
        if (!c || typeof c !== 'object') return false;
        if (domainFilter !== 'all' && (c.domain || 'consumer') !== domainFilter) return false;
        if (onlyWatched && !watchlist.includes(c.id)) return false;
        if (onlyPenalized && !(c.officialEnforcement && c.officialEnforcement.status === 'penalized')) return false;
        const summary = deriveVerificationSummary(c);
        if (statusFilter !== 'all' && summary.effectiveStatus !== statusFilter) return false;
        if (agencyFilter !== 'all' && c.agency !== agencyFilter) return false;
        if (q) {
          const hay = normalizeSearchText([c.id, c.title, c.platform, c.sku, c.agency, c.letterNo, c.category, c.summary].join(' '));
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      if (sortBy === 'newest') list.sort((a, b) => (b.letterDate || '').localeCompare(a.letterDate || ''));
      else if (sortBy === 'oldest') list.sort((a, b) => (a.letterDate || '').localeCompare(b.letterDate || ''));
      else if (sortBy === 'relays') list.sort((a, b) => deriveVerificationSummary(b).checkCount - deriveVerificationSummary(a).checkCount);
      else if (sortBy === 'last_checked') list.sort((a, b) => (b.lastCheckedDate || b.letterDate || '').localeCompare(a.lastCheckedDate || a.letterDate || ''));
      return list;
    }

    function getFilteredCases() {
      return filterAndSortCases(state.cases, state);
    }

    function renderStats() {
      const scoped = state.domainFilter === 'all'
        ? state.cases
        : state.cases.filter((c) => (c.domain || 'consumer') === state.domainFilter);
      let persists = 0, unchecked = 0, modified = 0, contested = 0;
      scoped.forEach((c) => {
        const eff = deriveVerificationSummary(c).effectiveStatus;
        if (eff === 'persists') persists += 1;
        else if (eff === 'unchecked') unchecked += 1;
        else if (eff === 'modified') modified += 1;
        else if (eff === 'delisted' || eff === 'contested') contested += 1;
      });
      document.getElementById('stat-total').textContent = scoped.length;
      const penBadge = document.getElementById('penalized-count-badge');
      if (penBadge) {
        penBadge.textContent = scoped.filter((c) => c.officialEnforcement && c.officialEnforcement.status === 'penalized').length;
      }
      document.getElementById('stat-persists').textContent = persists;
      document.getElementById('stat-unchecked').textContent = unchecked;
      document.getElementById('stat-modified').textContent = modified;
      document.getElementById('stat-contested').textContent = contested;
    }

    function renderLeaderboard() {
      const map = {};
      state.cases.forEach((c) => {
        if (state.domainFilter !== 'all' && (c.domain || 'consumer') !== state.domainFilter) return;
        const key = c.platform || '未分類';
        if (!map[key]) map[key] = { platform: key, total: 0, persists: 0, checks: 0 };
        map[key].total += 1;
        const sum = deriveVerificationSummary(c);
        if (sum.effectiveStatus === 'persists') map[key].persists += 1;
        map[key].checks += sum.checkCount;
      });
      const rows = Object.values(map).sort((a, b) => b.persists - a.persists || b.total - a.total);
      document.getElementById('leaderboard-count-badge').textContent = rows.length;
      const distSlot = document.getElementById('status-dist-slot'); if (distSlot) distSlot.innerHTML = buildStatusBarHtml(state.cases);
      const body = document.getElementById('leaderboard-body');
      body.innerHTML = rows.length === 0
        ? '<div class="text-xs text-zinc-500">此領域尚無統計資料</div>'
        : rows.map((r) => `
          <button type="button" data-filter-platform="${escapeHtml(r.platform)}" class="text-left bg-zinc-50 hover:bg-zinc-100 border hairline rounded-md px-3 py-2 transition">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold text-zinc-900 truncate">${escapeHtml(r.platform)}</span>
              <span class="text-[11px] font-medium tabular-nums text-zinc-600">收錄 ${r.total} 件</span>
            </div>
            <div class="text-[11px] text-zinc-500 mt-0.5 tabular-nums">實測仍在 ${r.persists} 件 · 查核 ${r.checks} 次</div>
          </button>
        `).join('');
    }

    function renderFilterPills() {
      document.querySelectorAll('.domain-pill').forEach((btn) => {
        const isActive = btn.getAttribute('data-domain') === state.domainFilter;
        btn.className = isActive
          ? 'domain-pill inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-zinc-900 text-white transition'
          : 'domain-pill inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-white border hairline text-zinc-700 hover:border-zinc-400 transition';
      });
      const hintEl = document.getElementById('domain-hint');
      hintEl.textContent = state.domainFilter === 'all'
        ? '顯示所有公開檔案；點「登錄公文」可選擇對應領域模板'
        : (DOMAIN_META[state.domainFilter] ? DOMAIN_META[state.domainFilter].hint : '');

      document.querySelectorAll('.status-pill').forEach((btn) => {
        const isActive = btn.getAttribute('data-status') === state.statusFilter;
        btn.className = isActive
          ? 'status-pill px-2.5 py-1 text-xs font-semibold rounded-md bg-zinc-900 text-white transition'
          : 'status-pill px-2.5 py-1 text-xs font-medium rounded-md bg-white border hairline text-zinc-700 hover:border-zinc-400 transition';
      });
      const cardBtn = document.getElementById('btn-view-card');
      const tableBtn = document.getElementById('btn-view-table');
      if (state.viewMode === 'card') {
        cardBtn.className = 'inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded bg-white text-zinc-900 shadow-sm transition';
        tableBtn.className = 'inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded text-zinc-600 hover:text-zinc-900 transition';
      } else {
        tableBtn.className = 'inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded bg-white text-zinc-900 shadow-sm transition';
        cardBtn.className = 'inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded text-zinc-600 hover:text-zinc-900 transition';
      }
    }

    function renderCases() {
      renderStats();
      renderLeaderboard();
      renderFilterPills();

      const container = document.getElementById('case-list');
      const list = getFilteredCases();

      if (list.length === 0) {
        const domainLabel = state.domainFilter === 'all' ? '此條件下' : `「${DOMAIN_META[state.domainFilter].label}」領域`;
        container.innerHTML = `
          <div class="bg-white border border-dashed border-zinc-300 rounded-lg p-10 text-center space-y-2">
            <p class="text-sm font-semibold text-zinc-700">${escapeHtml(domainLabel)}目前尚無收錄公開檔案</p>
            <p class="text-xs text-zinc-500">本檔案庫不預載虛構案件；可按 N 或點右上角「登錄公文」建立第一筆真實紀錄。</p>
          </div>
        `;
        return;
      }

      if (state.viewMode === 'table') {
        container.innerHTML = `
          <div class="bg-white border hairline rounded-lg overflow-x-auto">
            <table class="w-full text-left border-collapse min-w-[740px]">
              <thead>
                <tr class="border-b hairline bg-zinc-50 text-[11px] font-semibold text-zinc-500 uppercase tracking-wide">
                  <th class="py-2.5 px-3.5">最近實測</th>
                  <th class="py-2.5 px-3">領域／字號</th>
                  <th class="py-2.5 px-3">標的與平台／路段</th>
                  <th class="py-2.5 px-3 text-right">發文／已過</th>
                  <th class="py-2.5 px-3 text-right">實測數</th>
                  <th class="py-2.5 px-3.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-zinc-100 text-xs">
                ${list.map((c) => {
                  const sum = deriveVerificationSummary(c);
                  const meta = getVerifyMeta(sum.effectiveStatus);
                  const dMeta = DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer;
                  const elapsed = Math.max(0, daysBetween(c.letterDate, state.refDate));
                  return `
                    <tr class="hover:bg-zinc-50/80 transition">
                      <td class="py-3 px-3.5 whitespace-nowrap">
                        <span class="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-medium rounded border ${meta.badge}">
                          <span class="w-1.5 h-1.5 rounded-full ${meta.dot}"></span>
                          ${escapeHtml(meta.shortLabel)}
                        </span>
                      </td>
                      <td class="py-3 px-3 whitespace-nowrap space-y-1">
                        <div class="text-[10px] text-zinc-500">${escapeHtml(dMeta.label)}</div>
                        <button type="button" data-action="copy-letter" data-letter="${escapeHtml(c.letterNo)}" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-100 hover:bg-zinc-200 text-zinc-900 mono-code text-[11px] transition">
                          <span>${escapeHtml(c.letterNo)}</span>
                          <i data-lucide="copy" class="w-3 h-3 text-zinc-500"></i>
                        </button>
                      </td>
                      <td class="py-3 px-3 max-w-xs">
                        <div class="font-semibold text-zinc-900 truncate">${escapeHtml(c.title)}</div>
                        <div class="text-[11px] text-zinc-500">${escapeHtml(c.platform)}${c.sku ? ` · ${escapeHtml(c.sku)}` : ''}</div>
                      </td>
                      <td class="py-3 px-3 whitespace-nowrap text-right tabular-nums text-zinc-700">
                        <div>${escapeHtml(c.letterDate)}</div>
                        <div class="text-[11px] text-zinc-400">已過 ${elapsed} 天</div>
                      </td>
                      <td class="py-3 px-3 text-right font-semibold tabular-nums text-zinc-800">${sum.checkCount}</td>
                      <td class="py-3 px-3.5 text-right whitespace-nowrap space-x-1">
                        <button type="button" data-action="open-detail" data-id="${escapeHtml(c.id)}" class="px-2.5 py-1 text-[11px] font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200 rounded transition">檔案</button>
                        <button type="button" data-action="open-relay" data-id="${escapeHtml(c.id)}" class="px-2.5 py-1 text-[11px] font-semibold text-white bg-zinc-900 hover:bg-zinc-800 rounded transition">接力</button>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        `;
        if (window.lucide) window.lucide.createIcons();
        return;
      }

      container.innerHTML = list.map((c) => {
        const sum = deriveVerificationSummary(c);
        const meta = getVerifyMeta(sum.effectiveStatus);
        const dMeta = DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer;
        const elapsed = Math.max(0, daysBetween(c.letterDate, state.refDate));
        const shotCount = (c.screenshots || []).length + (c.timeline || []).filter((t) => t.screenshot).length;
        const docNatureText = c.statutoryDeadline
          ? `${c.docType}（法定期限 ${c.statutoryDeadline}）`
          : (c.docType || '行政勸導（無明定改正期限）');
        const lastCheckText = c.lastCheckedDate
          ? `${c.lastCheckedDate}（${c.lastCheckedBy || '匿名查核'}）`
          : '尚無實測紀錄';

        return `
          <article class="record-card rounded-lg border-l-[3px] ${meta.rail} p-4 sm:p-5 space-y-3.5">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">
                <span class="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-semibold rounded border ${meta.badge}">
                  <span class="w-1.5 h-1.5 rounded-full ${meta.dot}"></span>
                  <span>${escapeHtml(meta.label)}</span>
                </span>
                <span class="px-1.5 py-0.5 text-[11px] font-medium rounded bg-zinc-900 text-white">${escapeHtml(dMeta.label)}</span>
                <span class="text-xs font-medium text-zinc-700">${escapeHtml(c.platform)}</span>
                ${c.sku ? `<span class="text-[11px] px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600">${escapeHtml(c.sku)}</span>` : ''}
                <span class="text-xs text-zinc-500">${escapeHtml(c.category)}</span>
                <span class="text-[11px] text-zinc-400 mono-code">${escapeHtml(c.id)}</span>
                ${shotCount > 0 ? `<span class="inline-flex items-center gap-1 text-[11px] text-zinc-500"><i data-lucide="image" class="w-3 h-3"></i>${shotCount}</span>` : ''}
              </div>
              <div class="text-xs text-zinc-500 tabular-nums">
                累計實測 <strong class="font-semibold text-zinc-900">${sum.checkCount}</strong> 次 · 修訂 ${(c.revisions || []).length} 次
              </div>
            </div>

            <div class="space-y-1.5">
              <h3 class="text-sm sm:text-base font-bold text-zinc-900 leading-snug">${highlightSearchText(c.title, state.search)}</h3>
              ${(c.pageClaim || c.specText) ? `
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-0.5">
                  <div class="bg-zinc-50 border hairline rounded px-2.5 py-1.5">
                    <span class="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 block">${c.domain === 'consumer' ? '商品頁面宣稱' : '現場標線／法規基準'}</span>
                    <span class="text-zinc-800">${escapeHtml(c.pageClaim || '—')}</span>
                  </div>
                  <div class="bg-zinc-50 border hairline rounded px-2.5 py-1.5">
                    <span class="text-[10px] font-semibold uppercase tracking-wide text-zinc-400 block">${c.domain === 'consumer' ? '頁面規格說明' : '實測觀察客觀狀況'}</span>
                    <span class="text-zinc-800">${escapeHtml(c.specText || '—')}</span>
                  </div>
                </div>
              ` : ''}
              <p class="text-xs sm:text-sm text-zinc-600 leading-relaxed">${escapeHtml(c.summary)}</p>
            </div>

            <div class="bg-[#faf9f6] border hairline rounded-md p-3 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <div class="text-[11px] text-zinc-400 mb-0.5">政府正式公文／案號（已確認事實）</div>
                <div class="flex items-center gap-1.5 flex-wrap">
                  <span class="font-medium text-zinc-800">${escapeHtml(c.agency)}</span>
                  <button type="button" data-action="copy-letter" data-letter="${escapeHtml(c.letterNo)}" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-100/90 hover:bg-amber-200/80 text-amber-950 mono-code text-[11px] font-medium transition" title="複製公文字號">
                    <span>${escapeHtml(c.letterNo)}</span>
                    <i data-lucide="copy" class="w-3 h-3"></i>
                  </button>
                </div>
              </div>
              <div>
                <div class="text-[11px] text-zinc-400 mb-0.5">發文日與公文性質</div>
                <div class="font-medium text-zinc-800 tabular-nums">${escapeHtml(c.letterDate)}（已過 ${elapsed} 天）</div>
                <div class="text-[11px] text-zinc-500 mt-0.5">${escapeHtml(docNatureText)}</div>
              </div>
              <div>
                <div class="text-[11px] text-zinc-400 mb-0.5">最近一次實測（使用者觀察）</div>
                <div class="font-medium text-zinc-800 tabular-nums">${escapeHtml(lastCheckText)}</div>
                <div class="text-[11px] text-zinc-500 mt-0.5">${escapeHtml(meta.label)}</div>
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <div class="flex flex-wrap items-center gap-3 text-xs">
                <a href="${escapeHtml(c.productUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 font-medium text-zinc-700 hover:text-zinc-950 underline decoration-zinc-300 underline-offset-2">
                  <span>前往來源頁面查核</span>
                  <i data-lucide="external-link" class="w-3 h-3"></i>
                </a>
                <a href="${escapeHtml(c.waybackUrl || `https://web.archive.org/save/${encodeURIComponent(c.productUrl)}`)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900 transition">
                  <i data-lucide="archive" class="w-3.5 h-3.5"></i>
                  <span>${c.waybackUrl ? '已存 Wayback 快照' : 'Wayback 存證'}</span>
                </a>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" data-action="open-detail" data-id="${escapeHtml(c.id)}" class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200 rounded-md transition">
                  <i data-lucide="clock" class="w-3.5 h-3.5"></i>
                  <span>檔案與實測紀錄</span>
                </button>
                <button type="button" data-action="open-relay" data-id="${escapeHtml(c.id)}" class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-zinc-900 hover:bg-zinc-800 rounded-md transition">
                  <i data-lucide="file-pen-line" class="w-3.5 h-3.5"></i>
                  <span>接力檢舉／調閱公文</span>
                </button>
              </div>
            </div>
          </article>
        `;
      }).join('');

      // Remote ledger sync bindings
      document.getElementById('btn-save-remote-url').addEventListener('click', () => {
        const val = document.getElementById('input-remote-url').value.trim();
        if (val && !isSafePublicHttpsUrl(val)) {
          showToast('僅允許公開 https:// 網址（不可使用本機或內網位址）');
          return;
        }
        saveRemoteUrl(val);
        openGithubModal();
        showToast(val ? '已儲存遠端同步網址' : '已清除遠端同步來源');
      });
      document.getElementById('btn-sync-remote').addEventListener('click', () => syncRemoteLedger(false));
      if (state.remoteUrl && isSafePublicHttpsUrl(state.remoteUrl)) {
        syncRemoteLedger(true);
      }

      // Canvas Image Redaction Editor bindings
      const rCanvas = document.getElementById('redact-canvas');
      const rCtx = rCanvas.getContext('2d');
      function startRedact(ev) {
        if (!redactor.history.length) return;
        ev.preventDefault();
        const pt = getCanvasPoint(rCanvas, ev);
        redactor.dragging = true;
        redactor.startX = pt.x;
        redactor.startY = pt.y;
      }
      function moveRedact(ev) {
        if (!redactor.dragging) return;
        ev.preventDefault();
        const pt = getCanvasPoint(rCanvas, ev);
        rCtx.putImageData(redactor.history[redactor.history.length - 1], 0, 0);
        const rx = Math.min(redactor.startX, pt.x);
        const ry = Math.min(redactor.startY, pt.y);
        const rw = Math.abs(pt.x - redactor.startX);
        const rh = Math.abs(pt.y - redactor.startY);
        rCtx.save();
        rCtx.strokeStyle = '#dc2626';
        rCtx.lineWidth = 2;
        rCtx.setLineDash([5, 4]);
        rCtx.strokeRect(rx, ry, rw, rh);
        rCtx.restore();
      }
      function endRedact(ev) {
        if (!redactor.dragging) return;
        redactor.dragging = false;
        const lastSnap = redactor.history[redactor.history.length - 1];
        rCtx.putImageData(lastSnap, 0, 0);
        const pt = ev.changedTouches ? getCanvasPoint(rCanvas, { touches: ev.changedTouches }) : getCanvasPoint(rCanvas, ev);
        const rx = Math.min(redactor.startX, pt.x);
        const ry = Math.min(redactor.startY, pt.y);
        const rw = Math.abs(pt.x - redactor.startX);
        const rh = Math.abs(pt.y - redactor.startY);
        if (rw < 4 || rh < 4) return;
        if (redactor.mode === 'black') {
          rCtx.fillStyle = '#09090b';
          rCtx.fillRect(rx, ry, rw, rh);
        } else {
          const cur = rCtx.getImageData(0, 0, rCanvas.width, rCanvas.height);
          rCtx.putImageData(applyMosaicToImageData(cur, rx, ry, rw, rh, 14), 0, 0);
        }
        redactor.history.push(rCtx.getImageData(0, 0, rCanvas.width, rCanvas.height));
        updateRedactorModeUI();
      }
      rCanvas.addEventListener('mousedown', startRedact);
      rCanvas.addEventListener('mousemove', moveRedact);
      window.addEventListener('mouseup', endRedact);
      rCanvas.addEventListener('touchstart', startRedact, { passive: false });
      rCanvas.addEventListener('touchmove', moveRedact, { passive: false });
      rCanvas.addEventListener('touchend', endRedact);

      document.getElementById('btn-redact-mode-black').addEventListener('click', () => { redactor.mode = 'black'; updateRedactorModeUI(); });
      document.getElementById('btn-redact-mode-mosaic').addEventListener('click', () => { redactor.mode = 'mosaic'; updateRedactorModeUI(); });
      document.getElementById('btn-redact-undo').addEventListener('click', () => {
        if (redactor.history.length > 1) {
          redactor.history.pop();
          rCtx.putImageData(redactor.history[redactor.history.length - 1], 0, 0);
          updateRedactorModeUI();
        }
      });
      document.getElementById('btn-redact-reset').addEventListener('click', () => {
        if (redactor.baseImageData) {
          redactor.history = [redactor.baseImageData];
          rCtx.putImageData(redactor.baseImageData, 0, 0);
          updateRedactorModeUI();
        }
      });
      document.getElementById('btn-close-redact-img').addEventListener('click', closeImageRedactor);
      document.getElementById('btn-cancel-redact-img').addEventListener('click', closeImageRedactor);
      document.getElementById('btn-confirm-redact-img').addEventListener('click', () => {
        const dataUrl = rCanvas.toDataURL('image/jpeg', 0.72);
        const cb = redactor.onComplete;
        closeImageRedactor();
        if (cb) cb(dataUrl);
      });

      if (window.lucide) window.lucide.createIcons();
    }

    function buildCaseMarkdown(c) {
      const sum = deriveVerificationSummary(c);
      const dMeta = DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer;
      const waybackLink = c.waybackUrl || `https://web.archive.org/web/*/${c.productUrl}`;
      const shotCount = (c.screenshots || []).length + (c.timeline || []).filter((t) => t.screenshot).length;
      return [
        `### [${c.id}] [${dMeta.label}] ${c.title}（${c.platform}）`,
        `- **檔案完整性雜湊**：\`${c.integrityHash}\`（修訂紀錄 ${(c.revisions || []).length} 筆）`,
        `- **最近實測狀態**：${getVerifyMeta(sum.effectiveStatus).label}（${c.lastCheckedDate || '未記錄'} / ${c.lastCheckedBy || '無'}）`,
        c.sku ? `- **規格／時段**：${c.sku}` : '',
        `- **來源網址**：${c.productUrl}`,
        `- **網頁存檔連結**：${waybackLink}`,
        `- **分類**：${c.category}`,
        c.pageClaim ? `- **宣稱／基準**：${c.pageClaim}` : '',
        c.specText ? `- **規格／實測現況**：${c.specText}` : '',
        `- **客觀差異摘要**：${c.summary}`,
        `- **政府正式公文／案號**：${c.agency} \`${c.letterNo}\`（發文日：${c.letterDate}；${c.docType}${c.statutoryDeadline ? `，法定期限 ${c.statutoryDeadline}` : ''}）`,
        c.agencyReplyExcerpt ? `- **政府回覆摘錄（已去個資）**：\n  > ${c.agencyReplyExcerpt}` : '',
        `- **本機存證截圖數量**：${shotCount} 張（匯出 Markdown 請另附去個資圖檔）`,
        (c.crossPlatformLinks || []).length > 0 ? `- **跨平台／相關對照連結**：\n${c.crossPlatformLinks.map((l) => `  - ${l.platform}：${l.url}`).join('\n')}` : '',
        `- **歷史時間軸**：`,
        ...(c.timeline || []).map((t) => `  - ${t.date} [${t.epistemic || '紀錄'}]（${t.actor}）：${t.note}`)
      ].filter(Boolean).join('\n');
    }

    function openLightbox(src) {
      document.getElementById('lightbox-img').src = src;
      document.getElementById('modal-lightbox').classList.remove('hidden');
    }

    function openDetailModal(caseId) {
      const c = state.cases.find((item) => item.id === caseId);
      if (!c) return;
      state.activeDetailId = caseId;
      state.pendingTimelineScreenshot = null;

      try { history.replaceState(null, '', `#case=${encodeURIComponent(caseId)}`); } catch (e) { /* ignore */ }

      const sum = deriveVerificationSummary(c);
      const meta = getVerifyMeta(sum.effectiveStatus);
      const dMeta = DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer;
      const ghUrl = buildGitHubIssueUrl(state.githubRepo, c);

      document.getElementById('detail-badges').innerHTML = `
        <span class="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-semibold rounded border ${meta.badge}">
          <span class="w-1.5 h-1.5 rounded-full ${meta.dot}"></span>${escapeHtml(meta.label)}
        </span>
        <span class="px-2 py-0.5 text-[11px] font-medium rounded bg-zinc-900 text-white">${escapeHtml(dMeta.label)}</span>
        <span class="px-2 py-0.5 text-[11px] font-medium rounded bg-amber-100 text-amber-950 mono-code">${escapeHtml(c.letterNo)}</span>
        <span class="px-2 py-0.5 text-[10px] rounded bg-zinc-50 border hairline text-zinc-500 mono-code">FNV: ${escapeHtml(c.integrityHash)}</span>
        ${(c.officialEnforcement && c.officialEnforcement.status === 'penalized')
          ? `<a href="${escapeHtml(c.officialEnforcement.decisionUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded bg-indigo-50 border border-indigo-200 text-indigo-800 hover:bg-indigo-100">已查核正式處分：${escapeHtml(c.officialEnforcement.decisionNo)}</a>`
          : `<span class="px-2 py-0.5 text-[11px] font-medium rounded bg-zinc-100 text-zinc-700 border hairline">目前僅止於行政勸導／陳情（非正式裁罰）</span>`
        }
        <a href="${escapeHtml((OFFICIAL_ENFORCEMENT_PORTALS[c.domain || 'consumer'] || OFFICIAL_ENFORCEMENT_PORTALS.consumer).url)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-white border hairline text-zinc-700 hover:border-zinc-900">查官方處分紀錄 ↗</a>
        <button id="btn-copy-citation" type="button" class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-zinc-900 text-white hover:bg-zinc-700 transition">複製可驗證引用卡</button>
        <button id="btn-copy-short-share" type="button" class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-white border hairline text-zinc-700 hover:border-zinc-900 transition">短版社群分享</button>
        <button id="btn-export-evidence" type="button" class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-emerald-700 text-white hover:bg-emerald-800 transition">匯出 SHA-256 證據包</button>
        <button id="btn-export-dossier" type="button" class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-white border hairline text-zinc-700 hover:border-zinc-900 transition">匯出單案簡報 HTML</button>
        <button id="btn-export-foia" type="button" class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-white border hairline text-zinc-700 hover:border-zinc-900 transition">下載政資法申請書</button>
        <button id="btn-print-case" type="button" class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-white border hairline text-zinc-700 hover:border-zinc-900 transition">列印此案</button>
        ${(!c.waybackUrl && buildWaybackSaveUrl(c.productUrl)) ? `<a id="btn-wayback-save" href="${escapeHtml(buildWaybackSaveUrl(c.productUrl))}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-amber-50 border border-amber-300 text-amber-900 hover:bg-amber-100">送 Wayback 存檔 ↗</a>` : ''}
        <button id="btn-toggle-watch-detail" type="button" class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-white border hairline text-zinc-700 hover:border-amber-500 transition">${(state.watchlist || []).includes(c.id) ? '★ 已關注' : '☆ 加入關注'}</button>
        <button id="btn-toggle-compare-detail" type="button" class="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded bg-white border hairline text-zinc-700 hover:border-zinc-900 transition">${(state.compareIds || []).includes(c.id) ? '✓ 已列入比較' : '+ 列入比較'}</button>
      `;
      document.getElementById('detail-title').textContent = c.title;

      const hasPrivateRaw = Boolean(state.privateVault[c.id]);
      const caseShotsHtml = (c.screenshots || []).length > 0
        ? `
          <div class="space-y-1.5">
            <div class="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">初報存證截圖</div>
            <div class="flex flex-wrap gap-2">
              ${c.screenshots.map((src, idx) => { const safe = escapeHtml(safeImageDataUrl(src)); return safe ? `<button type="button" aria-label="放大檢視存證截圖 ${idx + 1}" data-lightbox-src="${safe}" class="rounded-md overflow-hidden border hairline hover:opacity-90"><img src="${safe}" alt="存證截圖 ${idx + 1}" class="h-24 w-auto object-cover" /></button>` : ''; }).join('')}
            </div>
          </div>
        `
        : '';

      const tlAllCount = filterTimelineByCategory(c.timeline, 'all').length;
      const tlGovCount = filterTimelineByCategory(c.timeline, 'government').length;
      const tlObsCount = filterTimelineByCategory(c.timeline, 'observation').length;
      const tlCorCount = filterTimelineByCategory(c.timeline, 'correction').length;
      const timelineHtml = renderTimelineItemsHtml(c.timeline || []);

      const crossLinksHtml = (c.crossPlatformLinks || []).length > 0
        ? `<ul class="space-y-1 text-xs">${c.crossPlatformLinks.map((l) => `<li class="flex items-center gap-2"><span class="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700">${escapeHtml(l.platform)}</span><a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer" class="text-blue-700 hover:underline truncate">${escapeHtml(l.url)}</a></li>`).join('')}</ul>`
        : '<p class="text-[11px] text-zinc-400">尚未登錄跨平台或相關對照連結。</p>';

      const relatedCases = buildRelatedCasesIndex(state.cases, c);
      const relatedCasesHtml = relatedCases.length > 0
        ? `<div class="mt-2 pt-2 border-t hairline space-y-1"><div class="text-[11px] font-semibold text-zinc-600">站內自動關聯案件（${relatedCases.length}）</div><ul class="space-y-1">${relatedCases.map((rc) => `<li class="flex items-center justify-between gap-2 text-xs"><button type="button" data-open-related-id="${escapeHtml(rc.id)}" class="text-left text-blue-700 hover:underline truncate">${escapeHtml(rc.id)} · ${escapeHtml(rc.title)}</button><span class="px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-600 text-[10px] whitespace-nowrap">${escapeHtml(rc.reasons.join('／'))}</span></li>`).join('')}</ul></div>`
        : '';

      const revisionsHtml = (c.revisions || []).map((r) => `<li class="text-[11px] text-zinc-500 tabular-nums">${escapeHtml(r.at)} · ${escapeHtml(r.actor)}：${escapeHtml(r.action)}</li>`).join('');

      document.getElementById('detail-body').innerHTML = `
        ${sum.hasConflict ? `
          <div class="bg-violet-50 border border-violet-200 rounded-lg p-3 text-xs text-violet-900">
            <strong>偵測到矛盾實測紀錄：</strong>時間軸同時存在「狀況仍在」與「已改善」回報，系統已自動標記為「存在矛盾實測」，歡迎附加截圖交叉複查。
          </div>
        ` : ''}

                ${(c.pageClaim && c.specText) ? `
          <details id="claim-spec-diff-panel" class="rounded-lg border hairline bg-zinc-50/70 p-3 text-xs">
            <summary class="cursor-pointer font-semibold text-zinc-800 select-none">檢視「頁面宣稱 vs. 實際規格」文字差異比對 ▾</summary>
            <div class="mt-2 p-2.5 rounded bg-white border hairline leading-relaxed text-zinc-800">${computeTextDiffHtml(c.pageClaim, c.specText)}</div>
          </details>
        ` : ''}

        <details id="enforcement-details-panel" class="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3.5 text-xs">
          <summary class="cursor-pointer font-semibold text-indigo-950 flex items-center justify-between gap-2 select-none">
            <span>補登主管機關正式處分書（僅限已有公開字號與 https:// 官方網址之裁處）</span>
            <span class="text-[11px] font-normal text-indigo-700">${(c.officialEnforcement && c.officialEnforcement.status === 'penalized') ? '已登錄：' + escapeHtml(c.officialEnforcement.decisionNo) : '展開登錄 ▾'}</span>
          </summary>
          <form id="form-official-enforcement" class="mt-3 space-y-2.5">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input id="enf-decision-no" type="text" required value="${escapeHtml((c.officialEnforcement && c.officialEnforcement.decisionNo) || '')}" placeholder="正式處分書字號（例：公處字第115000012號）" class="px-2.5 py-1.5 text-xs bg-white border hairline rounded-md focus:outline-none focus:border-indigo-700" />
              <input id="enf-decision-date" type="date" value="${escapeHtml((c.officialEnforcement && c.officialEnforcement.decisionDate) || todayStr())}" class="px-2.5 py-1.5 text-xs bg-white border hairline rounded-md focus:outline-none focus:border-indigo-700" />
            </div>
            <input id="enf-decision-url" type="url" required value="${escapeHtml((c.officialEnforcement && c.officialEnforcement.decisionUrl) || '')}" placeholder="官方公開處分書網址（必須為 https://）" class="w-full px-2.5 py-1.5 text-xs bg-white border hairline rounded-md focus:outline-none focus:border-indigo-700" />
            <input id="enf-summary" type="text" value="${escapeHtml((c.officialEnforcement && c.officialEnforcement.summary) || '')}" placeholder="客觀處分重點摘錄（選填，勿含個人姓名或電話）" class="w-full px-2.5 py-1.5 text-xs bg-white border hairline rounded-md focus:outline-none focus:border-indigo-700" />
            <div class="flex items-center justify-between gap-2">
              <span id="enf-form-msg" class="text-[11px] text-zinc-600">送出後將自動寫入審計修訂軌跡與時間軸。</span>
              <button id="btn-save-enforcement" type="submit" class="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-md transition whitespace-nowrap">儲存正式處分紀錄</button>
            </div>
          </form>
        </details>

        <div class="space-y-2">
          <div class="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">來源依據與檔案歸屬</div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div class="bg-zinc-50 border hairline rounded p-2.5">
              <div class="text-[10px] text-zinc-400 uppercase">${c.domain === 'consumer' ? '商品頁面宣稱' : '現場標線／法規基準'}</div>
              <div class="text-zinc-800 mt-0.5">${escapeHtml(c.pageClaim || c.summary)}</div>
            </div>
            <div class="bg-zinc-50 border hairline rounded p-2.5">
              <div class="text-[10px] text-zinc-400 uppercase">${c.domain === 'consumer' ? '頁面規格說明' : '實測觀察客觀狀況'}</div>
              <div class="text-zinc-800 mt-0.5">${escapeHtml(c.specText || '未分欄填寫')}</div>
            </div>
          </div>
          <p class="text-xs text-zinc-600 leading-relaxed">${escapeHtml(c.summary)}</p>
          <div class="flex flex-wrap items-center gap-3 text-xs pt-0.5">
            <a href="${escapeHtml(c.productUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 font-medium text-zinc-800 hover:text-zinc-950 underline decoration-zinc-300 underline-offset-2">
              <span>來源頁面</span>
              <i data-lucide="external-link" class="w-3 h-3"></i>
            </a>
            <a href="https://web.archive.org/save/${encodeURIComponent(c.productUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-zinc-600 hover:text-zinc-900">
              <i data-lucide="archive" class="w-3.5 h-3.5"></i>
              <span>存檔至 Wayback</span>
            </a>
            <a href="${escapeHtml(c.waybackUrl || `https://web.archive.org/web/*/${encodeURIComponent(c.productUrl)}`)}" target="_blank" rel="noopener noreferrer" class="text-zinc-500 hover:text-zinc-900">查看歷史快照</a>
            <button id="btn-copy-deeplink" type="button" class="inline-flex items-center gap-1 text-zinc-500 hover:text-zinc-900">
              <i data-lucide="link-2" class="w-3.5 h-3.5"></i>
              <span>複製單案代碼</span>
            </button>
          </div>
        </div>

        ${caseShotsHtml}

        ${c.agencyReplyExcerpt ? `
        <div class="bg-[#faf9f6] border hairline rounded-lg p-3.5 space-y-1.5">
          <div class="text-xs font-semibold text-zinc-800 flex items-center justify-between gap-2">
            <span>政府正式回覆摘錄（公開去個資版）</span>
            <span class="mono-code text-[11px] text-amber-900">${escapeHtml(c.letterNo)}</span>
          </div>
          <blockquote class="text-xs text-zinc-600 leading-relaxed border-l-2 border-amber-400 pl-3">${escapeHtml(c.agencyReplyExcerpt)}</blockquote>
          <div class="text-[11px] text-zinc-500 pt-1 flex flex-wrap gap-x-4 gap-y-1">
            <span>公文性質：${escapeHtml(c.docType || '行政勸導')}</span>
            ${c.statutoryDeadline ? `<span>法定改正期限：${escapeHtml(c.statutoryDeadline)}</span>` : ''}
            <span>初報提供：${escapeHtml(c.submittedBy || '匿名')}（${escapeHtml(c.submittedAt || c.letterDate)}）</span>
          </div>
          ${hasPrivateRaw ? `<div class="text-[11px] text-amber-800 pt-1">本機私密區另存有原始未去識別化信件，不會隨公開檔匯出。</div>` : ''}
        </div>
        ` : ''}

        <div class="space-y-2">
          <div class="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">跨平台／相關對照連結</div>
          ${crossLinksHtml}${relatedCasesHtml}
          <form id="form-add-crosslink" class="flex flex-wrap gap-2 pt-1">
            <input id="cl-platform" type="text" required placeholder="平台／來源名稱" class="w-32 px-2 py-1 text-xs border hairline rounded bg-white" />
            <input id="cl-url" type="url" required placeholder="https://..." class="flex-1 min-w-[180px] px-2 py-1 text-xs border hairline rounded bg-white" />
            <button type="submit" class="px-2.5 py-1 text-xs font-medium bg-zinc-100 hover:bg-zinc-200 text-zinc-800 rounded">新增對照</button>
          </form>
        </div>

        <div class="space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">完整歷史與眾包實測時間軸（不可抹除）</div>
            <div id="detail-timeline-filters" class="flex flex-wrap items-center gap-1" role="group" aria-label="時間軸事實分層篩選">
              <button type="button" data-tl-filter="all" aria-pressed="true" class="px-2 py-0.5 text-[11px] font-medium rounded border hairline bg-zinc-900 text-white">全部（${tlAllCount}）</button>
              <button type="button" data-tl-filter="government" aria-pressed="false" class="px-2 py-0.5 text-[11px] font-medium rounded border hairline bg-white text-zinc-600 hover:bg-zinc-50">政府公文（${tlGovCount}）</button>
              <button type="button" data-tl-filter="observation" aria-pressed="false" class="px-2 py-0.5 text-[11px] font-medium rounded border hairline bg-white text-zinc-600 hover:bg-zinc-50">實測觀察（${tlObsCount}）</button>
              <button type="button" data-tl-filter="correction" aria-pressed="false" class="px-2 py-0.5 text-[11px] font-medium rounded border hairline bg-white text-zinc-600 hover:bg-zinc-50">商家澄清（${tlCorCount}）</button>
            </div>
          </div>
          <ol id="detail-timeline-list" class="pt-1">${timelineHtml}</ol>
        </div>

        <form id="form-add-timeline" class="bg-zinc-50 border hairline rounded-lg p-3.5 space-y-2.5">
          <div class="text-xs font-semibold text-zinc-800">接力實測回報（保留歷史，附加新紀錄）</div>
          <div id="tl-pii-warning" class="hidden bg-amber-50 border border-amber-300 rounded-md p-2 flex items-center justify-between gap-2 text-[11px] text-amber-900">
            <span id="tl-pii-msg">偵測到疑似個資／車牌，建議先遮蔽。</span>
            <button id="btn-redact-tl-pii" type="button" class="px-2 py-0.5 font-semibold bg-amber-200 hover:bg-amber-300 rounded">一鍵遮蔽</button>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <select id="tl-result" class="px-2.5 py-1.5 text-xs border hairline rounded-md bg-white font-medium text-zinc-800">
              <option value="persists">實測：狀況仍在</option>
              <option value="modified">實測：已修改改善</option>
              <option value="delisted">實測：已下架／已移除</option>
              <option value="unreproducible">實測：無法重現／待查</option>
              <option value="correction">更正／澄清聲明（商家或利害關係人）</option>
            </select>
            <input id="tl-actor" type="text" required value="匿名 B 君" placeholder="代稱（如 匿名 B 君）" class="px-2.5 py-1.5 text-xs border hairline rounded-md bg-white" />
            <input id="tl-date" type="date" required value="${escapeHtml(state.refDate)}" class="px-2.5 py-1.5 text-xs border hairline rounded-md bg-white tabular-nums" />
          </div>
          <input id="tl-archive-url" type="url" placeholder="本次實測存檔連結（如 Wayback URL，選填）" class="w-full px-2.5 py-1.5 text-xs border hairline rounded-md bg-white" />
          <textarea id="tl-note" required rows="2" placeholder="記錄客觀所見（勿填個人車牌或門牌）。" class="w-full px-2.5 py-1.5 text-xs border hairline rounded-md bg-white"></textarea>
          <div class="flex flex-wrap items-center justify-between gap-2">
            <input id="tl-screenshot" type="file" accept="image/*" class="text-[11px] text-zinc-600 file:mr-2 file:py-1 file:px-2.5 file:rounded file:border-0 file:text-[11px] file:font-semibold file:bg-zinc-200 file:text-zinc-700" />
            <button type="submit" class="px-3 py-1.5 text-xs font-semibold text-white bg-zinc-900 hover:bg-zinc-800 rounded-md">提交實測紀錄</button>
          </div>
        </form>

        <div class="space-y-1.5">
          <div class="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">修訂稽核軌跡（Audit Log）</div>
          <ul class="space-y-1 bg-zinc-50 border hairline rounded p-2.5">${revisionsHtml || '<li class="text-[11px] text-zinc-400">尚無修訂紀錄</li>'}</ul>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t hairline">
          <div class="flex flex-wrap gap-2">
            ${ghUrl ? `<a href="${escapeHtml(ghUrl)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md"><i data-lucide="git-pull-request" class="w-3.5 h-3.5"></i><span>一鍵開 GitHub Issue</span></a>` : ''}
            <button id="btn-copy-md" type="button" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200 rounded-md">
              <i data-lucide="file-text" class="w-3.5 h-3.5"></i>
              <span>複製 GitHub Issue</span>
            </button>
            <button id="btn-download-md" type="button" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200 rounded-md">
              <i data-lucide="file-down" class="w-3.5 h-3.5"></i>
              <span>下載 .md 檔案</span>
            </button>
          <button id="btn-export-audit-csv" type="button" class="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border hairline hover:bg-zinc-50 text-zinc-700 rounded-md">匯出稽核軌跡 CSV</button>
            <button id="btn-copy-social" type="button" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200 rounded-md">
              <i data-lucide="share-2" class="w-3.5 h-3.5"></i>
              <span>複製社群接力文</span>
            </button>
          </div>
          <button id="btn-detail-to-relay" type="button" class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-zinc-900 hover:bg-zinc-800 rounded-md">
            <i data-lucide="file-pen-line" class="w-3.5 h-3.5"></i>
            <span>接力檢舉／調閱</span>
          </button>
        </div>
      `;

      document.getElementById('modal-detail').classList.remove('hidden');
      if (window.lucide) window.lucide.createIcons();

      document.querySelectorAll('[data-lightbox-src]').forEach((el) => {
        el.addEventListener('click', () => openLightbox(el.getAttribute('data-lightbox-src')));
      });

      document.getElementById('btn-copy-deeplink').addEventListener('click', () => {
        copyText(`#case=${c.id}`, `已複製單案定位代碼 #case=${c.id}`);
      });

      document.getElementById('form-add-crosslink').addEventListener('submit', (e) => {
        e.preventDefault();
        const plat = document.getElementById('cl-platform').value.trim();
        const url = document.getElementById('cl-url').value.trim();
        if (!plat || !url) return;
        c.crossPlatformLinks = c.crossPlatformLinks || [];
        c.crossPlatformLinks.push({ platform: plat, url });
        c.revisions = c.revisions || [];
        c.revisions.push({ at: state.refDate, actor: '匿名協作者', action: `新增對照連結（${plat}）` });
        saveCases();
        renderCases();
        openDetailModal(c.id);
        showToast('已新增對照連結');
      });

      const tlNote = document.getElementById('tl-note');
      const tlPiiBanner = document.getElementById('tl-pii-warning');
      tlNote.addEventListener('input', () => {
        const hits = detectPii(tlNote.value);
        if (hits.length > 0) {
          document.getElementById('tl-pii-msg').textContent = `偵測到疑似 ${hits.map((h) => h.type).join('、')}，建議先遮蔽。`;
          tlPiiBanner.classList.remove('hidden');
        } else {
          tlPiiBanner.classList.add('hidden');
        }
      });
      document.getElementById('btn-redact-tl-pii').addEventListener('click', () => {
        tlNote.value = redactPii(tlNote.value);
        tlPiiBanner.classList.add('hidden');
        showToast('已自動遮蔽疑似個資／車牌');
      });

      document.getElementById('tl-screenshot').addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) { state.pendingTimelineScreenshot = null; return; }
        openImageRedactor(file, (dataUrl) => {
          state.pendingTimelineScreenshot = dataUrl;
          showToast('已套用遮蔽並載入實測截圖');
        });
      });

      document.getElementById('form-add-timeline').addEventListener('submit', (e) => {
        e.preventDefault();
        const result = document.getElementById('tl-result').value;
        const actor = document.getElementById('tl-actor').value.trim() || '匿名查核者';
        const date = document.getElementById('tl-date').value || state.refDate;
        const archiveUrl = document.getElementById('tl-archive-url').value.trim();
        const note = tlNote.value.trim();
        if (!note) return;

        const typeMap = { persists: 'check_persists', modified: 'check_modified', delisted: 'check_delisted', unreproducible: 'check_unreproducible', correction: 'correction' };
        const entry = {
          date,
          actor,
          type: typeMap[result] || 'update',
          epistemic: result === 'correction' ? '商家／當事人澄清' : (result === 'unreproducible' ? '已失效／無法重現' : '使用者實測觀察'),
          note
        };
        if (archiveUrl) entry.archiveUrl = archiveUrl;
        if (state.pendingTimelineScreenshot) entry.screenshot = state.pendingTimelineScreenshot;

        c.timeline.push(entry);
        if (result === 'persists' || result === 'modified' || result === 'delisted') c.verifyStatus = result;
        c.lastCheckedDate = date;
        c.lastCheckedBy = actor;
        c.revisions = c.revisions || [];
        c.revisions.push({ at: date, actor, action: `新增實測回報（${result}）` });
        state.pendingTimelineScreenshot = null;
        saveCases();
        renderCases();
        openDetailModal(c.id);
        showToast('已附加實測紀錄並寫入稽核軌跡');
      });

      document.getElementById('btn-copy-md').addEventListener('click', () => copyText(buildCaseMarkdown(c), '已複製 GitHub Issue Markdown'));
      document.getElementById('btn-download-md').addEventListener('click', () => {
        downloadTextFile(`${c.id}-${c.letterNo}.md`, buildCaseMarkdown(c), 'text/markdown;charset=utf-8');
        showToast('已下載單案 Markdown 檔案');
      });
      const auditCsvBtn = document.getElementById('btn-export-audit-csv');
      if (auditCsvBtn) {
        auditCsvBtn.addEventListener('click', () => {
          downloadTextFile(`${c.id}-audit-trail.csv`, buildRevisionAuditCsv(c), 'text/csv;charset=utf-8');
          showToast('已下載單案時間軸與稽核軌跡 CSV');
        });
      }
      document.getElementById('btn-copy-social').addEventListener('click', () => {
        const elapsed = Math.max(0, daysBetween(c.letterDate, state.refDate));
        const post = [
          `【公民監督公開紀錄｜${dMeta.label}｜${c.platform}】`,
          `標的：${c.title}`,
          `客觀現況：${c.summary}`,
          `公文／案號：${c.agency} ${c.letterNo}（${toRocDate(c.letterDate)}，距今 ${elapsed} 天）。`,
          `接力查核：歡迎實測現況，若未改善可援引「${c.letterNo}」續行反映。`,
          `來源連結：${c.productUrl}`
        ].join('\n');
        copyText(post, '已複製社群接力貼文');
      });
      const tlFilterGroup = document.getElementById('detail-timeline-filters');
      const tlListEl = document.getElementById('detail-timeline-list');
      if (tlFilterGroup && tlListEl) {
        tlFilterGroup.querySelectorAll('[data-tl-filter]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const cat = btn.getAttribute('data-tl-filter') || 'all';
            tlFilterGroup.querySelectorAll('[data-tl-filter]').forEach((b) => {
              const active = b === btn;
              b.setAttribute('aria-pressed', active ? 'true' : 'false');
              b.className = active
                ? 'px-2 py-0.5 text-[11px] font-medium rounded border hairline bg-zinc-900 text-white'
                : 'px-2 py-0.5 text-[11px] font-medium rounded border hairline bg-white text-zinc-600 hover:bg-zinc-50';
            });
            tlListEl.innerHTML = renderTimelineItemsHtml(filterTimelineByCategory(c.timeline, cat));
            tlListEl.querySelectorAll('[data-lightbox-src]').forEach((lb) => {
              lb.addEventListener('click', () => openLightbox(lb.getAttribute('data-lightbox-src')));
            });
          });
        });
      }
      document.getElementById('btn-detail-to-relay').addEventListener('click', () => { closeDetailModal(); openRelayModal(c.id); });
    }

    function closeDetailModal() {
      document.getElementById('modal-detail').classList.add('hidden');
      state.activeDetailId = null;
      state.pendingTimelineScreenshot = null;
      try {
        if (window.location.hash.startsWith('#case=')) history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch (e) { /* ignore */ }
    }

    function buildFoiaLetter(c) {
      const purpose = document.getElementById('foia-purpose').value.trim() || '監督行政指導與公害／交通陳情落實情形及維護公共利益';
      return [
        `【主旨】依《政府資訊公開法》申請提供 ${c.agency} ${toRocDate(c.letterDate)}「${c.letterNo}」公文／處理紀錄（去識別化版本）`,
        '',
        `${c.agency} 您好：`,
        '',
        '一、依據《政府資訊公開法》第 9 條及第 10 條規定，申請提供下列政府資訊：',
        `   - 公文／案號：${c.letterNo}（日期：${toRocDate(c.letterDate)}）`,
        `   - 案關事項：${c.platform}「${c.title}」之行政勸導或陳情處理紀錄（計 1 件）`,
        `   - 申請用途：${purpose}（屬公益監督用途，併請依第 22 條審酌減免規費）`,
        '',
        '二、如該文件內容涉及個人隱私或營業秘密，請依《政府資訊公開法》第 18 條第 2 項「分離原則」，僅就應限制公開部分遮蔽，並以電子檔提供其餘內容。',
        '',
        '三、併請依《政府資訊公開法》第 12 條第 1 項規定於受理之日起 15 日內為准駁之決定；如認不予提供或部分限制公開，請以書面載明具體法定理由及救濟教示。',
        '',
        '（送件前請補填：申請人姓名、出生年月日、身分證字號、通訊地址、聯絡電話及申請日期）'
      ].join('\n');
    }

    function updateRelayPreview() {
      const c = state.cases.find((item) => item.id === state.activeRelayId);
      if (!c) return;
      const preview = document.getElementById('relay-preview');
      const label = document.getElementById('relay-preview-label');
      const logBtn = document.getElementById('btn-log-relay');
      if (state.relayTab === 'foia') {
        preview.value = buildFoiaLetter(c);
        label.textContent = '《政府資訊公開法》調閱申請書預覽（可直接編輯）';
        logBtn.classList.add('hidden');
      } else {
        const checkDate = document.getElementById('relay-check-date').value || state.refDate;
        const obs = document.getElementById('relay-observation').value.trim();
        const args = Array.from(document.querySelectorAll('.relay-arg:checked')).map((el) => el.value);
        preview.value = buildDomainRelayLetter(c, checkDate, obs, args);
        label.textContent = '接力補件／續行陳情文預覽（可直接編輯）';
        logBtn.classList.remove('hidden');
      }
    }

    function setRelayTab(tab) {
      state.relayTab = tab;
      const t1 = document.getElementById('tab-relay-complaint');
      const t2 = document.getElementById('tab-relay-foia');
      const p1 = document.getElementById('pane-relay-options');
      const p2 = document.getElementById('pane-foia-options');
      if (tab === 'complaint') {
        t1.className = 'px-3 py-2 text-xs font-semibold border-b-2 border-zinc-900 text-zinc-900 -mb-px';
        t2.className = 'px-3 py-2 text-xs font-medium border-b-2 border-transparent text-zinc-500 hover:text-zinc-900 -mb-px';
        p1.classList.remove('hidden');
        p2.classList.add('hidden');
      } else {
        t2.className = 'px-3 py-2 text-xs font-semibold border-b-2 border-zinc-900 text-zinc-900 -mb-px';
        t1.className = 'px-3 py-2 text-xs font-medium border-b-2 border-transparent text-zinc-500 hover:text-zinc-900 -mb-px';
        p2.classList.remove('hidden');
        p1.classList.add('hidden');
      }
      updateRelayPreview();
    }

    function openRelayModal(caseId) {
      const c = state.cases.find((item) => item.id === caseId);
      if (!c) return;
      state.activeRelayId = caseId;
      const dMeta = DOMAIN_META[c.domain || 'consumer'] || DOMAIN_META.consumer;
      document.getElementById('relay-subtitle').textContent = `${dMeta.label} · ${c.platform} · ${c.letterNo}`;
      document.getElementById('relay-check-date').value = state.refDate;
      document.getElementById('relay-observation').value = c.domain === 'consumer'
        ? '商品主標題仍保留誤導字樣，第一屏主圖未見真實材質說明。'
        : '實地確認原狀況仍持續發生，未見明顯改善。';
      document.getElementById('link-relay-portal').href = c.agencyPortal || AGENCY_PORTALS[c.agency] || dMeta.defaultPortal;

      const consumerArgs = document.getElementById('relay-consumer-args');
      const notice = document.getElementById('relay-domain-notice');
      if ((c.domain || 'consumer') === 'consumer') {
        consumerArgs.classList.remove('hidden');
        notice.classList.add('hidden');
      } else {
        consumerArgs.classList.add('hidden');
        notice.textContent = dMeta.privacyTip;
        notice.classList.remove('hidden');
      }

      setRelayTab('complaint');
      document.getElementById('modal-relay').classList.remove('hidden');
      if (window.lucide) window.lucide.createIcons();
    }

    function closeRelayModal() {
      document.getElementById('modal-relay').classList.add('hidden');
      state.activeRelayId = null;
    }

    function openNewCaseModal() {
      document.getElementById('form-new-case').reset();
      const targetDomain = state.domainFilter === 'all' ? 'consumer' : state.domainFilter;
      document.getElementById('new-domain').value = targetDomain;
      updateNewFormDomainUI(targetDomain);
      document.getElementById('new-letter-date').value = state.refDate;
      document.getElementById('parse-status-msg').textContent = '解析失敗時保留原文，不覆蓋已填欄位';
      state.pendingNewScreenshot = null;
      document.getElementById('new-screenshot-preview').classList.add('hidden');
      document.getElementById('new-pii-warning').classList.add('hidden');
      document.getElementById('new-neutrality-warning').classList.add('hidden');
      document.getElementById('modal-new-case').classList.remove('hidden');
    }

    function closeNewCaseModal() {
      document.getElementById('modal-new-case').classList.add('hidden');
      state.pendingNewScreenshot = null;
    }

    function openGithubModal() {
      document.getElementById('input-github-repo').value = state.githubRepo || '';
      document.getElementById('github-repo-status').textContent = state.githubRepo
        ? `已綁定倉儲：${state.githubRepo}（檔案詳情頁將顯示「一鍵開 GitHub Issue」按鈕）`
        : '目前尚未設定倉儲（仍可使用「複製 GitHub Issue」與下載 .md）。';
      document.getElementById('input-remote-url').value = state.remoteUrl || '';
      document.getElementById('remote-sync-status').textContent = state.remoteUrl
        ? `目前來源：${state.remoteUrl}`
        : '尚未設定遠端同步來源（僅使用本機儲存）。';
      const usage = estimateStorageUsage(state.cases, state.privateVault);
      document.getElementById('storage-quota-text').textContent = `${usage.totalKB} KB / ${usage.quotaKB} KB (${usage.pct}%)`;
      const bar = document.getElementById('storage-quota-bar');
      bar.style.width = `${Math.max(2, usage.pct)}%`;
      bar.className = usage.nearLimit ? 'h-full bg-rose-600 transition-all' : 'h-full bg-zinc-900 transition-all';
      document.getElementById('storage-quota-hint').textContent = usage.nearLimit
        ? '警告：本機儲存空間已逾 75%，建議立即匯出公開 JSON 並減少大圖留存。'
        : `公開檔案 ${usage.publicKB} KB · 私密原始區 ${usage.privateKB} KB（建議定期匯出備份）。`;
      document.getElementById('modal-github').classList.remove('hidden');
    }

    function closeAllModals() {
      closeDetailModal();
      closeRelayModal();
      closeNewCaseModal();
      document.getElementById('modal-github').classList.add('hidden');
      document.getElementById('modal-guide').classList.add('hidden');
      document.getElementById('modal-reset').classList.add('hidden');
      document.getElementById('modal-lightbox').classList.add('hidden');
      closeImageRedactor();
    }

    function isAnyModalOpen() {
      return ['modal-detail', 'modal-relay', 'modal-new-case', 'modal-github', 'modal-guide', 'modal-reset', 'modal-lightbox', 'modal-redact-img']
        .some((id) => !document.getElementById(id).classList.contains('hidden'));
    }

    function init() {
      state.cases = loadCases();
      state.privateVault = loadPrivateVault();
      state.githubRepo = loadGithubRepo();
      state.remoteUrl = loadRemoteUrl();
      renderCases();

      if (window.location.hash && window.location.hash.startsWith('#case=')) {
        const targetId = decodeURIComponent(window.location.hash.slice(6));
        if (state.cases.some((c) => c.id === targetId)) openDetailModal(targetId);
      }

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { if (isAnyModalOpen()) closeAllModals(); return; }
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || isAnyModalOpen()) return;
        if (e.key === '/') { e.preventDefault(); document.getElementById('input-search').focus(); }
        else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); openNewCaseModal(); }
        else if (e.key === 'v' || e.key === 'V') { e.preventDefault(); state.viewMode = state.viewMode === 'card' ? 'table' : 'card'; renderCases(); }
        else if (e.key === '?') { e.preventDefault(); const gm = document.getElementById('modal-guide'); if (gm) gm.classList.remove('hidden'); }
      });

      document.getElementById('input-ref-date').addEventListener('change', (e) => {
        if (e.target.value) { state.refDate = e.target.value; renderCases(); }
      });

      document.getElementById('domain-filter-group').addEventListener('click', (e) => {
        const btn = e.target.closest('.domain-pill');
        if (!btn) return;
        state.domainFilter = btn.getAttribute('data-domain');
        renderCases();
      });

      document.getElementById('btn-toggle-leaderboard').addEventListener('click', () => {
        state.leaderboardOpen = !state.leaderboardOpen;
        document.getElementById('leaderboard-panel').classList.toggle('hidden', !state.leaderboardOpen);
      });
      document.getElementById('leaderboard-body').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-filter-platform]');
        if (!btn) return;
        const platform = btn.getAttribute('data-filter-platform');
        state.search = platform;
        document.getElementById('input-search').value = platform;
        renderCases();
        showToast(`已篩選：${platform}`);
      });

      document.getElementById('btn-view-card').addEventListener('click', () => { state.viewMode = 'card'; renderCases(); });
      document.getElementById('btn-view-table').addEventListener('click', () => { state.viewMode = 'table'; renderCases(); });

      document.getElementById('input-search').addEventListener('input', (e) => { state.search = e.target.value; renderCases(); });
      document.getElementById('select-agency').addEventListener('change', (e) => { state.agencyFilter = e.target.value; renderCases(); });
      document.getElementById('select-sort').addEventListener('change', (e) => { state.sortBy = e.target.value; renderCases(); });
      document.getElementById('status-filter-group').addEventListener('click', (e) => {
        const btn = e.target.closest('.status-pill');
        if (!btn) return;
        state.statusFilter = btn.getAttribute('data-status');
        renderCases();
      });

      document.getElementById('case-list').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-action]');
        if (!btn) return;
        const action = btn.getAttribute('data-action');
        if (action === 'copy-letter') copyText(btn.getAttribute('data-letter'), '已複製公文／案號');
        else if (action === 'open-detail') openDetailModal(btn.getAttribute('data-id'));
        else if (action === 'open-relay') openRelayModal(btn.getAttribute('data-id'));
      });

      document.getElementById('btn-close-detail').addEventListener('click', closeDetailModal);
      document.getElementById('modal-detail').addEventListener('click', (e) => { if (e.target.id === 'modal-detail') closeDetailModal(); });

      document.getElementById('btn-close-relay').addEventListener('click', closeRelayModal);
      document.getElementById('modal-relay').addEventListener('click', (e) => { if (e.target.id === 'modal-relay') closeRelayModal(); });
      document.getElementById('tab-relay-complaint').addEventListener('click', () => setRelayTab('complaint'));
      document.getElementById('tab-relay-foia').addEventListener('click', () => setRelayTab('foia'));
      ['relay-check-date', 'relay-observation', 'foia-purpose'].forEach((id) => document.getElementById(id).addEventListener('input', updateRelayPreview));
      document.querySelectorAll('.relay-arg').forEach((cb) => cb.addEventListener('change', updateRelayPreview));
      document.getElementById('btn-copy-relay').addEventListener('click', () => {
        copyText(document.getElementById('relay-preview').value, state.relayTab === 'foia' ? '已複製政資法調閱申請書' : '已複製接力陳情／檢舉文');
      });
      document.getElementById('btn-log-relay').addEventListener('click', () => {
        const c = state.cases.find((item) => item.id === state.activeRelayId);
        if (!c) return;
        const date = document.getElementById('relay-check-date').value || state.refDate;
        const actor = document.getElementById('relay-checker-name').value.trim() || '匿名 B 君';
        const obs = document.getElementById('relay-observation').value.trim() || '實測狀況仍在，已生成接力補件文。';
        c.timeline.push({ date, actor, type: 'relay', epistemic: '使用者實測觀察', note: `接力複查：${obs}（援引 ${c.letterNo}）` });
        c.verifyStatus = 'persists';
        c.lastCheckedDate = date;
        c.lastCheckedBy = actor;
        c.revisions = c.revisions || [];
        c.revisions.push({ at: date, actor, action: '生成接力補件並登錄實測' });
        saveCases();
        renderCases();
        closeRelayModal();
        showToast('已記錄本次實測與接力 (+1)');
      });

      // New case modal
      document.getElementById('btn-open-new-case').addEventListener('click', openNewCaseModal);
      document.getElementById('btn-close-new-case').addEventListener('click', closeNewCaseModal);
      document.getElementById('btn-cancel-new-case').addEventListener('click', closeNewCaseModal);
      document.getElementById('modal-new-case').addEventListener('click', (e) => { if (e.target.id === 'modal-new-case') closeNewCaseModal(); });
      document.getElementById('new-domain').addEventListener('change', (e) => updateNewFormDomainUI(e.target.value));

      document.getElementById('btn-parse-raw').addEventListener('click', () => {
        const raw = document.getElementById('new-raw-paste').value.trim();
        const statusEl = document.getElementById('parse-status-msg');
        if (!raw) { statusEl.textContent = '請先貼上主管機關回函內容'; showToast('請先貼上回函內容'); return; }
        const parsed = parseOfficialReply(raw);
        if (parsed.domain) { document.getElementById('new-domain').value = parsed.domain; updateNewFormDomainUI(parsed.domain); }
        if (parsed.letterNo && !document.getElementById('new-letter-no').value.trim()) document.getElementById('new-letter-no').value = parsed.letterNo;
        if (parsed.letterDate) document.getElementById('new-letter-date').value = parsed.letterDate;
        if (parsed.agency) document.getElementById('new-agency').value = parsed.agency;
        if (parsed.platform && !document.getElementById('new-platform').value.trim()) document.getElementById('new-platform').value = parsed.platform;
        if (parsed.title && !document.getElementById('new-title').value.trim()) document.getElementById('new-title').value = parsed.title;
        if (parsed.docType) document.getElementById('new-doc-type').value = parsed.docType;
        if (parsed.excerpt) document.getElementById('new-reply-excerpt').value = parsed.excerpt;
        const warnText = parsed.warnings.length > 0 ? `（提醒：${parsed.warnings.join('；')}）` : '';
        statusEl.textContent = `已擷取 ${parsed.parsedFields.join('、') || '摘要'}${warnText}`;
        checkNewFormGuards();
        showToast(parsed.parsedFields.length > 0 ? `已解析 ${parsed.parsedFields.length} 個欄位` : '解析有限，已填入去個資摘錄');
      });

      ['new-title', 'new-platform', 'new-page-claim', 'new-spec-text', 'new-summary', 'new-reply-excerpt', 'new-doc-type'].forEach((id) => {
        document.getElementById(id).addEventListener('input', checkNewFormGuards);
        document.getElementById(id).addEventListener('change', checkNewFormGuards);
      });
      document.getElementById('btn-redact-new-pii').addEventListener('click', () => {
        ['new-title', 'new-platform', 'new-page-claim', 'new-spec-text', 'new-summary', 'new-reply-excerpt'].forEach((id) => {
          const el = document.getElementById(id);
          el.value = redactPii(el.value);
        });
        checkNewFormGuards();
        showToast('已遮蔽偵測到的個人資料與車牌');
      });

      document.getElementById('new-screenshot').addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        openImageRedactor(file, (dataUrl) => {
          state.pendingNewScreenshot = dataUrl;
          document.getElementById('new-screenshot-img').src = dataUrl;
          document.getElementById('new-screenshot-preview').classList.remove('hidden');
          showToast('已套用遮蔽並壓縮存檔');
        });
      });
      document.getElementById('btn-clear-new-screenshot').addEventListener('click', () => {
        state.pendingNewScreenshot = null;
        document.getElementById('new-screenshot').value = '';
        document.getElementById('new-screenshot-preview').classList.add('hidden');
      });

      document.getElementById('form-new-case').addEventListener('submit', (e) => {
        e.preventDefault();
        const domain = document.getElementById('new-domain').value;
        const agency = document.getElementById('new-agency').value;
        const letterDate = document.getElementById('new-letter-date').value || state.refDate;
        const letterNo = document.getElementById('new-letter-no').value.trim();
        const docType = document.getElementById('new-doc-type').value;
        const statutoryDeadline = document.getElementById('new-statutory-deadline').value || '';
        const rawPaste = document.getElementById('new-raw-paste').value.trim();
        const nextNum = String(state.cases.length + 1).padStart(3, '0');
        const caseId = `YC-2026-${nextNum}`;

        if (rawPaste) {
          state.privateVault[caseId] = { savedAt: state.refDate, rawText: rawPaste };
          savePrivateVault();
        }

        const newCase = normalizeCase({
          id: caseId,
          domain,
          title: document.getElementById('new-title').value.trim(),
          platform: document.getElementById('new-platform').value.trim(),
          sku: document.getElementById('new-sku').value.trim(),
          productUrl: document.getElementById('new-url').value.trim(),
          waybackUrl: document.getElementById('new-wayback-url').value.trim(),
          category: document.getElementById('new-category').value,
          pageClaim: document.getElementById('new-page-claim').value.trim(),
          specText: document.getElementById('new-spec-text').value.trim(),
          summary: document.getElementById('new-summary').value.trim(),
          agency,
          agencyPortal: AGENCY_PORTALS[agency] || DOMAIN_META[domain].defaultPortal,
          docType,
          statutoryDeadline,
          letterNo,
          reportDate: letterDate,
          letterDate,
          replyDate: state.refDate,
          submittedBy: '匿名初報人',
          submittedAt: state.refDate,
          verifyStatus: 'unchecked',
          lastCheckedDate: '',
          lastCheckedBy: '',
          agencyContact: '',
          agencyReplyExcerpt: document.getElementById('new-reply-excerpt').value.trim(),
          screenshots: state.pendingNewScreenshot ? [state.pendingNewScreenshot] : [],
          crossPlatformLinks: [],
          revisions: [{ at: state.refDate, actor: '匿名初報人', action: `初始建檔（${DOMAIN_META[domain].label}）` }],
          timeline: [
            { date: letterDate, actor: agency, type: 'warning', epistemic: '政府正式回覆', note: `發文／受理（${letterNo}，${docType}${statutoryDeadline ? `，法定期限 ${statutoryDeadline}` : ''}）。` },
            { date: state.refDate, actor: '匿名初報人', type: 'update', epistemic: '已確認事實', note: '建檔至公開檔案庫，開放後續眾包實測與接力。' }
          ]
        });

        state.cases.unshift(newCase);
        saveCases();
        closeNewCaseModal();
        renderCases();
        showToast(`已建立公開檔案 ${newCase.id}`);
      });

      // GitHub Sync Modal
      document.getElementById('btn-open-github-sync').addEventListener('click', openGithubModal);
      document.getElementById('btn-close-github').addEventListener('click', () => document.getElementById('modal-github').classList.add('hidden'));
      document.getElementById('modal-github').addEventListener('click', (e) => { if (e.target.id === 'modal-github') document.getElementById('modal-github').classList.add('hidden'); });
      document.getElementById('btn-save-github-repo').addEventListener('click', () => {
        const val = document.getElementById('input-github-repo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, '');
        if (val && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(val)) {
          showToast('倉儲格式應為 owner/repo');
          return;
        }
        saveGithubRepo(val);
        openGithubModal();
        showToast(val ? `已綁定 ${val}` : '已清除 GitHub 倉儲設定');
      });
      document.getElementById('btn-download-gha').addEventListener('click', () => {
        const yml = [
          'name: Sync Verified Yellow Card Issues to Public JSON',
          'on:',
          '  issues:',
          '    types: [labeled, edited, closed]',
          '  schedule:',
          '    - cron: "0 2 * * *"',
          'permissions:',
          '  contents: write',
          '  issues: read',
          'jobs:',
          '  sync:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '      - name: Export verified issues to public_ledger.json',
          '        env:',
          '          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}',
          '        run: |',
          '          gh issue list --label "verified" --state all --limit 500 --json number,title,body,labels,createdAt,updatedAt > public_ledger.json',
          '      - name: Commit updated ledger',
          '        run: |',
          '          git config user.name "github-actions[bot]"',
          '          git config user.email "github-actions[bot]@users.noreply.github.com"',
          '          git add public_ledger.json',
          '          git diff --staged --quiet || git commit -m "chore: sync verified civic records"',
          '          git push'
        ].join('\n');
        downloadTextFile('sync-ledger.yml', yml, 'text/yaml;charset=utf-8');
        showToast('已下載 GitHub Actions 同步範本');
      });

      document.getElementById('btn-open-guide').addEventListener('click', () => document.getElementById('modal-guide').classList.remove('hidden'));
      document.getElementById('btn-close-guide').addEventListener('click', () => document.getElementById('modal-guide').classList.add('hidden'));
      document.getElementById('modal-guide').addEventListener('click', (e) => { if (e.target.id === 'modal-guide') document.getElementById('modal-guide').classList.add('hidden'); });

      document.getElementById('btn-close-lightbox').addEventListener('click', () => document.getElementById('modal-lightbox').classList.add('hidden'));
      document.getElementById('modal-lightbox').addEventListener('click', (e) => { if (e.target.id === 'modal-lightbox') document.getElementById('modal-lightbox').classList.add('hidden'); });

      document.getElementById('btn-export-json').addEventListener('click', () => {
        downloadTextFile(`yellow-card-public-ledger-${state.refDate}.json`, JSON.stringify(state.cases, null, 2), 'application/json');
        showToast('已匯出公開檔案 JSON（不含私密原始稿）');
      });

      document.getElementById('btn-export-csv').addEventListener('click', () => {
        downloadTextFile(`yellow-card-public-ledger-${state.refDate}.csv`, buildPublicCsv(state.cases), 'text/csv;charset=utf-8');
        showToast('已匯出 Excel 相容 UTF-8 CSV（已防公式注入）');
      });

      document.getElementById('input-import-json').addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          try {
            const isCsv = /\.csv$/i.test(file.name || '') || String(reader.result || '').trim().startsWith('\uFEFF案件編號') || String(reader.result || '').trim().startsWith('案件編號,');
            const imported = isCsv ? importPublicCsvToCases(reader.result) : JSON.parse(reader.result);
            if (!Array.isArray(imported)) throw new Error('格式錯誤');
            const analysis = analyzeBatchImport(state.cases, imported);
            if (analysis.accepted.length > 0) {
              state.cases = [...analysis.accepted, ...state.cases];
              saveCases();
              renderCases();
            }
            const parts = [`新增 ${analysis.newCount} 筆`];
            if (analysis.duplicateCount > 0) parts.push(`略過重複 ${analysis.duplicateCount} 筆`);
            if (analysis.piiBlockedCount > 0) parts.push(`攔截個資 ${analysis.piiBlockedCount} 筆`);
            if (analysis.invalidCount > 0) parts.push(`無效 ${analysis.invalidCount} 筆`);
            showToast(`匯入完成：${parts.join('、')}`);
          } catch (err) {
            showToast('JSON 檔案格式不正確');
          }
        };
        reader.readAsText(file);
        e.target.value = '';
      });

      document.getElementById('btn-reset-demo').addEventListener('click', () => document.getElementById('modal-reset').classList.remove('hidden'));
      document.getElementById('btn-cancel-reset').addEventListener('click', () => document.getElementById('modal-reset').classList.add('hidden'));
      document.getElementById('btn-confirm-reset').addEventListener('click', () => {
        state.cases = INITIAL_CASES.map(normalizeCase);
        state.privateVault = {};
        saveCases();
        savePrivateVault();
        document.getElementById('modal-reset').classList.add('hidden');
        renderCases();
        showToast('已重置為初始檔案');
      });

      if (window.lucide) window.lucide.createIcons();
    }

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      window.addEventListener('DOMContentLoaded', init);
    }

    // v9: Web Crypto AES-256-GCM Private Vault Export & Import Handlers
    (function bindVaultCryptoControls() {
      if (typeof document === 'undefined') return;
      const btnExp = document.getElementById('btn-export-encrypted-vault');
      const inpImp = document.getElementById('input-import-encrypted-vault');
      const pwInput = document.getElementById('vault-passphrase');
      const statusEl = document.getElementById('vault-crypto-status');
      function setStatus(msg, isErr) {
        if (!statusEl) return;
        statusEl.textContent = msg;
        statusEl.classList.remove('hidden', 'text-rose-600', 'text-emerald-700', 'text-zinc-500');
        statusEl.classList.add(isErr ? 'text-rose-600' : 'text-emerald-700');
      }
      if (btnExp) {
        btnExp.addEventListener('click', async () => {
          try {
            const pw = pwInput ? pwInput.value : '';
            const count = Object.keys(state.privateVault || {}).length;
            if (count === 0) {
              setStatus('目前本機私密檔案庫為空，尚無需匯出。', true);
              return;
            }
            const envelope = await encryptPrivateVault(state.privateVault, pw);
            const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `yellow_card_private_vault_${todayStr()}.yc-vault.json`;
            a.click();
            URL.revokeObjectURL(url);
            setStatus(`已以 AES-256-GCM 加密匯出 ${count} 筆私密原始公文。`, false);
            if (typeof showToast === 'function') showToast('已下載加密私密備份檔');
          } catch (err) {
            setStatus(err.message || '加密匯出失敗', true);
          }
        });
      }
      if (inpImp) {
        inpImp.addEventListener('change', async (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          try {
            const pw = pwInput ? pwInput.value : '';
            const rawText = await file.text();
            const restored = await decryptPrivateVault(rawText, pw);
            const merged = { ...(state.privateVault || {}), ...restored };
            state.privateVault = merged;
            try { localStorage.setItem(PRIVATE_VAULT_KEY, JSON.stringify(merged)); } catch (se) { /* ignore */ }
            if (typeof renderStorageQuota === 'function') renderStorageQuota();
            setStatus(`解密成功！已還原並合併 ${Object.keys(restored).length} 筆私密紀錄至本機。`, false);
            if (typeof showToast === 'function') showToast('私密檔案庫解密還原完成');
          } catch (err) {
            setStatus(err.message || '解密還原失敗', true);
          } finally {
            inpImp.value = '';
          }
        });
      }
    })();


    // v10: Offline CSS Fallback Activator (triggers only when Tailwind CDN is unavailable)
    (function activateOfflineCssFallbackIfNeeded() {
      if (typeof window === 'undefined' || typeof document === 'undefined') return;
      window.addEventListener('DOMContentLoaded', () => {
        if (typeof window.tailwind === 'undefined' && !document.getElementById('compiled-tailwind-css')) {
          document.documentElement.classList.add('offline-fallback');
        }
      });
    })();

    // v10: Delegated handler for #form-official-enforcement inside detail modal
    (function bindOfficialEnforcementForm() {
      if (typeof document === 'undefined') return;
      document.addEventListener('submit', (e) => {
        if (!e.target || e.target.id !== 'form-official-enforcement') return;
        e.preventDefault();
        const caseId = state.activeDetailId;
        const idx = state.cases.findIndex((item) => item.id === caseId);
        if (idx === -1) return;
        const msgEl = document.getElementById('enf-form-msg');
        const res = applyOfficialEnforcementUpdate(
          state.cases[idx],
          {
            decisionNo: (document.getElementById('enf-decision-no') || {}).value,
            decisionDate: (document.getElementById('enf-decision-date') || {}).value,
            decisionUrl: (document.getElementById('enf-decision-url') || {}).value,
            summary: (document.getElementById('enf-summary') || {}).value
          },
          '匿名查核者',
          todayStr()
        );
        if (!res.ok) {
          if (msgEl) {
            msgEl.textContent = res.error;
            msgEl.className = 'text-[11px] text-rose-600 font-medium';
          }
          return;
        }
        state.cases[idx] = res.updated;
        saveCases();
        render();
        openDetailModal(caseId);
        if (typeof showToast === 'function') showToast('已登錄官方正式處分紀錄');
      });
    })();


    // v11: Aggregate Objective Statistics Export Handlers
    (function bindAggregateStatsExport() {
      if (typeof document === 'undefined') return;
      const btnCsv = document.getElementById('btn-export-stats-csv');
      const btnJson = document.getElementById('btn-export-stats-json');
      if (btnCsv) {
        btnCsv.addEventListener('click', () => {
          const stats = buildAggregateStats(state.cases);
          const csv = buildStatsCsv(stats);
          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `yellow_card_stats_${todayStr()}.csv`;
          a.click();
          URL.revokeObjectURL(url);
          if (typeof showToast === 'function') showToast('已匯出客觀統計 CSV');
        });
      }
      if (btnJson) {
        btnJson.addEventListener('click', () => {
          const stats = buildAggregateStats(state.cases);
          const blob = new Blob([buildStatsJson(stats)], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `yellow_card_stats_${todayStr()}.json`;
          a.click();
          URL.revokeObjectURL(url);
          if (typeof showToast === 'function') showToast('已匯出客觀統計 JSON');
        });
      }
    })();

    // v11: Safe PWA Service Worker Registration (HTTPS / localhost only)
    (function registerPwaServiceWorker() {
      if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
      if (!('serviceWorker' in navigator)) return;
      const proto = window.location && window.location.protocol;
      const host = window.location && window.location.hostname;
      if (proto === 'https:' || host === 'localhost' || host === '127.0.0.1') {
        window.addEventListener('load', () => {
          navigator.serviceWorker.register('./sw.js').catch(() => { /* ignore on standalone preview */ });
        });
      }
    })();


    // v12: Verifiable Citation Copy, Local Watchlist & Shareable Multi-Filter Hash Links
    (function bindV12CivicTools() {
      if (typeof document === 'undefined') return;

      function updateWatchedUi() {
        const badge = document.getElementById('watched-count-badge');
        if (badge) badge.textContent = String((state.watchlist || []).length);
        const btn = document.getElementById('btn-filter-watched');
        if (btn) {
          btn.classList.toggle('bg-amber-50', Boolean(state.onlyWatched));
          btn.classList.toggle('border-amber-400', Boolean(state.onlyWatched));
          btn.classList.toggle('text-amber-900', Boolean(state.onlyWatched));
        }
      }

      document.addEventListener('click', (e) => {
        if (e.target && e.target.id === 'btn-copy-citation') {
          const c = state.cases.find((x) => x.id === state.activeDetailId);
          if (!c) return;
          const text = buildCitationBlock(c);
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).catch(() => {});
          }
          if (typeof showToast === 'function') showToast('已複製可驗證中立引用卡片');
        }
        if (e.target && e.target.id === 'btn-toggle-watch-detail') {
          if (!state.activeDetailId) return;
          state.watchlist = toggleWatchId(state.watchlist, state.activeDetailId);
          try { localStorage.setItem(WATCHLIST_KEY, JSON.stringify(state.watchlist)); } catch (se) { /* ignore */ }
          updateWatchedUi();
          openDetailModal(state.activeDetailId);
          if (typeof showToast === 'function') {
            showToast(state.watchlist.includes(state.activeDetailId) ? '已加入本機關注清單' : '已移出本機關注清單');
          }
        }
      });

      const btnWatchFilter = document.getElementById('btn-filter-watched');
      if (btnWatchFilter) {
        btnWatchFilter.addEventListener('click', () => {
          state.onlyWatched = !state.onlyWatched;
          updateWatchedUi();
          if (typeof render === 'function') render();
        });
      }

      const btnShareView = document.getElementById('btn-share-view');
      if (btnShareView) {
        btnShareView.addEventListener('click', () => {
          const hash = serializeFiltersToHash({
            domain: state.domainFilter,
            status: state.statusFilter,
            agency: state.agencyFilter,
            search: state.search,
            onlyWatched: state.onlyWatched,
            onlyPenalized: state.onlyPenalized,
            sortBy: state.sortBy
          });
          const fullUrl = (window.location.href.split('#')[0]) + hash;
          try { history.replaceState(null, '', hash || '#'); } catch (he) { /* ignore */ }
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(fullUrl).catch(() => {});
          }
          if (typeof showToast === 'function') showToast('已複製目前篩選視角分享連結');
        });
      }

      window.addEventListener('DOMContentLoaded', () => {
        const restored = parseFiltersFromHash(window.location.hash);
        if (restored) {
          if (restored.domain) state.domainFilter = restored.domain;
          if (restored.status) state.statusFilter = restored.status;
          if (restored.agency) state.agencyFilter = restored.agency;
          if (restored.search) state.search = restored.search;
          if (restored.onlyWatched) state.onlyWatched = true;
          if (restored.onlyPenalized) {
            state.onlyPenalized = true;
            const pb = document.getElementById('btn-filter-penalized');
            if (pb) pb.setAttribute('aria-pressed', 'true');
          }
          if (restored.sortBy) {
            state.sortBy = restored.sortBy;
            const selSort = document.getElementById('select-sort');
            if (selSort) selSort.value = restored.sortBy;
          }
          if (typeof renderCases === 'function') renderCases();
          else if (typeof render === 'function') render();
        }
        updateWatchedUi();
      });
    })();


    // v1.4: SHA-256 Verifiable Evidence Bundle Export & Independent Verifier
    (function bindEvidenceBundleTools() {
      if (typeof document === 'undefined') return;
      document.addEventListener('click', async (e) => {
        if (e.target && e.target.id === 'btn-export-evidence') {
          const c = state.cases.find((x) => x.id === state.activeDetailId);
          if (!c) return;
          try {
            const bundle = await buildEvidenceBundle(c);
            const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${c.id}_evidence_${todayStr()}.yc-evidence.json`;
            a.click();
            URL.revokeObjectURL(url);
            if (typeof showToast === 'function') showToast(`已匯出 SHA-256 證據包（${bundle.sha256.slice(0, 12)}…）`);
          } catch (err) {
            if (typeof showToast === 'function') showToast('匯出證據包失敗：' + err.message);
          }
        }
      });
      const inpVerify = document.getElementById('input-verify-evidence');
      const resEl = document.getElementById('evidence-verify-result');
      if (inpVerify) {
        inpVerify.addEventListener('change', async (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file || !resEl) return;
          try {
            const text = await file.text();
            const res = await verifyEvidenceBundle(text);
            if (res.ok) {
              resEl.textContent = `✓ 驗證通過（${res.id}｜SHA-256: ${res.sha256.slice(0, 16)}…）`;
              resEl.className = 'text-[11px] font-semibold text-emerald-700';
            } else {
              resEl.textContent = `✕ 驗證失敗：${res.reason}`;
              resEl.className = 'text-[11px] font-semibold text-rose-600';
            }
          } catch (err) {
            resEl.textContent = '✕ 讀取失敗';
            resEl.className = 'text-[11px] font-semibold text-rose-600';
          } finally {
            inpVerify.value = '';
          }
        });
      }
    })();


    // v3.0: Accessible Modal Focus Trap, Side-by-Side Comparison & First-Time Onboarding
    (function bindV30AccessibleAndCompare() {
      if (typeof document === 'undefined' || typeof window === 'undefined') return;

      // 1. Focus Trap & Focus Restoration for all role="dialog" modals
      let lastTriggerEl = null;
      const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

      document.addEventListener('keydown', (e) => {
        const openModals = Array.from(document.querySelectorAll('[role="dialog"]:not(.hidden)'));
        if (openModals.length === 0) return;
        const activeModal = openModals[openModals.length - 1];

        if (e.key === 'Escape') {
          activeModal.classList.add('hidden');
          if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
            lastTriggerEl.focus();
            lastTriggerEl = null;
          }
          return;
        }

        if (e.key === 'Tab') {
          const focusables = Array.from(activeModal.querySelectorAll(focusableSelector))
            .filter((el) => el.offsetParent !== null);
          if (focusables.length === 0) return;
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      });

      // 2. Comparison UI helpers
      function updateCompareBadge() {
        const badge = document.getElementById('compare-count-badge');
        if (badge) badge.textContent = String((state.compareIds || []).length);
      }

      function renderCompareModal() {
        const modal = document.getElementById('modal-compare');
        const body = document.getElementById('compare-body');
        if (!modal || !body) return;
        const ids = (state.compareIds || []).length > 0
          ? state.compareIds
          : state.cases.slice(0, 3).map((c) => c.id);
        const matrix = buildComparisonMatrix(state.cases, ids);
        if (matrix.cases.length === 0) {
          body.innerHTML = '<p class="text-zinc-500">尚無可比較之案件。</p>';
        } else {
          body.innerHTML = `
            <table class="w-full border-collapse text-left">
              <thead>
                <tr class="border-b hairline bg-zinc-50">
                  <th class="py-2 px-3 font-semibold text-zinc-700 w-32">比較項目</th>
                  ${matrix.cases.map((c) => `<th class="py-2 px-3 font-semibold text-zinc-900">${escapeHtml(c.id)}</th>`).join('')}
                </tr>
              </thead>
              <tbody class="divide-y divide-zinc-100">
                ${matrix.rows.map((r) => `
                  <tr>
                    <td class="py-2 px-3 font-medium text-zinc-600 bg-zinc-50/50">${escapeHtml(r.label)}</td>
                    ${r.values.map((v) => `<td class="py-2 px-3 text-zinc-800 break-words">${escapeHtml(v)}</td>`).join('')}
                  </tr>
                `).join('')}
              </tbody>
            </table>
          `;
        }
        lastTriggerEl = document.activeElement;
        modal.classList.remove('hidden');
        if (window.lucide) window.lucide.createIcons();
      }

      document.addEventListener('click', (e) => {
        if (e.target && e.target.id === 'btn-toggle-compare-detail') {
          if (!state.activeDetailId) return;
          const res = toggleCompareId(state.compareIds, state.activeDetailId, 3);
          if (res.limitReached) {
            if (typeof showToast === 'function') showToast('最多同時比較 3 筆案件，請先移除 1 筆');
            return;
          }
          state.compareIds = res.ids;
          updateCompareBadge();
          openDetailModal(state.activeDetailId);
          if (typeof showToast === 'function') showToast(state.compareIds.includes(state.activeDetailId) ? '已列入並排比較清單' : '已移出並排比較清單');
        }
      });

      const btnOpenCompare = document.getElementById('btn-open-compare');
      if (btnOpenCompare) btnOpenCompare.addEventListener('click', renderCompareModal);

      const btnCloseCompare = document.getElementById('btn-close-compare');
      if (btnCloseCompare) {
        btnCloseCompare.addEventListener('click', () => {
          const modal = document.getElementById('modal-compare');
          if (modal) modal.classList.add('hidden');
          if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') lastTriggerEl.focus();
        });
      }

      const btnCopyCompareMd = document.getElementById('btn-copy-compare-md');
      if (btnCopyCompareMd) {
        btnCopyCompareMd.addEventListener('click', () => {
          const ids = (state.compareIds || []).length > 0 ? state.compareIds : state.cases.slice(0, 3).map((c) => c.id);
          const md = buildComparisonMarkdown(buildComparisonMatrix(state.cases, ids));
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(md).catch(() => {});
          }
          if (typeof showToast === 'function') showToast('已複製 Markdown 並排對照表');
        });
      }

      // 3. First-time Onboarding Banner
      const banner = document.getElementById('onboarding-banner');
      const btnDismiss = document.getElementById('btn-dismiss-onboarding');
      if (banner) {
        let seen = '';
        try { seen = localStorage.getItem(ONBOARDING_SEEN_KEY) || ''; } catch (e) { /* ignore */ }
        if (shouldShowOnboarding(seen)) banner.classList.remove('hidden');
      }
      if (btnDismiss && banner) {
        btnDismiss.addEventListener('click', () => {
          banner.classList.add('hidden');
          try { localStorage.setItem(ONBOARDING_SEEN_KEY, '1'); } catch (e) { /* ignore */ }
        });
      }

      updateCompareBadge();
    })();


    // v4.0: Live Duplicate Case Warning & Related Case Cross-Link Jump
    (function bindV40IntegrityAndLinks() {
      if (typeof document === 'undefined') return;
      document.addEventListener('click', (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('[data-open-related-id]') : null;
        if (btn) {
          const targetId = btn.getAttribute('data-open-related-id');
          if (targetId) openDetailModal(targetId);
        }
      });

      function checkLiveDuplicate() {
        const box = document.getElementById('new-case-dup-warning');
        if (!box) return;
        const letterNo = (document.getElementById('new-letter-no') || {}).value || '';
        const productUrl = (document.getElementById('new-url') || {}).value || '';
        const res = findDuplicateCases(state.cases, { letterNo, productUrl });
        if (res.hasDuplicate) {
          box.textContent = '偵測到疑似重複案件：' + res.matches.map((m) => `${m.id}（${m.reason}）`).join('、') + '；建議優先在原案接力補件，避免重複建檔。';
          box.classList.remove('hidden');
        } else {
          box.classList.add('hidden');
        }
      }

      ['new-letter-no', 'new-url'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('input', checkLiveDuplicate);
      });
    })();


    // v5.0: Standalone Dossier HTML Exporter & Local Self-Diagnostics Handler
    (function bindV50DossierAndDiagnostics() {
      if (typeof document === 'undefined') return;
      document.addEventListener('click', (e) => {
        if (e.target && e.target.id === 'btn-export-dossier') {
          const c = state.cases.find((x) => x.id === state.activeDetailId);
          if (!c) return;
          const docHtml = buildDossierHtml(c);
          const blob = new Blob([docHtml], { type: 'text/html;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${c.id}_dossier_${todayStr()}.html`;
          a.click();
          URL.revokeObjectURL(url);
          if (typeof showToast === 'function') showToast('已匯出可列印單案簡報 HTML');
        }
      });

      const btnDiag = document.getElementById('btn-run-diagnostics');
      const outDiag = document.getElementById('diagnostics-output');
      if (btnDiag && outDiag) {
        btnDiag.addEventListener('click', () => {
          const res = runSelfDiagnostics(state.cases, state.privateVault, state.watchlist);
          if (res.issues.length === 0) {
            outDiag.textContent = `✓ 健康檢查通過：共掃描 ${res.totalCases} 筆公開案（私密庫 ${res.vaultCount} 筆、關注 ${res.watchCount} 筆、空間 ${res.storagePct}%），零個資外洩與格式異常。`;
            outDiag.className = 'text-[11px] font-semibold text-emerald-700';
          } else {
            outDiag.textContent = `⚠ 發現 ${res.issues.length} 項提醒：` + res.issues.map((i) => `[${i.id}] ${i.message}`).join('；');
            outDiag.className = 'text-[11px] font-semibold text-amber-800';
          }
        });
      }
    })();


    // v6.0: FOIA Formal Request (.txt) Download Handler
    (function bindV60FoiaExporter() {
      if (typeof document === 'undefined') return;
      document.addEventListener('click', (e) => {
        if (e.target && e.target.id === 'btn-export-foia') {
          const c = state.cases.find((x) => x.id === state.activeDetailId);
          if (!c) return;
          const txt = buildFoiaRequestText(c, todayStr());
          const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${c.id}_FOIA_申請書_${todayStr()}.txt`;
          a.click();
          URL.revokeObjectURL(url);
          if (typeof showToast === 'function') showToast('已下載《政府資訊公開法》申請書範本');
        }
      });
    })();


    // v9.0: One-Click Local Private Vault Privacy Wipe Handler
    (function bindV90PrivacyWipe() {
      if (typeof document === 'undefined') return;
      const btnWipe = document.getElementById('btn-wipe-private-vault');
      const statusEl = document.getElementById('vault-crypto-status');
      if (btnWipe) {
        btnWipe.addEventListener('click', () => {
          const count = Object.keys(state.privateVault || {}).length;
          if (count === 0) {
            if (typeof showToast === 'function') showToast('本機私密檔案庫目前為空');
            return;
          }
          if (btnWipe.dataset.armed !== '1') {
            btnWipe.dataset.armed = '1';
            btnWipe.textContent = `再點一次確認清空（${count} 筆）`;
            if (statusEl) {
              statusEl.textContent = '請於 5 秒內再點一次按鈕確認清空本機私密原信（不影響公開檔案）。';
              statusEl.className = 'text-[11px] font-semibold text-amber-800';
            }
            setTimeout(() => {
              if (btnWipe.dataset.armed === '1') {
                btnWipe.dataset.armed = '0';
                btnWipe.textContent = '清空私密庫';
              }
            }, 5000);
            return;
          }
          btnWipe.dataset.armed = '0';
          btnWipe.textContent = '清空私密庫';
          state.privateVault = createEmptyPrivateVaultState();
          try { localStorage.removeItem(PRIVATE_VAULT_KEY); } catch (e) { /* ignore */ }
          if (typeof renderStorageQuota === 'function') renderStorageQuota();
          if (statusEl) {
            statusEl.textContent = `已清空本機 ${count} 筆私密紀錄（不影響公開檔案）。`;
            statusEl.className = 'text-[11px] font-semibold text-emerald-700';
          }
          if (typeof showToast === 'function') showToast('已清空本機私密檔案庫');
        });
      }
    })();


    // v9.5: High-Contrast Accessible Theme Toggle
    (function bindHighContrastToggle() {
      if (typeof document === 'undefined') return;
      const KEY = 'yellow_card_high_contrast_v10';
      try {
        if (localStorage.getItem(KEY) === '1') document.documentElement.classList.add('high-contrast');
      } catch (e) { /* ignore */ }
      const btn = document.getElementById('btn-toggle-contrast');
      if (btn) {
        btn.addEventListener('click', () => {
          const on = document.documentElement.classList.toggle('high-contrast');
          try { localStorage.setItem(KEY, on ? '1' : '0'); } catch (e) { /* ignore */ }
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
          if (typeof showToast === 'function') showToast(on ? '已切換為高對比無障礙閱讀模式' : '已恢復標準閱讀模式');
        });
      }
    })();


    // v10.6: Direct Print Case Handler
    (function bindPrintCaseBtn() {
      if (typeof document === 'undefined' || typeof window === 'undefined') return;
      document.addEventListener('click', (e) => {
        if (e.target && e.target.id === 'btn-print-case' && typeof window.print === 'function') {
          window.print();
        }
      });
    })();


    // v21.0: Watchlist-Scoped Civic Briefing Markdown Exporter
    function buildWatchlistBriefingMd(casesList, watchlistIds) {
      const ids = new Set(Array.isArray(watchlistIds) ? watchlistIds : []);
      const watched = (Array.isArray(casesList) ? casesList : []).filter((c) => c && ids.has(c.id));
      return buildMultiCaseBriefingMd(watched, '黃牌接力板｜本機關注清單公開簡報');
    }

    // v13.0: Short Neutral Social Share Copy Handler
    (function bindShortShareBtn() {
      if (typeof document === 'undefined') return;
      document.addEventListener('click', (e) => {
        if (e.target && e.target.id === 'btn-copy-short-share') {
          const c = state.cases.find((x) => x.id === state.activeDetailId);
          if (!c) return;
          const txt = buildShortShareText(c);
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).catch(() => {});
          }
          if (typeof showToast === 'function') showToast('已複製中立短版社群分享文字');
        }
      });
    })();


    // v19.0: Official Penalized Enforcement Quick-Filter Toggle
    (function bindPenalizedFilter() {
      if (typeof document === 'undefined') return;
      const btn = document.getElementById('btn-filter-penalized');
      if (!btn) return;
      btn.addEventListener('click', () => {
        state.onlyPenalized = !state.onlyPenalized;
        btn.setAttribute('aria-pressed', state.onlyPenalized ? 'true' : 'false');
        btn.classList.toggle('bg-indigo-600', state.onlyPenalized);
        btn.classList.toggle('text-white', state.onlyPenalized);
        btn.classList.toggle('bg-white', !state.onlyPenalized);
        btn.classList.toggle('text-zinc-700', !state.onlyPenalized);
        renderCases();
      });
    })();

    // v15.0: Batch Filtered Civic Briefing Markdown Export Handler
    (function bindFilteredBriefingExport() {
      if (typeof document === 'undefined') return;
      const btn = document.getElementById('btn-export-filtered-md');
      if (btn) {
        btn.addEventListener('click', () => {
          const list = typeof getFilteredCases === 'function' ? getFilteredCases() : state.cases;
          const md = buildMultiCaseBriefingMd(list);
          const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `yellow_card_briefing_${todayStr()}.md`;
          a.click();
          URL.revokeObjectURL(url);
          if (typeof showToast === 'function') showToast(`已匯出 ${list.length} 筆案件之公民簡報 Markdown`);
        });
      }
    })();

    // v22.0: Watchlist-Scoped Civic Briefing Markdown Export Handler
    (function bindWatchlistBriefingExport() {
      if (typeof document === 'undefined') return;
      const btn = document.getElementById('btn-export-watchlist-md');
      if (!btn) return;
      btn.addEventListener('click', () => {
        const ids = new Set(Array.isArray(state.watchlist) ? state.watchlist : []);
        const watched = (Array.isArray(state.cases) ? state.cases : []).filter((c) => c && ids.has(c.id));
        if (watched.length === 0) {
          if (typeof showToast === 'function') showToast('本機關注清單目前為空，請先於案件詳情頁加入關注');
          return;
        }
        const md = buildWatchlistBriefingMd(state.cases, state.watchlist);
        const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `yellow_card_watchlist_briefing_${todayStr()}.md`;
        a.click();
        URL.revokeObjectURL(url);
        if (typeof showToast === 'function') showToast(`已匯出 ${watched.length} 筆關注案件之公民簡報 Markdown`);
      });
    })();

    // v23.0: Active Filter Counter & One-Click Clear All Filters Handler
    function countActiveFilters(st) {
      const s = st && typeof st === 'object' ? st : {};
      let n = 0;
      if (s.domainFilter && s.domainFilter !== 'all') n++;
      if (s.statusFilter && s.statusFilter !== 'all') n++;
      if (s.agencyFilter && s.agencyFilter !== 'all') n++;
      if (s.search && String(s.search).trim()) n++;
      if (s.onlyWatched) n++;
      if (s.onlyPenalized) n++;
      if (s.sortBy && s.sortBy !== 'newest') n++;
      return n;
    }

    (function bindClearFiltersBtn() {
      if (typeof document === 'undefined') return;
      const btn = document.getElementById('btn-clear-filters');
      if (!btn) return;
      btn.addEventListener('click', () => {
        const had = countActiveFilters(state);
        state.domainFilter = 'all';
        state.statusFilter = 'all';
        state.agencyFilter = 'all';
        state.search = '';
        state.onlyWatched = false;
        state.onlyPenalized = false;
        state.sortBy = 'newest';
        const searchEl = document.getElementById('input-search');
        if (searchEl) searchEl.value = '';
        const agencyEl = document.getElementById('select-agency');
        if (agencyEl) agencyEl.value = 'all';
        const sortEl = document.getElementById('select-sort');
        if (sortEl) sortEl.value = 'newest';
        const penBtn = document.getElementById('btn-filter-penalized');
        if (penBtn) {
          penBtn.setAttribute('aria-pressed', 'false');
          penBtn.classList.remove('bg-indigo-600', 'text-white');
          penBtn.classList.add('bg-white', 'text-zinc-700');
        }
        const watchBtn = document.getElementById('btn-filter-watched');
        if (watchBtn) {
          watchBtn.classList.remove('bg-amber-50', 'border-amber-500', 'text-amber-800');
        }
        document.querySelectorAll('[data-domain]').forEach((tab) => {
          const active = tab.getAttribute('data-domain') === 'all';
          tab.classList.toggle('bg-zinc-900', active);
          tab.classList.toggle('text-white', active);
        });
        if (typeof renderCases === 'function') renderCases();
        if (typeof showToast === 'function') showToast(had > 0 ? `已清除 ${had} 項篩選條件` : '目前已顯示全部公開案件');
      });
    })();

    // v24.0: Browser-Side Zero-PrivateVault Public NDJSON Exporter
    function buildPublicNdjson(casesList) {
      const list = Array.isArray(casesList) ? casesList.filter((c) => c && typeof c === 'object') : [];
      return list.map((raw) => {
        const clean = { ...raw };
        delete clean.privateVault;
        return JSON.stringify(clean);
      }).join('\n') + (list.length ? '\n' : '');
    }

    // v24.0: Side-by-Side Comparison Matrix UTF-8 BOM CSV Exporter (Formula-Injection Safe)
    function buildComparisonCsv(matrix) {
      if (!matrix || !Array.isArray(matrix.cases) || !matrix.cases.length) return '';
      const headers = ['客觀比較欄位', ...matrix.cases.map((c) => `${c.id || ''}｜${c.title || ''}`)];
      const rows = [headers];
      for (const r of (Array.isArray(matrix.rows) ? matrix.rows : [])) {
        rows.push([r.label || '', ...(Array.isArray(r.values) ? r.values : [])]);
      }
      rows.push(['免責聲明', '本對照表僅彙整公開檔案庫客觀紀錄，非政府官方網站，不代表主管機關違法或裁罰認定。']);
      return '\uFEFF' + rows.map((row) => row.map((cell) => csvSafeCell(cell)).join(',')).join('\r\n') + '\r\n';
    }

    (function bindV24Exports() {
      if (typeof document === 'undefined') return;
      const btnNd = document.getElementById('btn-export-ndjson');
      if (btnNd) {
        btnNd.addEventListener('click', () => {
          const list = typeof getFilteredCases === 'function' ? getFilteredCases() : state.cases;
          const nd = buildPublicNdjson(list);
          const blob = new Blob([nd], { type: 'application/x-ndjson;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `yellow_card_ledger_${todayStr()}.ndjson`;
          a.click();
          URL.revokeObjectURL(url);
          if (typeof showToast === 'function') showToast(`已匯出 ${list.length} 筆案件之公開 NDJSON`);
        });
      }
      const btnCmpCsv = document.getElementById('btn-export-compare-csv');
      if (btnCmpCsv) {
        btnCmpCsv.addEventListener('click', () => {
          const matrix = buildComparisonMatrix(state.cases, state.compareIds || []);
          const csv = buildComparisonCsv(matrix);
          if (!csv) {
            if (typeof showToast === 'function') showToast('請先勾選至少 1 筆案件進行並排比較');
            return;
          }
          const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `yellow_card_compare_${todayStr()}.csv`;
          a.click();
          URL.revokeObjectURL(url);
          if (typeof showToast === 'function') showToast(`已匯出 ${matrix.cases.length} 筆案件並排比較 CSV`);
        });
      }
    })();

    // v25.0: Full-Ledger SHA-256 Cryptographic Evidence Bundle & Verifier
    async function buildLedgerEvidenceBundle(casesList) {
      const list = Array.isArray(casesList) ? casesList.filter((c) => c && typeof c === 'object') : [];
      const records = list.map((raw) => {
        const clean = { ...normalizeCase(raw) };
        delete clean.privateVault;
        return clean;
      });
      const payload = {
        schema: 'yc-ledger-bundle-v1',
        generatedAt: new Date().toISOString(),
        disclaimer: '本證據包僅彙整去個資之公開檔案庫紀錄與 SHA-256 雜湊指紋，非政府官方網站，不代表主管機關違法或裁罰認定。',
        totalCases: records.length,
        records
      };
      const sha256 = await computeSha256Hex(canonicalJsonString(payload));
      return { ...payload, sha256 };
    }

    async function verifyLedgerEvidenceBundle(bundleOrJson) {
      try {
        const obj = typeof bundleOrJson === 'string' ? JSON.parse(bundleOrJson) : bundleOrJson;
        if (!obj || typeof obj !== 'object' || obj.schema !== 'yc-ledger-bundle-v1' || !Array.isArray(obj.records) || !/^[0-9a-f]{64}$/.test(String(obj.sha256 || ''))) {
          return { ok: false, reason: '格式不符 yc-ledger-bundle-v1 證據包規範' };
        }
        const { sha256, ...payload } = obj;
        const recomputed = await computeSha256Hex(canonicalJsonString(payload));
        if (recomputed !== sha256) {
          return { ok: false, reason: 'SHA-256 雜湊指紋不符，檔案內容可能已遭變更', expected: sha256, actual: recomputed };
        }
        return { ok: true, totalCases: obj.records.length, sha256: recomputed };
      } catch (err) {
        return { ok: false, reason: '無法解析 JSON 證據包' };
      }
    }

    (function bindLedgerBundleExport() {
      if (typeof document === 'undefined') return;
      const btn = document.getElementById('btn-export-ledger-bundle');
      if (!btn) return;
      btn.addEventListener('click', async () => {
        try {
          const bundle = await buildLedgerEvidenceBundle(state.cases);
          const blob = new Blob([JSON.stringify(bundle, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `yellow_card_ledger_evidence_${todayStr()}.json`;
          a.click();
          URL.revokeObjectURL(url);
          if (typeof showToast === 'function') showToast(`已匯出全庫 ${bundle.totalCases} 筆 SHA-256 證據包（${bundle.sha256.slice(0, 12)}…）`);
        } catch (err) {
          if (typeof showToast === 'function') showToast('無法產生全庫 SHA-256 證據包');
        }
      });
    })();
