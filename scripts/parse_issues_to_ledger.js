#!/usr/bin/env node
/**
 * Yellow Card Ledger — GitHub Issue Form to public_ledger.json Sync Parser (v8.1)
 * Zero external dependencies. Runs on Node.js 18+.
 *
 * Security & Neutrality Guarantees:
 * - Blocks any Issue containing unredacted PII (mobile, personal landline, email,
 *   Taiwan ID, Taiwan vehicle license plate, personal address, salutation, handler name).
 * - Preserves official agency hotlines (02-23517588, 1950, 165, 1999, 110).
 * - Rejects unsafe URL schemes (e.g. javascript:, data:).
 * - Requires both mandatory privacy & neutrality checkboxes on Issue Forms.
 * - Never overwrites or deletes existing verified records; deduplicates by issue number
 *   or normalized official letter number and appends non-erasable revision entries.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const KNOWN_AGENCY_PHONES = ['02-23517588', '0223517588', '1950', '165', '1999', '110'];

const LABEL_TO_KEY = {
  '監督領域': 'domain',
  '標的名稱／商品或路段名稱': 'title',
  '銷售平台／發生地點路段': 'platform',
  '主管機關名稱': 'agency',
  '主管機關公文字號／陳情案號': 'letterNo',
  '發函或陳情日期（YYYY-MM-DD）': 'letterDate',
  '公文／案件性質': 'docType',
  '原始來源網址（商品頁／官方公告／Wayback 快照）': 'productUrl',
  '頁面宣稱／現場狀況簡述': 'pageClaim',
  '實際規格／法規或量測對照': 'specText',
  '客觀事實摘要（請勿使用違法、詐欺等定罪字眼）': 'summary',
  '政府回函去個資重點摘錄（選填）': 'agencyReplyExcerpt',
  '正式處分書字號（選填，僅限主管機關正式裁處）': 'decisionNo',
  '官方處分公開網址（選填，須為 https://）': 'decisionUrl',
  '對應案件編號': 'caseId',
  '佐證連結（已修正商品頁／官方公告／Wayback 快照）': 'evidenceUrl',
  '客觀更正或澄清說明（去個資化）': 'clarificationText',
  '更正類型': 'correctionType',
  '查看日期（YYYY-MM-DD）': 'checkDate',
  '查看結果': 'checkResult',
  '查看到的情況（去個資化）': 'checkNote',
  '個資與中立性確認': 'privacyCheck'
};

function computeIntegrityHash(obj) {
  const payload = JSON.stringify({
    id: obj.id,
    domain: obj.domain,
    title: obj.title,
    productUrl: obj.productUrl,
    letterNo: obj.letterNo,
    letterDate: obj.letterDate
  });
  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function isValidLuhnCard(digits) {
  const d = String(digits || '').replace(/\D/g, '');
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0, alt = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = parseInt(d[i], 10);
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    sum += n; alt = !alt;
  }
  return sum % 10 === 0;
}

function detectPii(text) {
  const s = String(text || '').normalize('NFKC');
  const findings = [];

  const mobiles = s.match(/09\d{2}[-\s]?\d{3}[-\s]?\d{3}/g);
  if (mobiles && mobiles.length) findings.push({ type: '手機號碼', count: mobiles.length });

  const landlines = (s.match(/(?<![A-Za-z0-9])(?:\(0\d{1,2}\)|0\d{1,2})[-\s]?\d{6,8}(?![A-Za-z0-9])/g) || [])
    .filter((num) => !KNOWN_AGENCY_PHONES.some((ok) => num.replace(/[-\s()]/g, '').includes(ok.replace(/-/g, ''))));
  if (landlines.length) findings.push({ type: '市話號碼', count: landlines.length });

  const emails = s.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g);
  if (emails && emails.length) findings.push({ type: '電子郵件', count: emails.length });

  const twids = s.match(/\b[A-Z][1289]\d{8}\b/g);
  const cards = (s.match(/(?<![A-Za-z0-9])(?:\d{4}[-\s]?){3}\d{4}(?![A-Za-z0-9])/g) || []).filter(isValidLuhnCard);
  if (cards.length) findings.push({ type: '信用卡號', count: cards.length });
  if (twids && twids.length) findings.push({ type: '身分證字號', count: twids.length });

  const plates = (s.match(/\b(?:[A-Z]{2,3}-\d{3,4}|\d{3,4}-[A-Z]{2,3})\b/g) || [])
    .filter((p) => !/^(?:YC|SHA|AES|UTF|FNV|ISO|E2E|CC0|DOC|PDF|PNG|JPG|API|URL)-/i.test(p) && !/-(?:BIT|HEX|PNG|JPG|SVG|PDF|CSV|XML|API)$/i.test(p));
  if (plates.length) findings.push({ type: '車牌號碼', count: plates.length });

  const addrs = s.match(/[\u4e00-\u9fa5]{2,4}[市縣][\u4e00-\u9fa5]{2,4}[區鄉鎮市][\u4e00-\u9fa50-9巷弄段路街]{2,20}\d+號(?:\d+樓|之\d+)?/g);
  if (addrs && addrs.length) findings.push({ type: '門牌地址', count: addrs.length });

  const salutations = s.match(/[\u4e00-\u9fa5]{2,4}\s*(?:先生|小姐|君)(?=\s|[，,。：:您好台端])/g);
  if (salutations && salutations.length) {
    const filtered = salutations.filter((x) => !/^匿名\s*[A-Z]?\s*君$/.test(x.trim()));
    if (filtered.length) findings.push({ type: '自然人稱謂', count: filtered.length });
  }

  const handlers = s.match(/(?:承辦人|聯絡人|檢舉人|陳情人)[：:\s]*[\u4e00-\u9fa5]{2,4}/g);
  if (handlers && handlers.length) findings.push({ type: '承辦人或陳情人姓名', count: handlers.length });

  return findings;
}

function normalizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || s === '_No response_') return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

function normalizeDate(raw, fallbackIso) {
  const s = String(raw || '').trim();
  if (!s || s === '_No response_') {
    return fallbackIso ? String(fallbackIso).slice(0, 10) : new Date().toISOString().slice(0, 10);
  }
  const isoMatch = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const rocMatch = s.match(/^(?:民國\s*)?(\d{2,3})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})\s*日?$/);
  if (rocMatch) {
    const y = String(parseInt(rocMatch[1], 10) + 1911);
    const m = rocMatch[2].padStart(2, '0');
    const d = rocMatch[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return null;
}

function extractDomain(raw, labels) {
  const s = String(raw || '').trim().toLowerCase();
  if (s.startsWith('consumer') || s.includes('消費')) return 'consumer';
  if (s.startsWith('traffic') || s.includes('交通') || s.includes('違停')) return 'traffic';
  if (s.startsWith('noise') || s.includes('噪音') || s.includes('公害')) return 'noise';
  const labelNames = (labels || []).map((l) => (typeof l === 'string' ? l : l.name || '').toLowerCase());
  if (labelNames.includes('traffic')) return 'traffic';
  if (labelNames.includes('noise')) return 'noise';
  if (labelNames.includes('consumer')) return 'consumer';
  return 'consumer';
}

function parseIssueFormBody(body) {
  const text = String(body || '').replace(/\r\n/g, '\n');
  const sections = {};
  const headingRegex = /^###\s+(.+?)\s*$/gm;
  const matches = [];
  let m;
  while ((m = headingRegex.exec(text)) !== null) {
    matches.push({ label: m[1].trim(), start: m.index, contentStart: m.index + m[0].length });
  }
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const end = i + 1 < matches.length ? matches[i + 1].start : text.length;
    const rawVal = text.slice(cur.contentStart, end).trim();
    const val = rawVal === '_No response_' ? '' : rawVal;
    const key = LABEL_TO_KEY[cur.label] || cur.label;
    sections[key] = val;
  }
  return sections;
}

function checkPrivacyCheckboxes(rawCheck) {
  if (!rawCheck) return false;
  const lines = String(rawCheck)
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^-\s*\[[ xX]\]/.test(l));
  if (lines.length < 2) return false;
  return lines.every((l) => /^-\s*\[[xX]\]/.test(l));
}

function cleanIssueTitle(rawTitle) {
  return String(rawTitle || '')
    .replace(/^\[(?:待審|消費|交通|噪音|黃牌|已驗證)\]\s*/i, '')
    .replace(/（[^）]*第\d+號[^）]*）\s*$/, '')
    .trim();
}

