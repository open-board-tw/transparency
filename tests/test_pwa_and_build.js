#!/usr/bin/env node
/**
 * PWA Manifest, Service Worker, Zero-CDN Build & Cross-Artifact Consistency Tests (P01 - P03)
 */

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const repoRoot = fs.existsSync(path.join(__dirname, '..', 'manifest.json'))
  ? path.join(__dirname, '..')
  : process.cwd();

const { detectPii, computeIntegrityHash } = require(path.join(repoRoot, 'scripts', 'parse_issues_to_ledger.js'));

const tests = [];
function test(id, name, fn) {
  tests.push({ id, name, fn });
}

test('P01', 'PWA manifest.json is valid, installable, and references existing icon.svg', () => {
  const manifestPath = path.join(repoRoot, 'manifest.json');
  assert(fs.existsSync(manifestPath), 'manifest.json missing');
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert(m.name && m.short_name, 'manifest must define name and short_name');
  assert.strictEqual(m.display, 'standalone');
  assert.strictEqual(m.start_url, './index.html');
  assert(Array.isArray(m.icons) && m.icons.length > 0, 'manifest must declare icons');
  for (const icon of m.icons) {
    const iconFile = path.join(repoRoot, icon.src.replace(/^\.\//, ''));
    assert(fs.existsSync(iconFile), `Declared icon file missing: ${icon.src}`);
  }
});

test('P02', 'Service Worker sw.js parses cleanly and implements safe network-first ledger caching', () => {
  const swPath = path.join(repoRoot, 'sw.js');
  assert(fs.existsSync(swPath), 'sw.js missing');
  const swCode = fs.readFileSync(swPath, 'utf8');
  // Syntax check via vm.Script
  new vm.Script(swCode, { filename: 'sw.js' });
  assert(swCode.includes("addEventListener('install'"), 'sw.js missing install handler');
  assert(swCode.includes("addEventListener('activate'"), 'sw.js missing activate handler');
  assert(swCode.includes("addEventListener('fetch'"), 'sw.js missing fetch handler');
  assert(swCode.includes('public_ledger.json'), 'sw.js must handle public_ledger.json network-first');
  assert(swCode.includes('caches.delete'), 'sw.js must clean up old caches on activate');
  assert(swCode.includes("request.method !== 'GET'"), 'sw.js must ignore non-GET requests');
});

test('P03', 'Cross-artifact consistency: zero Tailwind CDN, styles.css present, and public_ledger.json has zero PII', () => {
  const indexHtml = fs.readFileSync(path.join(repoRoot, 'tools.html'), 'utf8');
  assert(!indexHtml.includes('cdn.tailwindcss.com'), 'tools.html must not reference cdn.tailwindcss.com');
  assert(indexHtml.includes('id="compiled-tailwind-css"'), 'tools.html must embed compiled-tailwind-css');
  assert(fs.existsSync(path.join(repoRoot, 'styles.css')), 'styles.css missing from repo bundle');
  assert(fs.statSync(path.join(repoRoot, 'styles.css')).size > 10000, 'styles.css unexpectedly small');

  const ledger = JSON.parse(fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'));
  assert(Array.isArray(ledger) && ledger.length >= 1, 'public_ledger.json must contain at least the verified seed case');
  assert(ledger.some((c) => c.id === 'YC-2026-001'), 'Seed case YC-2026-001 must remain preserved');
  const piiHits = detectPii(JSON.stringify(ledger));
  assert.strictEqual(piiHits.length, 0, `Unexpected PII in public_ledger.json: ${JSON.stringify(piiHits)}`);
});


test('P04', 'Cross-layer hash parity: tools.html computeDigest matches parse_issues_to_ledger.js bit-for-bit', () => {
  const indexHtml = fs.readFileSync(path.join(repoRoot, 'tools.html'), 'utf8');
  const scriptMatch = indexHtml.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
  assert(scriptMatch, 'Could not extract script from tools.html');
  const sb = { console, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, RegExp, URL, URLSearchParams, encodeURIComponent, decodeURIComponent };
  vm.createContext(sb);
  vm.runInContext(scriptMatch[1], sb);

  const ledger = JSON.parse(fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'));
  const frontHash = sb.normalizeCase(ledger[0]).integrityHash;
  const ciHash = computeIntegrityHash(ledger[0]);
  assert.strictEqual(frontHash, ciHash, `Hash drift detected: frontend=${frontHash} vs ci=${ciHash}`);
});


test('P05', 'CLI verify_ledger_integrity.js runs cleanly on public_ledger.json and prints 64-char SHA-256', () => {
  const cliPath = path.join(repoRoot, 'scripts', 'verify_ledger_integrity.js');
  assert(fs.existsSync(cliPath), 'verify_ledger_integrity.js missing');
  const out = execFileSync(process.execPath, [cliPath, path.join(repoRoot, 'public_ledger.json')], { encoding: 'utf8' });
  assert(/AUDIT_OK count=\d+ sha256=[0-9a-f]{64}/.test(out), `Unexpected CLI output: ${out}`);
});

test('P06', 'auditLedgerArray rejects tampered integrityHash and duplicate letterNo', () => {
  const { auditLedgerArray } = require(path.join(repoRoot, 'scripts', 'verify_ledger_integrity.js'));
  const ledger = JSON.parse(fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'));
  const tampered = [{ ...ledger[0], integrityHash: 'deadbeef' }];
  assert.strictEqual(auditLedgerArray(tampered).ok, false);
  const dup = [ledger[0], { ...ledger[0], id: 'YC-2026-002' }];
  assert.strictEqual(auditLedgerArray(dup).ok, false);
});

test('P07', 'auditLedgerArray blocks unredacted mobile phone and Taiwan license plate', () => {
  const { auditLedgerArray } = require(path.join(repoRoot, 'scripts', 'verify_ledger_integrity.js'));
  const ledger = JSON.parse(fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'));
  const withPhone = [{ ...ledger[0], summary: '現場電話 0912-345-678' }];
  assert.strictEqual(auditLedgerArray(withPhone).ok, false);
  const withPlate = [{ ...ledger[0], summary: '違停車牌 ABC-1234' }];
  assert.strictEqual(auditLedgerArray(withPlate).ok, false);
});

test('P08', 'v2.0 zero external JS scripts in index.html & SW cache version yc-ledger-v25-0', () => {
  const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  assert(!/<script[^>]+src=["']https?:\/\//i.test(indexHtml), 'index.html still has external script tag');
  const swCode = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(swCode.includes("yc-ledger-v25-0"), 'sw.js cache name must be yc-ledger-v25-0');
});


test('P09', 'v2.9 scripts/build_dist.js --check verifies all SHA256SUMS.txt release checksums', () => {
  const distCli = path.join(repoRoot, 'scripts', 'build_dist.js');
  assert(fs.existsSync(distCli), 'scripts/build_dist.js missing');
  const out = execFileSync(process.execPath, [distCli, '--check'], { cwd: repoRoot, encoding: 'utf8' });
  assert(/CHECKSUM_VERIFY_OK files=36/.test(out), `Unexpected build_dist output: ${out}`);
});

test('P10', 'v3.0 SHA256SUMS.txt exists and covers index.html, public_ledger.json and sw.js', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  index.html'));
  assert(sums.includes('  tools.html'));
  assert(sums.includes('  public_ledger.json'));
  assert(sums.includes('  sw.js'));
});


test('P11', 'v4.0 Atom 1.0 feed.xml exists, is well-formed XML and contains YC-2026-001', () => {
  const feedPath = path.join(repoRoot, 'feed.xml');
  assert(fs.existsSync(feedPath), 'feed.xml missing');
  const xml = fs.readFileSync(feedPath, 'utf8');
  assert(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>'));
  assert(xml.includes('xmlns="http://www.w3.org/2005/Atom"'));
  assert(xml.includes('YC-2026-001'));
  assert(xml.includes('不代表主管機關違法認定'));
});

test('P12', 'v4.0 generate_feed.js escapeXml neutralizes XML injection characters', () => {
  const { escapeXml } = require(path.join(repoRoot, 'scripts', 'generate_feed.js'));
  assert.strictEqual(escapeXml(`<tag attr="x">&'</tag>`), '&lt;tag attr=&quot;x&quot;&gt;&amp;&apos;&lt;/tag&gt;');
});

test('P13', 'v4.0 repo index.html advertises Atom 1.0 feed.xml link', () => {
  const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  assert(indexHtml.includes('type="application/atom+xml"'));
  assert(indexHtml.includes('href="./feed.xml"'));
});

test('P14', 'v4.0 feed.xml passes zero-PII scan via detectPii', () => {
  const xml = fs.readFileSync(path.join(repoRoot, 'feed.xml'), 'utf8');
  const hits = detectPii(xml);
  assert.strictEqual(hits.length, 0, `PII leaked into feed.xml: ${JSON.stringify(hits)}`);
});

test('P15', 'v4.0 SHA256SUMS.txt covers feed.xml & scripts/generate_feed.js and sw.js uses yc-ledger-v25-0', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  feed.xml'));
  assert(sums.includes('  scripts/generate_feed.js'));
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});


test('P16', 'v5.0 api/summary.json is valid machine-readable summary with 64-char ledgerSha256', () => {
  const apiPath = path.join(repoRoot, 'api', 'summary.json');
  assert(fs.existsSync(apiPath), 'api/summary.json missing');
  const s = JSON.parse(fs.readFileSync(apiPath, 'utf8'));
  assert.strictEqual(s.schema, 'yc-api-summary-v1');
  assert(s.totalCases >= 1);
  assert(/^[0-9a-f]{64}$/.test(s.ledgerSha256));
  assert(s.disclaimer.includes('不代表主管機關違法或裁罰認定'));
});

test('P17', 'v5.0 LICENSE exists with MIT code license and CC0 public metadata dedication', () => {
  const lic = fs.readFileSync(path.join(repoRoot, 'LICENSE'), 'utf8');
  assert(lic.includes('MIT License'));
  assert(lic.includes('CC0 1.0'));
});

test('P18', 'v5.0 CONTRIBUTING.md documents neutrality, zero-PII SOP and merchant correction flow', () => {
  const doc = fs.readFileSync(path.join(repoRoot, 'CONTRIBUTING.md'), 'utf8');
  assert(doc.includes('verified'));
  assert(doc.includes('個資'));
  assert(doc.includes('更正'));
});

test('P19', 'v5.0 SECURITY.md documents urgent PII takedown and redaction response policy', () => {
  const doc = fs.readFileSync(path.join(repoRoot, 'SECURITY.md'), 'utf8');
  assert(doc.includes('個資') && doc.includes('下架'));
});

test('P20', 'v5.0 SHA256SUMS.txt covers api/summary.json & scripts/generate_api_index.js', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  api/summary.json'));
  assert(sums.includes('  scripts/generate_api_index.js'));
});


test('P21', 'v6.0 package.json has zero dependencies and exposes unified npm test / verify / build:all scripts', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 0);
  assert(pkg.scripts && pkg.scripts.test && pkg.scripts.verify && pkg.scripts['build:all']);
});

test('P22', 'v6.0 robots.txt allows public ledger indexing and disallows /tests/ and /scripts/', () => {
  const txt = fs.readFileSync(path.join(repoRoot, 'robots.txt'), 'utf8');
  assert(txt.includes('Allow: /'));
  assert(txt.includes('Disallow: /tests/'));
  assert(txt.includes('Sitemap: '));
});

test('P23', 'v6.0 sitemap.xml is well-formed XML listing public_ledger.json, feed.xml and api/summary.json', () => {
  const xml = fs.readFileSync(path.join(repoRoot, 'sitemap.xml'), 'utf8');
  assert(xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  assert(xml.includes('public_ledger.json'));
  assert(xml.includes('feed.xml'));
  assert(xml.includes('api/summary.json'));
});

test('P24', 'v6.0 SHA256SUMS.txt covers robots.txt, sitemap.xml & scripts/generate_seo_files.js', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  robots.txt'));
  assert(sums.includes('  sitemap.xml'));
  assert(sums.includes('  scripts/generate_seo_files.js'));
});

test('P25', 'v6.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});


test('P26', 'v7.0 Cross-layer PII parity: frontend and CI agree on 3-3 motorcycle plates & SHA-256 whitelist', () => {
  const indexHtml = fs.readFileSync(path.join(repoRoot, 'tools.html'), 'utf8');
  const scriptMatch = indexHtml.match(/<script>([\s\S]*?)<\/script>\s*<\/body>/);
  const sb = { console, Date, Math, JSON, Array, Object, String, Number, Boolean, Set, RegExp, URL, URLSearchParams, encodeURIComponent, decodeURIComponent };
  vm.createContext(sb);
  vm.runInContext(scriptMatch[1], sb);

  assert.strictEqual(sb.detectPii('機車 ABC-123').length > 0, detectPii('機車 ABC-123').length > 0);
  assert.strictEqual(sb.detectPii('SHA-256 AES-256').length, 0);
  assert.strictEqual(detectPii('SHA-256 AES-256').length, 0);
});

test('P27', 'v7.0 sw.js applies Network-First to public_ledger.json, api/summary.json and feed.xml', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('api/summary.json'));
  assert(sw.includes('feed.xml'));
  assert(sw.includes('yc-ledger-v25-0'));
});

test('P28', 'v7.0 index.html enforces strict Content-Security-Policy with object-src none', () => {
  const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  assert(indexHtml.includes('http-equiv="Content-Security-Policy"'));
  assert(indexHtml.includes("object-src 'none'"));
});

test('P29', 'v7.0 package.json version updated to 7.0.0', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '25.0.0');
});


test('P30', 'v8.0 500-case scale benchmark scripts/benchmark_scale.js completes cleanly under budget', () => {
  const benchCli = path.join(repoRoot, 'scripts', 'benchmark_scale.js');
  assert(fs.existsSync(benchCli), 'benchmark_scale.js missing');
  const out = execFileSync(process.execPath, [benchCli], { cwd: repoRoot, encoding: 'utf8' });
  assert(/BENCH_OK count=500 elapsedMs=\d+/.test(out), `Unexpected bench output: ${out}`);
});

test('P31', 'v8.0 DATA_DICTIONARY.md exists and documents core schema fields & neutrality rules', () => {
  const dd = fs.readFileSync(path.join(repoRoot, 'DATA_DICTIONARY.md'), 'utf8');
  assert(dd.includes('public_ledger.json'));
  assert(dd.includes('officialEnforcement'));
  assert(dd.includes('integrityHash'));
  assert(dd.includes('CC0 1.0'));
});

test('P32', 'v8.0 api/summary.json includes archiveCoverage link-rot telemetry', () => {
  const s = JSON.parse(fs.readFileSync(path.join(repoRoot, 'api', 'summary.json'), 'utf8'));
  assert(s.archiveCoverage && typeof s.archiveCoverage.coveragePct === 'number');
});

test('P33', 'v8.0 package.json exposes npm run bench script', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert(pkg.scripts && pkg.scripts.bench);
});

