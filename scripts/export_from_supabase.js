#!/usr/bin/env node
/**
 * open-board-tw — 審核通過的線上投稿匯出器（scripts/export_from_supabase.js）
 *
 * 混合式架構的「發布」那一步：從 Supabase 私密收件匣讀出 status = approved 的投稿，
 * 只取審核者整理過的去個資版本（public_record），轉成與 GitHub Issue Form 相同的格式，
 * 交給既有的 parse_issues_to_ledger.js 再做一次個資攔截、文號去重與編號。
 *
 * 用法：
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/export_from_supabase.js --out approved_submissions.json
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/export_from_supabase.js --mark-exported ledger=public_ledger.json
 *   node scripts/export_from_supabase.js --from-file rows.json --out approved_submissions.json   # 離線測試用
 *
 * 金鑰只能放在 GitHub Actions Secrets，絕不寫進倉儲或前端。
 * 只用 Node 內建 fetch，零相依。
 */

'use strict';

const fs = require('fs');

// 欄位 → Issue Form 標題，必須與 parse_issues_to_ledger.js 的 LABEL_TO_KEY 對應
const KEY_TO_LABEL = {
  domain: '監督領域',
  title: '標的名稱／商品或路段名稱',
  platform: '銷售平台／發生地點路段',
  agency: '主管機關名稱',
  letterNo: '主管機關公文字號／陳情案號',
  letterDate: '發函或陳情日期（YYYY-MM-DD）',
  docType: '公文／案件性質',
  productUrl: '原始來源網址（商品頁／官方公告／Wayback 快照）',
  pageClaim: '頁面宣稱／現場狀況簡述',
  specText: '實際規格／法規或量測對照',
  summary: '客觀事實摘要（請勿使用違法、詐欺等定罪字眼）',
  agencyReplyExcerpt: '政府回函去個資重點摘錄（選填）',
  decisionNo: '正式處分書字號（選填，僅限主管機關正式裁處）',
  decisionUrl: '官方處分公開網址（選填，須為 https://）'
};
const ALLOWED_DOMAINS = ['consumer', 'traffic', 'noise'];

// 回報最新狀況、商家更正 → 對應 parse_issues_to_ledger.js 的 follow_up／correction 分支
const FOLLOW_UP_LABELS = {
  caseId: '對應案件編號',
  checkDate: '查看日期（YYYY-MM-DD）',
  result: '查看結果',
  note: '查看到的情況（去個資化）',
  evidenceUrl: '佐證連結（已修正商品頁／官方公告／Wayback 快照）'
};
const CORRECTION_LABELS = {
  caseId: '對應案件編號',
  correctionType: '更正類型',
  statement: '客觀更正或澄清說明（去個資化）',
  evidenceUrl: '佐證連結（已修正商品頁／官方公告／Wayback 快照）'
};