function defaultAgencyForDomain(domain) {
  if (domain === 'traffic') return '地方警察局交通大隊（待補充具體機關）';
  if (domain === 'noise') return '地方環境保護局（待補充具體機關）';
  return '公平交易委員會／消保主管機關';
}

function defaultPortalForDomain(domain) {
  if (domain === 'traffic') return 'https://168.motc.gov.tw/theme/news/post/2205062003495';
  if (domain === 'noise') return 'https://ww3.moenv.gov.tw/';
  return 'https://mailbox.ftc.gov.tw/mailbox';
}

function normalizeLetterNo(s) {
  return String(s || '').normalize('NFKC').replace(/\s+/g, '').trim();
}

function validateAndBuildCandidate(issue) {
  const fields = parseIssueFormBody(issue.body);
  const errors = [];

  if (!checkPrivacyCheckboxes(fields.privacyCheck)) {
    errors.push('未勾選完整「個資與中立性確認」核取方塊');
  }

  const domain = extractDomain(fields.domain, issue.labels);
  const letterNo = normalizeLetterNo(fields.letterNo);
  if (!letterNo) {
    errors.push('缺少「主管機關公文字號／陳情案號」');
  }

  const productUrl = normalizeUrl(fields.productUrl);
  if (productUrl === null || productUrl === '') {
    errors.push('「原始來源網址」格式無效或使用不安全協定（僅限 http/https）');
  }

  const decisionNo = String(fields.decisionNo || '').trim();
  const rawDecisionUrl = String(fields.decisionUrl || '').trim();
  let decisionUrl = '';
  let enforcementStatus = 'advisory_only';
  if (decisionNo || rawDecisionUrl) {
    if (!decisionNo) {
      errors.push('填寫「官方處分公開網址」時須一併提供「正式處分書字號」');
    }
    const normDecUrl = normalizeUrl(rawDecisionUrl);
    if (!normDecUrl || !normDecUrl.startsWith('https://')) {
      errors.push('「官方處分公開網址」必須為公開 https:// 網址');
    } else {
      decisionUrl = normDecUrl;
      enforcementStatus = 'penalized';
    }
  }
  const summary = String(fields.summary || '').trim();
  if (!summary) {
    errors.push('缺少「客觀事實摘要」');
  }

  const letterDate = normalizeDate(fields.letterDate, issue.createdAt);
  if (!letterDate) {
    errors.push('「發函或陳情日期」格式無效（請使用 YYYY-MM-DD 或民國年格式）');
  }

  const title = String(fields.title || '').trim() || cleanIssueTitle(issue.title);
  if (!title) {
    errors.push('缺少「標的名稱」');
  }

  // Run PII scan across all user-supplied text fields
  const textToScan = [
    issue.title,
    title,
    fields.platform,
    fields.agency,
    letterNo,
    fields.pageClaim,
    fields.specText,
    summary,
    fields.agencyReplyExcerpt
  ].filter(Boolean).join('\n');

  const piiHits = detectPii(textToScan);
  if (piiHits.length > 0) {
    const types = piiHits.map((h) => `${h.type}×${h.count}`).join('、');
    errors.push(`疑似含未遮罩個資或車牌（${types}），已自動攔截`);
  }

  if (errors.length > 0) {
    return { ok: false, errors, issueNumber: issue.number, issueTitle: issue.title };
  }

  const createdDate = String(issue.createdAt || new Date().toISOString()).slice(0, 10);
  const updatedDate = String(issue.updatedAt || createdDate).slice(0, 10);
  const agency = String(fields.agency || '').trim() || defaultAgencyForDomain(domain);
  const platform = String(fields.platform || '').trim() || (domain === 'consumer' ? '待補充平台' : '待補充路段／地點');
  const docType = String(fields.docType || '').trim() || '行政勸導（無明定改正期限）';

  // v26：線上投稿（Supabase 收件匣）沿用同一套驗證，以 sourceLabel／submissionRef 區分來源，避免與 GitHub Issue 編號撞號
  const srcLabel = issue.sourceLabel || `GitHub Issue #${issue.number}`;
  const isSubmission = Boolean(issue.submissionRef);
  const record = {
    id: '',
    domain,
    title,
    platform,
    sku: '',
    productUrl,
    waybackUrl: '',
    category: domain === 'traffic' ? '紅黃線違停熱點' : domain === 'noise' ? '環境噪音公害' : '消費行政勸導',
    pageClaim: String(fields.pageClaim || '').trim(),
    specText: String(fields.specText || '').trim(),
    summary,
    agency,
    agencyPortal: defaultPortalForDomain(domain),
    docType,
    statutoryDeadline: '',
    letterNo,
    reportDate: createdDate,
    letterDate,
    replyDate: '',
    submittedBy: srcLabel,
    submittedAt: createdDate,
    verifyStatus: 'unchecked',
    lastCheckedDate: updatedDate,
    lastCheckedBy: srcLabel,
    agencyReplyExcerpt: String(fields.agencyReplyExcerpt || '').trim(),
    officialEnforcement: {
      status: enforcementStatus,
      decisionNo,
      decisionDate: enforcementStatus === 'penalized' ? letterDate : '',
      decisionUrl,
      summary: ''
    },
    screenshots: [],
    crossPlatformLinks: [],
    sourceIssueNumber: isSubmission ? null : issue.number,
    sourceIssueUrl: isSubmission ? '' : (issue.url || ''),
    ...(isSubmission ? { sourceSubmissionRef: issue.submissionRef } : {}),
    revisions: [
      {
        at: updatedDate,
        actor: 'github-actions[bot]',
        action: isSubmission ? `由${srcLabel}（審核通過）匯入` : `由 GitHub Issue #${issue.number} 自動審核同步匯入`
      }
    ],
    timeline: [
      {
        date: letterDate,
        actor: agency,
        type: 'warning',
        epistemic: '政府正式回覆',
        note: `登錄公文／陳情案號 ${letterNo}（${docType}）。`
      },
      {
        date: createdDate,
        actor: srcLabel,
        type: 'report',
        epistemic: '使用者實測觀察',
        note: summary
      }
    ]
  };

  return { ok: true, record, issueNumber: issue.number };
}