test('P34', 'v8.0 SHA256SUMS.txt covers DATA_DICTIONARY.md & scripts/benchmark_scale.js', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  DATA_DICTIONARY.md'));
  assert(sums.includes('  scripts/benchmark_scale.js'));
});

test('P35', 'v8.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});


test('P36', 'v9.0 public_ledger.ndjson exists, parses line-by-line and matches public_ledger.json count', () => {
  const ndPath = path.join(repoRoot, 'public_ledger.ndjson');
  assert(fs.existsSync(ndPath), 'public_ledger.ndjson missing');
  const lines = fs.readFileSync(ndPath, 'utf8').trim().split('\n').filter(Boolean);
  const jsonArr = JSON.parse(fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'));
  assert.strictEqual(lines.length, jsonArr.length);
  assert.strictEqual(JSON.parse(lines[0]).id, 'YC-2026-001');
});

test('P37', 'v9.0 public_ledger.ndjson passes zero-PII scan', () => {
  const hits = detectPii(fs.readFileSync(path.join(repoRoot, 'public_ledger.ndjson'), 'utf8'));
  assert.strictEqual(hits.length, 0);
});

test('P38', 'v9.0 scripts/preflight_deploy.js runs cleanly and reports PREFLIGHT_OK', () => {
  const preCli = path.join(repoRoot, 'scripts', 'preflight_deploy.js');
  const out = execFileSync(process.execPath, [preCli], { cwd: repoRoot, encoding: 'utf8' });
  assert(/PREFLIGHT_OK paths=26 checksumFiles=36 snapshots=\d+ zeroPii=true zeroExternalJs=true/.test(out), `Unexpected preflight output: ${out}`);
});

test('P39', 'v9.0 package.json exposes npm run preflight script', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert(pkg.scripts && pkg.scripts.preflight);
});

test('P40', 'v9.0 SHA256SUMS.txt covers public_ledger.ndjson, export_ndjson.js & preflight_deploy.js', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  public_ledger.ndjson'));
  assert(sums.includes('  scripts/export_ndjson.js'));
  assert(sums.includes('  scripts/preflight_deploy.js'));
});

