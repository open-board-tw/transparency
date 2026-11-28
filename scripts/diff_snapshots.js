#!/usr/bin/env node
/**
 * Yellow Card Ledger — Longitudinal Snapshot Diff & Tamper-Alert CLI (scripts/diff_snapshots.js, v23.0)
 * Usage:
 *   node scripts/diff_snapshots.js [older.json] [newer.json] [--json|--markdown]
 * Defaults: compares latest snapshot in snapshots/index.json against public_ledger.json.
 * Detects added cases, removed cases (archive disappearance alert), status changes,
 * official enforcement upgrades, timeline growth, and integrityHash changes.
 */

'use strict';

const fs = require('fs');
const path = require('path');

function diffLedgers(olderRecords, newerRecords) {
  const oldList = Array.isArray(olderRecords) ? olderRecords.filter((x) => x && x.id) : [];
  const newList = Array.isArray(newerRecords) ? newerRecords.filter((x) => x && x.id) : [];
  const oldMap = new Map(oldList.map((c) => [c.id, c]));
  const newMap = new Map(newList.map((c) => [c.id, c]));

  const added = [];
  const removed = [];
  const modified = [];

  for (const [id, nc] of newMap.entries()) {
    if (!oldMap.has(id)) {
      added.push({ id, domain: nc.domain || '', title: nc.title || '', letterNo: nc.letterNo || '' });
      continue;
    }
    const oc = oldMap.get(id);
    const changes = [];
    if ((oc.verifyStatus || '') !== (nc.verifyStatus || '')) {
      changes.push({ field: 'verifyStatus', from: oc.verifyStatus || '', to: nc.verifyStatus || '' });
    }
    const oldEnf = (oc.officialEnforcement && oc.officialEnforcement.status) || 'none';
    const newEnf = (nc.officialEnforcement && nc.officialEnforcement.status) || 'none';
    if (oldEnf !== newEnf) {
      changes.push({ field: 'officialEnforcement.status', from: oldEnf, to: newEnf });
    }
    const oldTl = Array.isArray(oc.timeline) ? oc.timeline.length : 0;
    const newTl = Array.isArray(nc.timeline) ? nc.timeline.length : 0;
    if (oldTl !== newTl) {
      changes.push({ field: 'timeline.length', from: oldTl, to: newTl });
    }
    if ((oc.integrityHash || '') !== (nc.integrityHash || '')) {
      changes.push({ field: 'integrityHash', from: oc.integrityHash || '', to: nc.integrityHash || '' });
    }
    if (changes.length > 0) {
      modified.push({ id, title: nc.title || oc.title || '', changes });
    }
  }

  for (const [id, oc] of oldMap.entries()) {
    if (!newMap.has(id)) {
      removed.push({ id, domain: oc.domain || '', title: oc.title || '', letterNo: oc.letterNo || '' });
    }
  }

  return {
    olderCount: oldList.length,
    newerCount: newList.length,
    added,
    removed,
    modified,
    hasChanges: added.length > 0 || removed.length > 0 || modified.length > 0,
    disappearanceAlert: removed.length > 0
  };
}

function formatDiffMarkdown(diff, oldLabel, newLabel) {
  const lines = [
    '# 黃牌接力板｜歷史快照差異稽核報告（Snapshot Diff）',
    '',
    `> 比對基準：\`${oldLabel}\`（${diff.olderCount} 筆）→ \`${newLabel}\`（${diff.newerCount} 筆）。本報告僅呈現公開檔案庫客觀欄位變動，不代表主管機關法律判定。`,
    '',
    `- **新增案件**：${diff.added.length} 筆`,
    `- **移除／消失案件**：${diff.removed.length} 筆${diff.disappearanceAlert ? '（⚠️ 異常消失警示：公開檔案庫原則上不可任意抹除歷史案件）' : ''}`,
    `- **欄位／時間軸更新案件**：${diff.modified.length} 筆`,
    ''
  ];
  if (diff.added.length > 0) {
    lines.push('## 新增案件');
    for (const a of diff.added) lines.push(`- \`${a.id}\`（${a.domain}）：${a.title}（${a.letterNo}）`);
    lines.push('');
  }
  if (diff.removed.length > 0) {
    lines.push('## ⚠️ 移除／消失案件');
    for (const r of diff.removed) lines.push(`- \`${r.id}\`（${r.domain}）：${r.title}（${r.letterNo}）`);
    lines.push('');
  }
  if (diff.modified.length > 0) {
    lines.push('## 更新案件明細');
    for (const m of diff.modified) {
      const desc = m.changes.map((c) => `${c.field}: ${c.from} → ${c.to}`).join('；');
      lines.push(`- \`${m.id}\`（${m.title}）：${desc}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function resolveDefaultOlder(rootDir) {
  const idxPath = path.join(rootDir, 'snapshots', 'index.json');
  if (fs.existsSync(idxPath)) {
    const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
    if (Array.isArray(idx) && idx.length > 0 && idx[0].file) {
      return path.join(rootDir, 'snapshots', path.basename(idx[0].file));
    }
  }
  return path.join(rootDir, 'public_ledger.json');
}

if (require.main === module) {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const wantJson = process.argv.includes('--json');
  const wantMd = process.argv.includes('--markdown');
  const failOnDisappearance = process.argv.includes('--fail-on-disappearance');
  const rootDir = process.cwd();
  const olderPath = args[0] ? path.resolve(args[0]) : resolveDefaultOlder(rootDir);
  const newerPath = args[1] ? path.resolve(args[1]) : path.join(rootDir, 'public_ledger.json');

  const older = JSON.parse(fs.readFileSync(olderPath, 'utf8'));
  const newer = JSON.parse(fs.readFileSync(newerPath, 'utf8'));
  const diff = diffLedgers(older, newer);

  if (wantJson) {
    console.log(JSON.stringify(diff, null, 2));
  } else if (wantMd) {
    console.log(formatDiffMarkdown(diff, path.relative(rootDir, olderPath), path.relative(rootDir, newerPath)));
  } else {
    console.log(
      `SNAPSHOT_DIFF_OK older=${diff.olderCount} newer=${diff.newerCount} added=${diff.added.length} removed=${diff.removed.length} modified=${diff.modified.length} alert=${diff.disappearanceAlert}`
    );
  }
  if (failOnDisappearance && diff.disappearanceAlert) {
    console.error(`SNAPSHOT_DISAPPEARANCE_ALERT removed=${diff.removed.map((r) => r.id).join(',')}`);
    process.exit(1);
  }
}

module.exports = { diffLedgers, formatDiffMarkdown };