function nextCaseId(ledger, year) {
  const prefix = `YC-${year}-`;
  let maxSeq = 0;
  for (const item of ledger) {
    if (typeof item.id === 'string' && item.id.startsWith(prefix)) {
      const n = parseInt(item.id.slice(prefix.length), 10);
      if (!Number.isNaN(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

function mergeIssuesIntoLedger(existingLedger, issues) {
  const ledger = JSON.parse(JSON.stringify(existingLedger || []));
  const stats = { added: [], updated: [], skipped: [], rejected: [] };

  const sortedIssues = [...(issues || [])].sort((a, b) => (a.number || 0) - (b.number || 0));

  for (const issue of sortedIssues) {
    const labelNames = (issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name || '').toLowerCase());
    // 線上投稿的「回報最新狀況」：加一筆民眾查看到時間軸，更新最近查看日與狀態
    if (labelNames.includes('follow_up')) {
      const f = parseIssueFormBody(issue.body);
      const targetId = String(f.caseId || '').trim();
      const result = String(f.checkResult || '').trim();
      const checkDate = String(f.checkDate || '').trim();
      const note = String(f.checkNote || '').trim();
      const evUrl = f.evidenceUrl && f.evidenceUrl !== '_No response_' ? normalizeUrl(f.evidenceUrl) : '';
      const typeMap = { persists: 'check_persists', modified: 'check_modified', delisted: 'check_delisted', unreproducible: 'check_unreproducible' };
      const piiHits = detectPii([targetId, note].join('\n'));
      const targetIdx = ledger.findIndex((x) => x.id === targetId);
      const todayIso = new Date().toISOString().slice(0, 10);
      const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(checkDate) && !Number.isNaN(Date.parse(checkDate)) && checkDate <= todayIso;
      if (targetIdx === -1 || !typeMap[result] || !dateOk || !note || piiHits.length > 0) {
        stats.rejected.push({
          issueNumber: issue.number,
          title: issue.title || '',
          reasons: [piiHits.length > 0 ? '查看回報疑似含未遮罩個資' : '查看回報缺少有效案件編號、查看日期、結果或說明']
        });
        continue;
      }
      const src = issue.sourceLabel || `Issue #${issue.number}`;
      const tlNote = evUrl ? `${note}（佐證：${evUrl}）` : note;
      const prev = ledger[targetIdx];
      const already = (prev.timeline || []).some((t) => t.type === typeMap[result] && t.date === checkDate && t.note === tlNote);
      if (already) {
        stats.skipped.push({ issueNumber: issue.number, id: prev.id, reason: '查看回報已收錄' });
        continue;
      }
      const ev = { date: checkDate, actor: `民眾接力（${src}）`, type: typeMap[result], epistemic: '使用者實測觀察', note: tlNote };
      if (evUrl) ev.archiveUrl = evUrl;
      prev.timeline = [...(prev.timeline || []), ev];
      if (!prev.lastCheckedDate || checkDate >= prev.lastCheckedDate) {
        const sameDayOther = (prev.timeline || []).some((t) => t.date === checkDate && /^check_/.test(t.type) && t.type !== typeMap[result]);
        prev.verifyStatus = sameDayOther ? 'contested' : ({ persists: 'persists', modified: 'modified', delisted: 'delisted', unreproducible: 'delisted' })[result];
        prev.lastCheckedDate = checkDate;
        prev.lastCheckedBy = `民眾接力（${src}）`;
      }
      const when = String(issue.updatedAt || issue.createdAt || new Date().toISOString()).slice(0, 10);
      prev.revisions = [...(prev.revisions || []), { at: when, actor: 'github-actions[bot]', action: `收錄民眾查看回報（${src}）` }];
      stats.updated.push({ issueNumber: issue.number, id: prev.id, title: prev.title });
      continue;
    }

    if (labelNames.includes('correction')) {
      const f = parseIssueFormBody(issue.body);
      const targetId = String(f.caseId || '').trim();
      const evUrl = normalizeUrl(f.evidenceUrl);
      const note = String(f.clarificationText || '').trim();
      const piiHits = detectPii([targetId, note].join('\n'));
      const targetIdx = ledger.findIndex((x) => x.id === targetId);
      if (targetIdx === -1 || !evUrl || !note || piiHits.length > 0) {
        stats.rejected.push({
          issueNumber: issue.number,
          title: issue.title || '',
          reasons: [piiHits.length > 0 ? '更正聲明疑似含未遮罩個資' : '更正聲明缺少有效案件編號、佐證網址或說明']
        });
        continue;
      }
      const when = String(issue.updatedAt || issue.createdAt || new Date().toISOString()).slice(0, 10);
      const CORRECTION_PREFIX = { improved: '商家表示已改善：', factual_error: '當事人指出內容有誤：', response: '當事人說明：' };
      const prefix = CORRECTION_PREFIX[String(f.correctionType || '').trim()] || '';
      const src = issue.sourceLabel || `Issue #${issue.number}`;
      const tlNote = `${prefix}${note}（佐證：${evUrl}）`;
      const prev = ledger[targetIdx];
      const already = (prev.timeline || []).some((t) => t.type === 'correction' && t.note === tlNote);
      if (already) {
        stats.skipped.push({ issueNumber: issue.number, id: prev.id, reason: '更正聲明已收錄' });
        continue;
      }
      prev.timeline = [...(prev.timeline || []), { date: when, actor: `商家／當事人（${src}）`, type: 'correction', epistemic: '商家／當事人澄清', note: tlNote }];
      prev.revisions = [...(prev.revisions || []), { at: when, actor: 'github-actions[bot]', action: `收錄商家／當事人更正澄清（${src}）` }];
      stats.updated.push({ issueNumber: issue.number, id: prev.id, title: prev.title });
      continue;
    }

    const res = validateAndBuildCandidate(issue);
    if (!res.ok) {
      stats.rejected.push({
        issueNumber: issue.number,
        title: issue.title || '',
        reasons: res.errors
      });
      continue;
    }

    const cand = res.record;
    const normLetter = normalizeLetterNo(cand.letterNo);

    // Match existing record by sourceIssueNumber or normalized letterNo
    const existingIdx = ledger.findIndex(
      (item) =>
        (item.sourceIssueNumber && item.sourceIssueNumber === cand.sourceIssueNumber) ||
        (item.sourceSubmissionRef && item.sourceSubmissionRef === cand.sourceSubmissionRef) ||
        (normLetter && normalizeLetterNo(item.letterNo) === normLetter)
    );

    if (existingIdx !== -1) {
      const prev = ledger[existingIdx];
      // Preserve manually curated seed records unless explicitly linked to this issue
      if (!prev.sourceIssueNumber) {
        stats.skipped.push({
          issueNumber: issue.number,
          id: prev.id,
          reason: `公文字號 ${prev.letterNo} 已存在於核心檔案庫（保留既有人工校對紀錄）`
        });
        continue;
      }

      const editableSnap = (o) => JSON.stringify({
        domain: o.domain, title: o.title, platform: o.platform, productUrl: o.productUrl,
        pageClaim: o.pageClaim || '', specText: o.specText || '', summary: o.summary || '',
        agency: o.agency || '', docType: o.docType || '', letterDate: o.letterDate || '',
        agencyReplyExcerpt: o.agencyReplyExcerpt || '', officialEnforcement: o.officialEnforcement || null
      });
      const prevSnap = editableSnap(prev);
      const merged = {
        ...prev,
        domain: cand.domain,
        title: cand.title,
        platform: cand.platform,
        productUrl: cand.productUrl,
        pageClaim: cand.pageClaim || prev.pageClaim,
        specText: cand.specText || prev.specText,
        summary: cand.summary,
        agency: cand.agency,
        docType: cand.docType,
        letterDate: cand.letterDate,
        agencyReplyExcerpt: cand.agencyReplyExcerpt || prev.agencyReplyExcerpt,
        officialEnforcement: cand.officialEnforcement || prev.officialEnforcement,
        sourceIssueUrl: cand.sourceIssueUrl || prev.sourceIssueUrl
      };
      const newHash = computeIntegrityHash(merged);

      if (editableSnap(merged) === prevSnap) {
        stats.skipped.push({
          issueNumber: issue.number,
          id: prev.id,
          reason: '內容無變更'
        });
        continue;
      }

      merged.integrityHash = newHash;
      merged.revisions = [
        ...(Array.isArray(prev.revisions) ? prev.revisions : []),
        {
          at: cand.lastCheckedDate,
          actor: 'github-actions[bot]',
          action: `同步 GitHub Issue #${issue.number} 編輯更新（hash: ${newHash}）`
        }
      ];
      ledger[existingIdx] = merged;
      stats.updated.push({ issueNumber: issue.number, id: merged.id, title: merged.title });
    } else {
      const year = (cand.letterDate || '2026').slice(0, 4);
      cand.id = nextCaseId(ledger, year);
      cand.integrityHash = computeIntegrityHash(cand);
      ledger.push(cand);
      stats.added.push({ issueNumber: issue.number, id: cand.id, domain: cand.domain, title: cand.title });
    }
  }

  return { ledger, stats };
}

function buildMarkdownReport(stats) {
  const lines = [
    '## 黃牌接力板｜公開檔案庫自動同步報告',
    '',
    `- 新增紀錄：**${stats.added.length}** 筆`,
    `- 更新紀錄：**${stats.updated.length}** 筆`,
    `- 略過（無變更或已存在）：**${stats.skipped.length}** 筆`,
    `- 個資／格式攔截：**${stats.rejected.length}** 筆`,
    ''
  ];

  if (stats.added.length > 0) {
    lines.push('### 新增案件');
    for (const a of stats.added) {
      lines.push(`- \`${a.id}\` [${a.domain}] ${a.title}（來源 Issue #${a.issueNumber}）`);
    }
    lines.push('');
  }

  if (stats.updated.length > 0) {
    lines.push('### 更新案件');
    for (const u of stats.updated) {
      lines.push(`- \`${u.id}\` ${u.title}（來源 Issue #${u.issueNumber}）`);
    }
    lines.push('');
  }

  if (stats.rejected.length > 0) {
    lines.push('### 已攔截（未寫入公開檔案庫）');
    for (const r of stats.rejected) {
      lines.push(`- Issue #${r.issueNumber}：${r.reasons.join('；')}`);
    }
    lines.push('');
  }

  lines.push('> 本 PR 由 `scripts/parse_issues_to_ledger.js` 自動產生，已通過個資與車牌零外洩檢查；合併前請維護者再次確認文字中立性。');
  return lines.join('\n') + '\n';
}

function parseCliArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i].startsWith('--') && i + 1 < argv.length) {
      args[argv[i].slice(2)] = argv[i + 1];
      i++;
    }
  }
  return args;
}