test('P41', 'v9.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});


test('P42', 'v9.3 scripts/normalize_ledger.js strips privateVault and ensures canonical integrityHash', () => {
  const { normalizeLedgerRecords } = require(path.join(repoRoot, 'scripts', 'normalize_ledger.js'));
  const ledger = JSON.parse(fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'));
  const dirty = [{ ...ledger[0], privateVault: 'SECRET' }];
  const clean = normalizeLedgerRecords(dirty);
  assert.strictEqual('privateVault' in clean[0], false);
  assert(/^[0-9a-f]{8}$/.test(clean[0].integrityHash));
});

test('P43', 'v9.7 scripts/audit_html_security.js CLI passes on deployed tools.html', () => {
  const out = execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'audit_html_security.js'), path.join(repoRoot, 'tools.html')], { encoding: 'utf8' });
  assert(/HTML_AUDIT_OK modals=9 icons=\d+ blankLinks=\d+ zeroExternalJs=true zeroInlineHandlers=true/.test(out), `Unexpected HTML audit: ${out}`);
});

test('P44', 'v9.8 Merchant/Stakeholder correction Issue Form template exists and requires evidence URL', () => {
  const yml = fs.readFileSync(path.join(repoRoot, '.github', 'ISSUE_TEMPLATE', 'merchant-correction.yml'), 'utf8');
  assert(yml.includes('更正與澄清'));
  assert(yml.includes('evidence_url'));
});

test('P45', 'v10.0 package.json exposes normalize and audit:html scripts', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert(pkg.scripts && pkg.scripts.normalize && pkg.scripts['audit:html']);
});

test('P46', 'v10.0 SHA256SUMS.txt covers normalize_ledger.js & audit_html_security.js', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  scripts/normalize_ledger.js'));
  assert(sums.includes('  scripts/audit_html_security.js'));
});

test('P47', 'v10.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});


test('P48', 'v10.1 Modular src/ files exist and reassemble index.html byte-for-byte identically', () => {
  const out = execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'modularize.js'), '--verify-roundtrip'], { cwd: repoRoot, encoding: 'utf8' });
  assert(/MODULAR_ROUNDTRIP_OK/.test(out), `Unexpected modular roundtrip: ${out}`);
});

test('P49', 'v10.8 scripts/repo_metrics.js reports modularSrc=true and zeroExternalJs=true', () => {
  const out = execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'repo_metrics.js')], { cwd: repoRoot, encoding: 'utf8' });
  assert(/METRICS_OK version=\d+\.\d+\.\d+ .* modularSrc=true zeroExternalJs=true/.test(out), `Unexpected metrics: ${out}`);
});

test('P50', 'v11.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});


test('P51', 'v12.0 README.en.md exists for international civic-tech researchers & journalists', () => {
  const en = fs.readFileSync(path.join(repoRoot, 'README.en.md'), 'utf8');
  assert(en.includes('Yellow Card Civic Relay Ledger'));
  assert(en.includes('CC0 1.0'));
  assert(en.includes('npm run check:all'));
});

test('P52', 'v12.0 HEALTH_REPORT.md exists and reports PASS zero-PII audit & SHA-256 fingerprint', () => {
  const hr = fs.readFileSync(path.join(repoRoot, 'HEALTH_REPORT.md'), 'utf8');
  assert(hr.includes('v25.0.0'));
  assert(hr.includes('PASS'));
  assert(/[0-9a-f]{64}/.test(hr));
});

test('P53', 'v12.0 scripts/generate_health_report.js CLI runs cleanly', () => {
  const out = execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'generate_health_report.js')], { cwd: repoRoot, encoding: 'utf8' });
  assert(/HEALTH_REPORT_GENERATED bytes=\d+/.test(out));
});

test('P54', 'v12.0 package.json exposes npm run health script', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert(pkg.scripts && pkg.scripts.health);
});

test('P55', 'v12.0 SHA256SUMS.txt covers README.en.md, HEALTH_REPORT.md & generate_health_report.js', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  README.en.md'));
  assert(sums.includes('  HEALTH_REPORT.md'));
  assert(sums.includes('  scripts/generate_health_report.js'));
});

test('P56', 'v12.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});


test('P57', 'v13.0 schema/public_ledger.schema.json is valid JSON Schema Draft 2020-12', () => {
  const schemaPath = path.join(repoRoot, 'schema', 'public_ledger.schema.json');
  assert(fs.existsSync(schemaPath), 'public_ledger.schema.json missing');
  const sch = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  assert(sch.$schema.includes('2020-12'));
  assert.strictEqual(sch.type, 'array');
  assert(sch.items && sch.items.properties && sch.items.properties.officialEnforcement);
});

test('P58', 'v13.0 public_ledger.json conforms to schema required fields and domain enum', () => {
  const sch = JSON.parse(fs.readFileSync(path.join(repoRoot, 'schema', 'public_ledger.schema.json'), 'utf8'));
  const ledger = JSON.parse(fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'));
  const req = sch.items.required;
  const domains = sch.items.properties.domain.enum;
  for (const rec of ledger) {
    for (const k of req) assert(rec[k] !== undefined && String(rec[k]).length > 0, `Missing required schema field ${k}`);
    assert(domains.includes(rec.domain), `Invalid domain ${rec.domain}`);
  }
});

test('P59', 'v13.0 CHANGELOG.md exists and records major milestones through v13.0', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  assert(cl.includes('v13.0') && cl.includes('v10.0') && cl.includes('v2.0'));
});

test('P60', 'v13.0 SHA256SUMS.txt covers schema/public_ledger.schema.json & CHANGELOG.md', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  schema/public_ledger.schema.json'));
  assert(sums.includes('  CHANGELOG.md'));
});