function formBody(map, rec) {
  const lines = [];
  for (const [key, label] of Object.entries(map)) {
    const val = String(rec[key] == null ? '' : rec[key]).replace(/\r\n/g, '\n').replace(/^###\s/gm, '').trim();
    lines.push(`### ${label}`, '', val || '_No response_', '');
  }
  return lines.join('\n');
}

function submissionToIssue(row) {
  const rec = row && row.public_record;
  if (!rec || typeof rec !== 'object') throw new Error(`投稿 ${row && row.ref_no} 沒有去個資版本（public_record）`);
  const kind = row.kind || 'new_case';
  if (kind === 'follow_up' || kind === 'correction') {
    const ref = `S-${row.ref_no}`;
    // 案件編號以投稿時的 case_ref 為準，審核者不需要在公開版本重填
    const merged = { ...rec, caseId: rec.caseId || row.case_ref || '' };
    return {
      number: Number(row.ref_no),
      title: `${kind === 'follow_up' ? '查看回報' : '商家更正'} ${merged.caseId}`,
      body: formBody(kind === 'follow_up' ? FOLLOW_UP_LABELS : CORRECTION_LABELS, merged),
      labels: [{ name: kind }],
      createdAt: row.created_at,
      updatedAt: row.reviewed_at || row.created_at,
      url: '',
      sourceLabel: `線上投稿 ${ref}`,
      submissionRef: ref,
      submissionId: row.id
    };
  }
  const domain = ALLOWED_DOMAINS.includes(rec.domain) ? rec.domain : 'consumer';
  const lines = [];
  for (const [key, label] of Object.entries(KEY_TO_LABEL)) {
    const raw = key === 'domain' ? domain : rec[key];
    const val = String(raw == null ? '' : raw).replace(/\r\n/g, '\n').replace(/^###\s/gm, '').trim();
    lines.push(`### ${label}`, '', val || '_No response_', '');
  }
  // 審核者核准即代表已再次確認去個資與中立性；parser 仍會獨立再掃一次個資
  lines.push('### 個資與中立性確認', '', '- [X] 審核者已確認公開欄位不含個資', '- [X] 審核者已確認行政勸導不等於違法裁罰', '');
  const ref = `S-${row.ref_no}`;
  return {
    number: Number(row.ref_no),
    title: String(rec.title || ''),
    body: lines.join('\n'),
    labels: [{ name: domain }],
    createdAt: row.created_at,
    updatedAt: row.reviewed_at || row.created_at,
    url: '',
    sourceLabel: `線上投稿 ${ref}`,
    submissionRef: ref,
    submissionId: row.id
  };
}

function requireEnv() {
  const url = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) throw new Error('SUPABASE_URL 未設定或格式不對（應為 https://xxxx.supabase.co）');
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY 未設定');
  return { url, key };
}

// 新版 sb_secret_ 金鑰不是 JWT，只能放 apikey 標頭；舊版 service_role JWT 兩個標頭都放
function authHeaders(key) {
  return /^eyJ/.test(key) ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
}

async function rest(pathAndQuery, init = {}) {
  const { url, key } = requireEnv();
  const call = (auth) => fetch(`${url}/rest/v1/${pathAndQuery}`, {
    ...init,
    headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers || {}) }
  });
  let res = await call(authHeaders(key));
  // 新版金鑰若被拒，改用兩個標頭再試一次（不同時期的 Supabase 閘道行為不同）
  if (res.status === 401 && !/^eyJ/.test(key)) res = await call({ apikey: key, Authorization: `Bearer ${key}` });
  if (!res.ok) {
    // 只印 Supabase 回的錯誤訊息，不印金鑰
    const detail = String(await res.text().catch(() => '')).replace(/sb_secret_\w+|eyJ[\w.-]+/g, '[redacted]').slice(0, 300);
    throw new Error(`Supabase ${init.method || 'GET'} ${pathAndQuery.split('?')[0]} 失敗：HTTP ${res.status} ${detail}`);
  }
  return res.status === 204 ? null : res.json();
}

async function fetchApproved() {
  return rest('yc_submissions?status=eq.approved&select=id,ref_no,kind,case_ref,created_at,reviewed_at,public_record&order=ref_no.asc');
}

// 只把「已經出現在公開檔案庫」的投稿標成 exported，被 parser 擋下的保持 approved，留給審核者處理
// 新案件看 sourceSubmissionRef；回報與更正看時間軸上「線上投稿 S-n」的標註
function refsInLedger(ledger) {
  const refs = new Set();
  for (const x of ledger || []) {
    if (!x) continue;
    if (x.sourceSubmissionRef) refs.add(x.sourceSubmissionRef);
    for (const t of x.timeline || []) {
      for (const m of String((t && t.actor) || '').matchAll(/線上投稿 (S-\d+)/g)) refs.add(m[1]);
    }
  }
  return refs;
}

async function markExported(ledgerPath) {
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  const refs = refsInLedger(ledger);
  const approved = await fetchApproved();
  const done = approved.filter((r) => refs.has(`S-${r.ref_no}`));
  for (const r of done) {
    await rest(`yc_submissions?id=eq.${encodeURIComponent(r.id)}&status=eq.approved`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ status: 'exported', exported_at: new Date().toISOString() })
    });
  }
  console.log(`MARK_EXPORTED_OK marked=${done.length} stillApproved=${approved.length - done.length}`);
}

function argValue(args, name) {
  const i = args.indexOf(name);
  return i === -1 ? null : args[i + 1];
}

async function main() {
  const args = process.argv.slice(2);
  const mark = argValue(args, '--mark-exported');
  if (mark) return markExported(mark.replace(/^ledger=/, ''));
  const out = argValue(args, '--out') || 'approved_submissions.json';
  const fromFile = argValue(args, '--from-file');
  const rows = fromFile ? JSON.parse(fs.readFileSync(fromFile, 'utf8')) : await fetchApproved();
  const issues = rows.map(submissionToIssue);
  fs.writeFileSync(out, JSON.stringify(issues, null, 2) + '\n', 'utf8');
  console.log(`SUBMISSIONS_EXPORTED count=${issues.length} out=${out}`);
}

if (require.main === module) {
  main().catch((err) => { console.error(`EXPORT_FAILED: ${err.message}`); process.exit(1); });
}

module.exports = { submissionToIssue, refsInLedger, authHeaders, KEY_TO_LABEL };