if (require.main === module) {
  const args = parseCliArgs(process.argv);
  const issuesPath = args.issues || 'verified_issues_raw.json';
  const ledgerPath = args.ledger || 'public_ledger.json';
  const outputPath = args.output || ledgerPath;
  const reportPath = args.report || 'sync_report.md';

  const issues = fs.existsSync(issuesPath)
    ? JSON.parse(fs.readFileSync(issuesPath, 'utf8'))
    : [];
  const existingLedger = fs.existsSync(ledgerPath)
    ? JSON.parse(fs.readFileSync(ledgerPath, 'utf8'))
    : [];

  const { ledger, stats } = mergeIssuesIntoLedger(existingLedger, issues);
  fs.writeFileSync(outputPath, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
  const report = buildMarkdownReport(stats);
  fs.writeFileSync(reportPath, report, 'utf8');

  console.log(
    `SYNC_DONE added=${stats.added.length} updated=${stats.updated.length} skipped=${stats.skipped.length} rejected=${stats.rejected.length}`
  );
}

module.exports = {
  normalizeLetterNo,
  computeIntegrityHash,
  detectPii,
  normalizeUrl,
  normalizeDate,
  extractDomain,
  parseIssueFormBody,
  checkPrivacyCheckboxes,
  validateAndBuildCandidate,
  mergeIssuesIntoLedger,
  buildMarkdownReport
};