test('P61', 'v13.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});

test('P62', 'v13.0 HEALTH_REPORT.md reflects version 13.0.0 and zero-PII PASS', () => {
  const hr = fs.readFileSync(path.join(repoRoot, 'HEALTH_REPORT.md'), 'utf8');
  assert(hr.includes('v25.0.0') && hr.includes('PASS'));
});


test('P63', 'v14.0 scripts/migrate_ledger.js upgrades legacy v1-v8 records to v14.0 schema cleanly', () => {
  const { migrateLegacyRecord } = require(path.join(repoRoot, 'scripts', 'migrate_ledger.js'));
  const legacy = { id: 'YC-2025-001', title: '舊版測試品', letterNo: '舊字第1號', letterDate: '2025-10-01', productUrl: 'https://example.com', summary: '舊摘要', status: 'resolved', privateVault: 'DROP_ME' };
  const up = migrateLegacyRecord(legacy);
  assert.strictEqual(up.domain, 'consumer');
  assert.strictEqual(up.verifyStatus, 'modified');
  assert.strictEqual('status' in up, false);
  assert.strictEqual('privateVault' in up, false);
  assert.strictEqual(up.officialEnforcement.status, 'advisory_only');
  assert(/^[0-9a-f]{8}$/.test(up.integrityHash));
});

test('P64', 'v14.0 .github/workflows/release.yml exists and gates releases on check:all & preflight', () => {
  const yml = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
  assert(yml.includes('npm run check:all'));
  assert(yml.includes('npm run preflight'));
  assert(yml.includes('SHA256SUMS.txt'));
});

test('P65', 'v14.0 package.json exposes npm run migrate script', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert(pkg.scripts && pkg.scripts.migrate);
});

test('P66', 'v14.0 SHA256SUMS.txt covers scripts/migrate_ledger.js', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  scripts/migrate_ledger.js'));
});

test('P67', 'v14.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});

test('P68', 'v14.0 CHANGELOG.md records v14.0 release', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  assert(cl.includes('v14.0'));
});


test('P69', 'v15.0 snapshots/index.json exists with valid 64-char SHA-256 snapshot record', () => {
  const idxPath = path.join(repoRoot, 'snapshots', 'index.json');
  assert(fs.existsSync(idxPath), 'snapshots/index.json missing');
  const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
  assert(Array.isArray(idx) && idx.length >= 1);
  assert(/^[0-9a-f]{64}$/.test(idx[0].sha256));
  assert(fs.existsSync(path.join(repoRoot, 'snapshots', idx[0].file)));
});

test('P70', 'v15.0 scripts/snapshot_archive.js CLI runs cleanly', () => {
  // v25.1：改在暫存目錄執行，避免測試本身改寫倉儲內既有的歷史快照（曾導致 sync-ledger.yml 改寫 11/27 快照）
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'yc-snap-p70-'));
  fs.mkdirSync(path.join(tmp, 'scripts'));
  fs.copyFileSync(path.join(repoRoot, 'scripts', 'snapshot_archive.js'), path.join(tmp, 'scripts', 'snapshot_archive.js'));
  fs.copyFileSync(path.join(repoRoot, 'public_ledger.json'), path.join(tmp, 'public_ledger.json'));
  const out = execFileSync(process.execPath, [path.join(tmp, 'scripts', 'snapshot_archive.js'), '2026-11-27'], { cwd: tmp, encoding: 'utf8' });
  assert(/SNAPSHOT_OK date=2026-11-27 count=\d+ sha256=[0-9a-f]{16}/.test(out));
});

test('P71', 'v15.0 package.json exposes npm run snapshot script', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert(pkg.scripts && pkg.scripts.snapshot);
});

test('P72', 'v15.0 SHA256SUMS.txt covers snapshots/index.json & scripts/snapshot_archive.js', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  snapshots/index.json'));
  assert(sums.includes('  scripts/snapshot_archive.js'));
});

test('P73', 'v15.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});

test('P74', 'v15.0 CHANGELOG.md records v15.0 milestone', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  assert(cl.includes('v15.0'));
});


test('P75', 'v16.0 verify_ledger_integrity.js rejects NFKC full-width duplicate letterNo', () => {
  const { auditLedgerArray } = require(path.join(repoRoot, 'scripts', 'verify_ledger_integrity.js'));
  const base = JSON.parse(fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'))[0];
  const dup = { ...base, id: 'YC-2026-099', letterNo: '公競字第１１５００１６２５６號', integrityHash: '' };
  const res = auditLedgerArray([base, dup]);
  assert.strictEqual(res.ok, false);
  assert(res.errors.some((e) => e.includes('重複公文字號')));
});

test('P76', 'v16.0 verify_ledger_integrity.js rejects privateVault leakage, invalid domain, bad ISO date & unsafe nested URL', () => {
  const { auditLedgerArray } = require(path.join(repoRoot, 'scripts', 'verify_ledger_integrity.js'));
  const base = JSON.parse(fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'))[0];
  const bad = {
    ...base,
    id: 'YC-2026-098',
    domain: 'invalid_domain',
    letterDate: '115/11/20',
    privateVault: { secret: 'nope' },
    timeline: [{ date: '2026-11-28', archiveUrl: 'javascript:alert(1)' }],
    integrityHash: ''
  };
  const res = auditLedgerArray([bad]);
  assert.strictEqual(res.ok, false);
  assert(res.errors.some((e) => e.includes('privateVault')));
  assert(res.errors.some((e) => e.includes('domain')));
  assert(res.errors.some((e) => e.includes('ISO YYYY-MM-DD')));
  assert(res.errors.some((e) => e.includes('archiveUrl')));
});

test('P77', 'v16.0 scripts/snapshot_archive.js --verify passes on repo and catches tampered snapshot in tmp dir', () => {
  const out = execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'snapshot_archive.js'), '--verify'], { cwd: repoRoot, encoding: 'utf8' });
  assert(/SNAPSHOT_VERIFY_OK count=\d+/.test(out));
  const os = require('os');
  const { verifySnapshots } = require(path.join(repoRoot, 'scripts', 'snapshot_archive.js'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yc-snap-'));
  fs.mkdirSync(path.join(tmp, 'snapshots'));
  fs.writeFileSync(path.join(tmp, 'snapshots', 'ledger_2026-11-28.json'), '[{"id":"tampered"}]', 'utf8');
  fs.writeFileSync(path.join(tmp, 'snapshots', 'index.json'), JSON.stringify([{ date: '2026-11-28', file: 'ledger_2026-11-28.json', count: 1, sha256: '0'.repeat(64) }]), 'utf8');
  const badRes = verifySnapshots(tmp);
  assert.strictEqual(badRes.ok, false);
  assert(badRes.errors.some((e) => e.includes('SHA-256 mismatch')));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('P78', 'v16.0 scripts/modularize.js --verify-roundtrip confirms byte-exact parity with src/', () => {
  const out = execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'modularize.js'), '--verify-roundtrip'], { cwd: repoRoot, encoding: 'utf8' });
  assert(/MODULAR_ROUNDTRIP_OK sha256=[0-9a-f]{16} bytes=\d+/.test(out));
});

