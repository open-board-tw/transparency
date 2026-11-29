#!/usr/bin/env node
/**
 * Yellow Card Ledger — 500-Case Scale & Performance Stress Benchmark (scripts/benchmark_scale.js)
 * Verifies that core ledger analytics, CSV export, duplicate detection, self-diagnostics,
 * and CLI integrity auditing scale smoothly to 500 civic records without timeouts or bloat.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { auditLedgerArray } = require(path.join(__dirname, 'verify_ledger_integrity.js'));

function buildSyntheticCases(count = 500) {
  const domains = ['consumer', 'traffic', 'noise'];
  const agencies = ['公平交易委員會', '臺北市政府警察局', '新北市政府環保局'];
  const statuses = ['persists', 'unchecked', 'modified', 'delisted', 'contested'];
  const list = [];
  for (let i = 1; i <= count; i++) {
    const d = domains[i % 3];
    list.push({
      id: `YC-2026-${String(i).padStart(4, '0')}`,
      domain: d,
      title: `壓力測試公開紀錄標的 #${i}`,
      platform: d === 'consumer' ? `測試電商平台 ${(i % 10) + 1}` : `測試行政區路段 ${(i % 12) + 1}`,
      agency: agencies[i % 3],
      letterNo: `測字第115${String(i).padStart(7, '0')}號`,
      letterDate: '2026-11-20',
      lastCheckedDate: '2026-11-26',
      productUrl: `https://example.org/civic-record/${i}`,
      waybackUrl: i % 2 === 0 ? `https://web.archive.org/web/20261126/https://example.org/civic-record/${i}` : '',
      summary: `第 ${i} 筆客觀差異摘要紀錄，不含任何個資。`,
      verifyStatus: statuses[i % statuses.length],
      revisions: [{ at: '2026-11-26', actor: 'bench', action: 'init' }],
      timeline: [{ date: '2026-11-26', actor: 'bench', type: 'report', epistemic: '使用者實測觀察', note: '基準測試' }]
    });
  }
  return list;
}

function runBenchmark(rootDir) {
  const html = fs.readFileSync(path.join(rootDir, 'tools.html'), 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
  const sb = { console, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, RegExp, URL, URLSearchParams, TextEncoder, TextDecoder, encodeURIComponent, decodeURIComponent };
  vm.createContext(sb);
  vm.runInContext(scriptMatch[1], sb);

  const cases = buildSyntheticCases(500);
  const t0 = Date.now();
  const stats = sb.buildAggregateStats(cases);
  const csv = sb.buildPublicCsv(cases);
  const dup = sb.findDuplicateCases(cases, { letterNo: '測字第1150000250號', productUrl: 'https://none.example' });
  const diag = sb.runSelfDiagnostics(cases, {}, []);
  const cov = sb.analyzeArchiveCoverage(cases);
  const audit = auditLedgerArray(cases);
  const elapsedMs = Date.now() - t0;

  return {
    ok: stats.totalCases === 500 && csv.length > 10000 && dup.hasDuplicate && diag.ok && cov.coveragePct === 50 && audit.ok && elapsedMs < 5000,
    count: 500,
    elapsedMs,
    csvBytes: Buffer.byteLength(csv, 'utf8'),
    coveragePct: cov.coveragePct
  };
}

if (require.main === module) {
  const res = runBenchmark(process.cwd());
  if (!res.ok) {
    console.error('BENCH_FAILED', JSON.stringify(res));
    process.exit(1);
  }
  console.log(`BENCH_OK count=${res.count} elapsedMs=${res.elapsedMs} csvBytes=${res.csvBytes} archiveCoverage=${res.coveragePct}%`);
}

module.exports = { buildSyntheticCases, runBenchmark };