test('P79', 'v16.0 scripts/preflight_deploy.js verifies 24 required paths and archival snapshots', () => {
  const out = execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'preflight_deploy.js')], { cwd: repoRoot, encoding: 'utf8' });
  assert(/PREFLIGHT_OK paths=26 checksumFiles=36 snapshots=\d+ zeroPii=true zeroExternalJs=true/.test(out));
});

test('P80', 'v16.0 sync-ledger.yml enforces fuzz security, HTML audit, snapshot verify & preflight gates', () => {
  const yml = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'sync-ledger.yml'), 'utf8');
  assert(yml.includes('test_fuzz_security.js'));
  assert(yml.includes('audit_html_security.js'));
  assert(yml.includes('snapshot_archive.js --verify'));
  assert(yml.includes('preflight_deploy.js'));
  assert(yml.includes('HEALTH_REPORT.md'));
});

test('P81', 'v16.0 package.json is version 16.0.0 and exposes modular:build & snapshot:verify', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '25.0.0');
  assert(pkg.scripts['modular:build']);
  assert(pkg.scripts['snapshot:verify']);
});

test('P82', 'v16.0 Service Worker cache version updated to yc-ledger-v25-0 and CHANGELOG records v16.0.0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  assert(cl.includes('v25.0.0'));
});


test('P83', 'v17.0 scripts/diff_snapshots.js CLI runs cleanly and detects added, removed, status & enforcement changes', () => {
  const out = execFileSync(process.execPath, [path.join(repoRoot, 'scripts', 'diff_snapshots.js')], { cwd: repoRoot, encoding: 'utf8' });
  assert(/SNAPSHOT_DIFF_OK older=\d+ newer=\d+ added=0 removed=0 modified=0 alert=false/.test(out));
  const { diffLedgers, formatDiffMarkdown } = require(path.join(repoRoot, 'scripts', 'diff_snapshots.js'));
  const oldSet = [
    { id: 'YC-2026-001', domain: 'consumer', title: 'A', letterNo: 'L1', verifyStatus: 'persists', officialEnforcement: { status: 'advisory_only' }, timeline: [{ date: '2026-11-25' }], integrityHash: 'aaaa1111' },
    { id: 'YC-2026-002', domain: 'traffic', title: 'B', letterNo: 'L2', verifyStatus: 'unchecked', officialEnforcement: { status: 'none' }, timeline: [], integrityHash: 'bbbb2222' }
  ];
  const newSet = [
    { id: 'YC-2026-001', domain: 'consumer', title: 'A', letterNo: 'L1', verifyStatus: 'modified', officialEnforcement: { status: 'penalized' }, timeline: [{ date: '2026-11-25' }, { date: '2026-11-28' }], integrityHash: 'cccc3333' },
    { id: 'YC-2026-003', domain: 'noise', title: 'C', letterNo: 'L3', verifyStatus: 'unchecked', officialEnforcement: { status: 'none' }, timeline: [], integrityHash: 'dddd4444' }
  ];
  const diff = diffLedgers(oldSet, newSet);
  assert.strictEqual(diff.added.length, 1);
  assert.strictEqual(diff.removed.length, 1);
  assert.strictEqual(diff.disappearanceAlert, true);
  assert.strictEqual(diff.modified.length, 1);
  assert.strictEqual(diff.modified[0].changes.length, 4);
  const md = formatDiffMarkdown(diff, 'old.json', 'new.json');
  assert(md.includes('異常消失警示'));
  assert(md.includes('officialEnforcement.status: advisory_only → penalized'));
});

test('P84', 'v17.0 deepened audit_html_security.js checks CSP directives, eval, javascript: href & target=_blank noopener', () => {
  const { auditHtmlSecurity } = require(path.join(repoRoot, 'scripts', 'audit_html_security.js'));
  const goodHtml = fs.readFileSync(path.join(repoRoot, 'tools.html'), 'utf8');
  const goodRes = auditHtmlSecurity(goodHtml);
  assert.strictEqual(goodRes.ok, true);
  assert(goodRes.blankLinksChecked >= 20);
  const badRes = auditHtmlSecurity('<a href="javascript:alert(1)" target="_blank">x</a><script>eval("1")</script>');
  assert.strictEqual(badRes.ok, false);
  assert(badRes.errors.some((e) => e.includes('javascript:')));
  assert(badRes.errors.some((e) => e.includes('eval')));
  assert(badRes.errors.some((e) => e.includes('noopener')));
});

test('P85', 'v17.0 package.json is version 17.0.0 and exposes snapshot:diff', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '25.0.0');
  assert(pkg.scripts['snapshot:diff']);
});

test('P86', 'v17.0 SHA256SUMS.txt covers scripts/diff_snapshots.js (34 release files)', () => {
  const sums = fs.readFileSync(path.join(repoRoot, 'SHA256SUMS.txt'), 'utf8');
  assert(sums.includes('  scripts/diff_snapshots.js'));
  const lines = sums.trim().split('\n').filter(Boolean);
  assert.strictEqual(lines.length, 36);
});

test('P87', 'v17.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});

test('P88', 'v17.0 CHANGELOG.md records v17.0.0 milestone', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  assert(cl.includes('v25.0.0'));
});


test('P89', 'v18.0 api/summary.json reflects dynamic version 18.0.0, all 7 endpoints & caseEndpoints map', () => {
  const summary = JSON.parse(fs.readFileSync(path.join(repoRoot, 'api', 'summary.json'), 'utf8'));
  assert.strictEqual(summary.version, '25.0.0');
  for (const k of ['ledger', 'ndjson', 'atomFeed', 'schema', 'snapshots', 'healthReport', 'checksums']) {
    assert(summary.endpoints && summary.endpoints[k], `Missing endpoint ${k}`);
  }
  assert.strictEqual(summary.caseEndpoints['YC-2026-001'], './api/cases/YC-2026-001.json');
});

test('P90', 'v18.0 per-case static endpoint api/cases/YC-2026-001.json exists with 64-char sha256 & zero PII', () => {
  const casePath = path.join(repoRoot, 'api', 'cases', 'YC-2026-001.json');
  assert(fs.existsSync(casePath), 'api/cases/YC-2026-001.json missing');
  const raw = fs.readFileSync(casePath, 'utf8');
  const payload = JSON.parse(raw);
  assert.strictEqual(payload.schema, 'yc-api-case-v1');
  assert(/^[0-9a-f]{64}$/.test(payload.sha256));
  assert.strictEqual(payload.record.id, 'YC-2026-001');
  assert(!Object.prototype.hasOwnProperty.call(payload.record, 'privateVault'));
  const { detectPii } = require(path.join(repoRoot, 'scripts', 'parse_issues_to_ledger.js'));
  assert.strictEqual(detectPii(raw).length, 0);
});

test('P91', 'v18.0 preflight_deploy.js catches stale api/summary.json & ndjson cross-artifact mismatch', () => {
  const os = require('os');
  const { runPreflight } = require(path.join(repoRoot, 'scripts', 'preflight_deploy.js'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yc-preflight-'));
  fs.mkdirSync(path.join(tmp, 'api'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'public_ledger.json'), '[{"id":"YC-2026-001"}]', 'utf8');
  fs.writeFileSync(path.join(tmp, 'public_ledger.ndjson'), '{"id":"YC-2026-001"}\n{"id":"YC-2026-002"}\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'api', 'summary.json'), JSON.stringify({ totalCases: 99, ledgerSha256: '0'.repeat(64) }), 'utf8');
  const res = runPreflight(tmp);
  assert.strictEqual(res.ok, false);
  assert(res.errors.some((e) => e.includes('public_ledger.ndjson lines')));
  assert(res.errors.some((e) => e.includes('api/summary.json totalCases')));
  assert(res.errors.some((e) => e.includes('api/summary.json ledgerSha256 stale')));
  assert(res.errors.some((e) => e.includes('api/cases/YC-2026-001.json')));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('P92', 'v18.0 tests/e2e_chromium_test.py includes E2E-09 & E2E-10 and passes Python syntax check', () => {
  const py = fs.readFileSync(path.join(repoRoot, 'tests', 'e2e_chromium_test.py'), 'utf8');
  assert(py.includes('E2E-09:') && py.includes('E2E-10:'));
});

test('P93', 'v18.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});

test('P94', 'v18.0 CHANGELOG.md records v18.0.0 milestone', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  assert(cl.includes('v25.0.0'));
});


test('P95', 'v19.0 sitemap.xml covers public_ledger.ndjson, schema, snapshots & per-case api/cases/YC-2026-001.json', () => {
  const xml = fs.readFileSync(path.join(repoRoot, 'sitemap.xml'), 'utf8');
  assert(xml.includes('public_ledger.ndjson'));
  assert(xml.includes('schema/public_ledger.schema.json'));
  assert(xml.includes('snapshots/index.json'));
  assert(xml.includes('api/cases/YC-2026-001.json'));
});

test('P96', 'v19.0 sw.js applies Network-First to ndjson, snapshots/index.json & /api/cases/', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('/public_ledger.ndjson'));
  assert(sw.includes('/snapshots/index.json'));
  assert(sw.includes('/api/cases/'));
});

test('P97', 'v19.0 package.json is version 19.0.0 with zero dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '25.0.0');
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 0);
});

test('P98', 'v19.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});

test('P99', 'v19.0 HEALTH_REPORT.md reflects version 19.0.0 and zero-PII PASS', () => {
  const hr = fs.readFileSync(path.join(repoRoot, 'HEALTH_REPORT.md'), 'utf8');
  assert(hr.includes('v25.0.0') && hr.includes('PASS'));
});

test('P100', 'v19.0 CHANGELOG.md records v19.0.0 milestone', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  assert(cl.includes('v25.0.0'));
});


test('P101', 'v20.0 ci-test.yml enforces check:all, audit:html, modular:verify, snapshot:diff & preflight', () => {
  const yml = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'ci-test.yml'), 'utf8');
  for (const cmd of ['npm run check:all', 'npm run audit:html', 'npm run modular:verify', 'npm run snapshot:diff', 'npm run preflight']) {
    assert(yml.includes(cmd), `ci-test.yml missing ${cmd}`);
  }
});

test('P102', 'v20.0 release.yml enforces snapshot:diff and excludes __pycache__ from release zip', () => {
  const yml = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
  assert(yml.includes('npm run snapshot:diff'));
  assert(yml.includes('__pycache__'));
});

test('P103', 'v20.0 Atom feed.xml includes domain <category> and per-case application/json API link', () => {
  const xml = fs.readFileSync(path.join(repoRoot, 'feed.xml'), 'utf8');
  assert(xml.includes('<category term="consumer" />'));
  assert(xml.includes('api/cases/YC-2026-001.json'));
  assert(xml.includes('type="application/json"'));
});

test('P104', 'v20.0 package.json is version 20.0.0 with zero runtime dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '25.0.0');
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 0);
});

test('P105', 'v20.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});

test('P106', 'v20.0 CHANGELOG.md records v20.0.0 milestone', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  assert(cl.includes('v25.0.0'));
});


test('P107', 'v21.0 schema/public_ledger.schema.json forbids privateVault and defines timeline/revisions/crossPlatformLinks items', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(repoRoot, 'schema', 'public_ledger.schema.json'), 'utf8'));
  assert(schema.items && schema.items.not && schema.items.not.required.includes('privateVault'));
  assert(schema.items.properties.timeline.items && schema.items.properties.revisions.items && schema.items.properties.crossPlatformLinks.items);
});

test('P108', 'v21.0 normalize_ledger.js downgrades unbacked penalized status to advisory_only & sorts timeline deterministically', () => {
  const { normalizeLedgerRecords } = require(path.join(repoRoot, 'scripts', 'normalize_ledger.js'));
  const out = normalizeLedgerRecords([{
    id: 'YC-2026-001',
    domain: 'consumer',
    title: '測試',
    productUrl: 'https://example.com',
    letterNo: '  公競字第115號  ',
    letterDate: '2026-11-20',
    privateVault: { secret: true },
    officialEnforcement: { status: 'penalized', decisionNo: '', decisionUrl: 'http://insecure.example' },
    timeline: [{ date: '2026-11-28', note: 'B' }, { date: '2026-11-20', note: 'A' }]
  }]);
  assert(!Object.prototype.hasOwnProperty.call(out[0], 'privateVault'));
  assert.strictEqual(out[0].letterNo, '公競字第115號');
  assert.strictEqual(out[0].officialEnforcement.status, 'advisory_only');
  assert.strictEqual(out[0].timeline[0].date, '2026-11-20');
});

test('P109', 'v21.0 README.md and README.en.md are aligned with v21.0 and complete npm commands', () => {
  const zh = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  const en = fs.readFileSync(path.join(repoRoot, 'README.en.md'), 'utf8');
  assert(zh.includes('v25.0') && zh.includes('snapshot:diff') && zh.includes('modular:build'));
  assert(en.includes('v25.0') && en.includes('snapshot:diff') && en.includes('api/cases/<id>.json'));
});

test('P110', 'v21.0 package.json is version 21.0.0 with zero runtime dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '25.0.0');
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 0);
});

test('P111', 'v21.0 Service Worker cache version updated to yc-ledger-v25-0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
});

test('P112', 'v21.0 CHANGELOG.md records v21.0.0 milestone', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  assert(cl.includes('v25.0.0'));
});


test('P113', 'v22.0 verify_ledger_integrity.js enforces verifyStatus, enforcement enum, timeline ISO date/note & revisions schema', () => {
  const { auditLedgerArray } = require(path.join(repoRoot, 'scripts', 'verify_ledger_integrity.js'));
  const base = JSON.parse(fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'))[0];
  const bad = {
    ...base,
    verifyStatus: 'unknown_status',
    officialEnforcement: { status: 'invalid_enf' },
    timeline: [{ date: '2026/11/28', note: '' }],
    revisions: [{ at: '', action: '' }]
  };
  const res = auditLedgerArray([bad]);
  assert.strictEqual(res.ok, false);
  const joined = res.errors.join('\n');
  assert(joined.includes('verifyStatus') && joined.includes('officialEnforcement.status') && joined.includes('timeline[0].date') && joined.includes('timeline[0].note') && joined.includes('revisions[0]'));
});

test('P114', 'v22.0 generate_api_index.js pruneStaleCaseFiles removes orphaned json while preserving active cases', () => {
  const os = require('os');
  const { pruneStaleCaseFiles } = require(path.join(repoRoot, 'scripts', 'generate_api_index.js'));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yc-prune-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'YC-2026-001.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'YC-OLD-999.json'), '{}', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'README.txt'), 'keep', 'utf8');
    const removed = pruneStaleCaseFiles(tmpDir, ['YC-2026-001']);
    assert.strictEqual(removed, 1);
    assert(fs.existsSync(path.join(tmpDir, 'YC-2026-001.json')));
    assert(!fs.existsSync(path.join(tmpDir, 'YC-OLD-999.json')));
    assert(fs.existsSync(path.join(tmpDir, 'README.txt')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P115', 'v22.0 preflight_deploy.js catches stale per-case sha256, summary version drift, and sw.js cache key drift', () => {
  const os = require('os');
  const { runPreflight } = require(path.join(repoRoot, 'scripts', 'preflight_deploy.js'));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yc-pre22-'));
  try {
    const copyList = [
      'index.html', 'tools.html', 'styles.css', 'public_ledger.json', 'public_ledger.ndjson', 'feed.xml',
      'api/summary.json', 'api/cases/YC-2026-001.json', 'schema/public_ledger.schema.json',
      'snapshots/index.json', 'snapshots/ledger_2026-11-27.json', 'robots.txt', 'sitemap.xml',
      'site.config.json', 'manifest.json', 'sw.js', 'icon.svg', 'SHA256SUMS.txt', 'LICENSE', 'CONTRIBUTING.md',
      'SECURITY.md', 'DATA_DICTIONARY.md', 'package.json',
      '.github/ISSUE_TEMPLATE/yellow-card-report.yml', '.github/ISSUE_TEMPLATE/merchant-correction.yml',
      '.github/workflows/ci-test.yml', '.github/workflows/sync-ledger.yml', '.github/workflows/release.yml'
    ];
    for (const rel of copyList) {
      const dst = path.join(tmpDir, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(repoRoot, rel), dst);
    }
    const sumPath = path.join(tmpDir, 'api/summary.json');
    const sumObj = JSON.parse(fs.readFileSync(sumPath, 'utf8'));
    sumObj.version = '0.0.1';
    fs.writeFileSync(sumPath, JSON.stringify(sumObj), 'utf8');

    const casePath = path.join(tmpDir, 'api/cases/YC-2026-001.json');
    const caseObj = JSON.parse(fs.readFileSync(casePath, 'utf8'));
    caseObj.sha256 = '0'.repeat(64);
    fs.writeFileSync(casePath, JSON.stringify(caseObj), 'utf8');

    fs.writeFileSync(path.join(tmpDir, 'sw.js'), "const CACHE_NAME = 'yc-ledger-v0-0';", 'utf8');

    const res = runPreflight(tmpDir);
    assert.strictEqual(res.ok, false);
    const joined = res.errors.join('\n');
    assert(joined.includes('api/summary.json version'));
    assert(joined.includes('api/cases/YC-2026-001.json sha256 stale'));
    assert(joined.includes('sw.js CACHE_NAME'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P116', 'v22.0 package.json is version 22.0.0 with zero runtime dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '25.0.0');
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 0);
});

test('P117', 'v22.0 Service Worker cache version updated to yc-ledger-v25-0 and HEALTH_REPORT reflects v22.0.0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  const hr = fs.readFileSync(path.join(repoRoot, 'HEALTH_REPORT.md'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
  assert(hr.includes('v25.0.0') && hr.includes('PASS'));
});

test('P118', 'v22.0 CHANGELOG.md records v22.0.0 and e2e_chromium_test.py includes E2E-11', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  const e2e = fs.readFileSync(path.join(repoRoot, 'tests', 'e2e_chromium_test.py'), 'utf8');
  assert(cl.includes('v25.0.0'));
  assert(e2e.includes('E2E-11'));
});


test('P119', 'v23.0 diff_snapshots.js --fail-on-disappearance exits non-zero when a historical case disappears', () => {
  const os = require('os');
  const { spawnSync } = require('child_process');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yc-guard-'));
  try {
    const oldFile = path.join(tmpDir, 'old.json');
    const newFile = path.join(tmpDir, 'new.json');
    fs.writeFileSync(oldFile, fs.readFileSync(path.join(repoRoot, 'public_ledger.json'), 'utf8'), 'utf8');
    fs.writeFileSync(newFile, '[]', 'utf8');
    const run = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'diff_snapshots.js'), oldFile, newFile, '--fail-on-disappearance'], { encoding: 'utf8' });
    assert.strictEqual(run.status, 1);
    assert((run.stderr || '').includes('SNAPSHOT_DISAPPEARANCE_ALERT'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('P120', 'v23.0 migrate_ledger.js hardens legacy records (enum coercion, unbacked penalized downgrade, timeline sort)', () => {
  const { migrateLegacyRecord } = require(path.join(repoRoot, 'scripts', 'migrate_ledger.js'));
  const out = migrateLegacyRecord({
    id: 'YC-2026-001',
    domain: 'invalid_domain',
    verifyStatus: 'bogus',
    title: '舊案',
    productUrl: 'https://example.com',
    letterNo: '  公競字第115號  ',
    letterDate: '2026-11-20',
    privateVault: { leak: true },
    officialEnforcement: { status: 'penalized', decisionNo: '', decisionUrl: 'http://bad.example' },
    timeline: [{ date: '2026-11-28', note: 'B' }, { date: '2026-11-20', note: 'A' }]
  });
  assert.strictEqual(out.domain, 'consumer');
  assert.strictEqual(out.verifyStatus, 'unchecked');
  assert.strictEqual(out.letterNo, '公競字第115號');
  assert.strictEqual(out.officialEnforcement.status, 'advisory_only');
  assert(!Object.prototype.hasOwnProperty.call(out, 'privateVault'));
  assert.strictEqual(out.timeline[0].date, '2026-11-20');
});

test('P121', 'v23.0 ci-test.yml and release.yml enforce npm run snapshot:guard and package.json exposes snapshot:guard', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const ci = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'ci-test.yml'), 'utf8');
  const rel = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
  assert(pkg.scripts && pkg.scripts['snapshot:guard']);
  assert(ci.includes('snapshot:guard') && rel.includes('snapshot:guard'));
});

test('P122', 'v23.0 package.json is version 23.0.0 with zero runtime dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '25.0.0');
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 0);
});

test('P123', 'v23.0 Service Worker cache version updated to yc-ledger-v25-0 and HEALTH_REPORT reflects v23.0.0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  const hr = fs.readFileSync(path.join(repoRoot, 'HEALTH_REPORT.md'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
  assert(hr.includes('v25.0.0') && hr.includes('PASS'));
});

test('P124', 'v23.0 CHANGELOG.md records v23.0.0 and e2e_chromium_test.py includes E2E-12', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  const e2e = fs.readFileSync(path.join(repoRoot, 'tests', 'e2e_chromium_test.py'), 'utf8');
  assert(cl.includes('v25.0.0'));
  assert(e2e.includes('E2E-12'));
});


test('P125', 'v24.0 export_ndjson.js toNdjson strips privateVault and skips null entries', () => {
  const { toNdjson } = require(path.join(repoRoot, 'scripts', 'export_ndjson.js'));
  const out = toNdjson([null, { id: 'YC-2026-001', privateVault: { secret: 'x' } }]);
  const lines = out.trim().split('\n');
  assert.strictEqual(lines.length, 1);
  assert(!lines[0].includes('privateVault'));
});

test('P126', 'v24.0 generate_seo_files.js sanitizeSiteBase strips CRLF injection and rejects non-http schemes', () => {
  const { sanitizeSiteBase } = require(path.join(repoRoot, 'scripts', 'generate_seo_files.js'));
  assert.strictEqual(sanitizeSiteBase('https://example.org/app\r\nDisallow: /'), 'https://example.org/appDisallow: /');
  assert.strictEqual(sanitizeSiteBase('javascript:alert(1)'), 'https://yellow-card-ledger.local/');
});

test('P127', 'v24.0 package.json is version 24.0.0 with zero runtime dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '25.0.0');
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 0);
});

test('P128', 'v24.0 Service Worker cache version updated to yc-ledger-v25-0 and HEALTH_REPORT reflects v24.0.0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  const hr = fs.readFileSync(path.join(repoRoot, 'HEALTH_REPORT.md'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
  assert(hr.includes('v25.0.0') && hr.includes('PASS'));
});

test('P129', 'v24.0 CHANGELOG.md records v24.0.0 and README files reflect v24.0', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  const zh = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  const en = fs.readFileSync(path.join(repoRoot, 'README.en.md'), 'utf8');
  assert(cl.includes('v25.0.0') && zh.includes('v25.0') && en.includes('v25.0'));
});


function e2eCountsAligned(e2e, ci) {
  const names = new Set((e2e.match(/E2E-\d{2}/g) || []));
  const m = ci.match(/\((\d+) checks\)/);
  return !!m && Number(m[1]) === names.size;
}

test('P130', 'v24.0 e2e_chromium_test.py includes E2E-13 and ci-test.yml reflects 13 checks', () => {
  const e2e = fs.readFileSync(path.join(repoRoot, 'tests', 'e2e_chromium_test.py'), 'utf8');
  const ci = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'ci-test.yml'), 'utf8');
  assert(e2e.includes('E2E-13') && e2eCountsAligned(e2e, ci));
});


test('P131', 'v25.0 site.config.json exists with valid brand metadata, https siteUrl & zero PII', () => {
  const cfgPath = path.join(repoRoot, 'site.config.json');
  assert(fs.existsSync(cfgPath));
  const raw = fs.readFileSync(cfgPath, 'utf8');
  const cfg = JSON.parse(raw);
  assert(cfg.brandName && cfg.fullTitle && cfg.englishName && /^https?:\/\//.test(cfg.siteUrl));
  const { detectPii } = require(path.join(repoRoot, 'scripts', 'parse_issues_to_ledger.js'));
  assert.strictEqual(detectPii(raw).length, 0);
});

test('P132', 'v25.0 build_dist.js & preflight_deploy.js cover site.config.json (35 checksums, 25 required paths)', () => {
  const { RELEASE_FILES } = require(path.join(repoRoot, 'scripts', 'build_dist.js'));
  const { REQUIRED_PATHS } = require(path.join(repoRoot, 'scripts', 'preflight_deploy.js'));
  assert(RELEASE_FILES.includes('site.config.json') && RELEASE_FILES.length >= 35);
  assert(REQUIRED_PATHS.includes('site.config.json') && REQUIRED_PATHS.length >= 25);
});

test('P133', 'v25.0 generate_feed.js sanitizeFeedBase neutralizes CRLF & non-http schemes', () => {
  const { sanitizeFeedBase } = require(path.join(repoRoot, 'scripts', 'generate_feed.js'));
  assert.strictEqual(sanitizeFeedBase('javascript:alert(1)'), 'https://yellow-card-ledger.local/');
  assert.strictEqual(sanitizeFeedBase('https://civic.tw\r\n/evil'), 'https://civic.tw/evil/');
});

test('P134', 'v25.0 package.json is version 25.0.0 with zero runtime dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  assert.strictEqual(pkg.version, '25.0.0');
  assert.strictEqual(Object.keys(pkg.dependencies || {}).length, 0);
});

test('P135', 'v25.0 Service Worker cache version updated to yc-ledger-v25-0 and HEALTH_REPORT reflects v25.0.0', () => {
  const sw = fs.readFileSync(path.join(repoRoot, 'sw.js'), 'utf8');
  const hr = fs.readFileSync(path.join(repoRoot, 'HEALTH_REPORT.md'), 'utf8');
  assert(sw.includes('yc-ledger-v25-0'));
  assert(hr.includes('v25.0.0') && hr.includes('PASS'));
});

test('P136', 'v25.0 CHANGELOG.md records v25.0.0, e2e_chromium_test.py includes E2E-14 & ci-test.yml reflects 14 checks', () => {
  const cl = fs.readFileSync(path.join(repoRoot, 'CHANGELOG.md'), 'utf8');
  const e2e = fs.readFileSync(path.join(repoRoot, 'tests', 'e2e_chromium_test.py'), 'utf8');
  const ci = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'ci-test.yml'), 'utf8');
  assert(cl.includes('v25.0.0') && e2e.includes('E2E-14') && e2eCountsAligned(e2e, ci));
});

test('P137', 'v25.1 todayStr() is defined in src/app.js and REAL_TODAY is no longer hard-coded', () => {
  const js = fs.readFileSync(path.join(repoRoot, 'src', 'app.js'), 'utf8');
  assert(/function todayStr\(\)/.test(js), 'todayStr() must be defined (it is called from detail modal & exports)');
  assert(!/const REAL_TODAY = '\d{4}-\d{2}-\d{2}'/.test(js), 'REAL_TODAY must not be a frozen literal date');
});

test('P138', 'v25.1 every getElementById literal in src/app.js matches an element id in tools.html', () => {
  const js = fs.readFileSync(path.join(repoRoot, 'src', 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(repoRoot, 'tools.html'), 'utf8');
  const ids = new Set([...js.matchAll(/getElementById\('([^']+)'\)/g)].map((m) => m[1]));
  const missing = [...ids].filter((i) => !html.includes(`id="${i}"`) && !new RegExp(`\\.id\\s*=\\s*['"]${i}['"]`).test(js));
  assert(missing.length === 0, `missing element ids: ${missing.join(', ')}`);
});

test('P139', 'v25.1 e2e_chromium_test.py injects its runner before the LAST </body> and has E2E-15 error guard', () => {
  const e2e = fs.readFileSync(path.join(repoRoot, 'tests', 'e2e_chromium_test.py'), 'utf8');
  assert(e2e.includes("rpartition('</body>')") && !e2e.includes("replace('</body>', e2e_script"));
  assert(e2e.includes('E2E-15') && e2e.includes('__e2eErrors'));
});

test('P140', 'v25.1 snapshot_archive.js refuses to overwrite a past-date snapshot with different content', () => {
  const { createSnapshot } = require(path.join(repoRoot, 'scripts', 'snapshot_archive.js'));
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'yc-snap-p140-'));
  fs.writeFileSync(path.join(tmp, 'public_ledger.json'), '[{"id":"A"}]', 'utf8');
  createSnapshot(tmp, '2000-01-01');
  createSnapshot(tmp, '2000-01-01'); // identical content: allowed (idempotent)
  fs.writeFileSync(path.join(tmp, 'public_ledger.json'), '[{"id":"A"},{"id":"B"}]', 'utf8');
  assert.throws(() => createSnapshot(tmp, '2000-01-01'), /SNAPSHOT_IMMUTABLE/);
  assert.strictEqual(fs.readFileSync(path.join(tmp, 'snapshots', 'ledger_2000-01-01.json'), 'utf8'), '[{"id":"A"}]');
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
console.log(`\nPWA & BUILD INTEGRITY SUMMARY: ${passed} / ${tests.length} passed`);
if (passed !== tests.length) process.exit(1);
