#!/usr/bin/env node
/**
 * Yellow Card Ledger — Atom 1.0 Public Feed Generator (scripts/generate_feed.js)
 * Zero external dependencies. Generates feed.xml from public_ledger.json.
 * Usage: node scripts/generate_feed.js [--ledger public_ledger.json] [--output feed.xml] [--site https://example.github.io/repo/]
 */

'use strict';

const fs = require('fs');
const path = require('path');

function escapeXml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toIsoDate(dateStr) {
  const s = String(dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T00:00:00Z`;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return s;
  return new Date().toISOString();
}

function loadSiteConfig(rootDir) {
  try {
    const p = path.join(rootDir || process.cwd(), 'site.config.json');
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) { /* fallback */ }
  return {
    fullTitle: '黃牌接力板｜公民監督與行政勸導公開檔案庫',
    subtitle: '民間獨立公開檔案庫，僅收錄去個資行政勸導、陳情公文與眾包實測，不代表主管機關違法認定。',
    siteUrl: 'https://yellow-card-ledger.local/'
  };
}

function sanitizeFeedBase(siteUrl) {
  const cleaned = String(siteUrl || '').replace(/[\r\n\t\x00-\x1f]+/g, '').trim();
  if (!/^https?:\/\//i.test(cleaned)) return 'https://yellow-card-ledger.local/';
  return cleaned.replace(/\/+$/, '') + '/';
}

function generateAtomXml(records, siteUrl = 'https://yellow-card-ledger.local/') {
  const list = Array.isArray(records) ? records : [];
  const cfg = loadSiteConfig(process.cwd());
  const base = sanitizeFeedBase(siteUrl || cfg.siteUrl);
  const sorted = [...list].sort((a, b) => String(b.letterDate || '').localeCompare(String(a.letterDate || '')));
  const updated = sorted.length > 0 ? toIsoDate(sorted[0].lastCheckedDate || sorted[0].letterDate) : new Date().toISOString();

  const entries = sorted.map((c) => {
    const id = escapeXml(c.id || 'UNKNOWN');
    const title = escapeXml(`[${c.domain || 'consumer'}] ${c.title || ''}（${c.letterNo || ''}）`);
    const link = escapeXml(`${base}#case=${encodeURIComponent(c.id || '')}`);
    const entryUpdated = toIsoDate(c.lastCheckedDate || c.letterDate);
    const legalNote = (c.officialEnforcement && c.officialEnforcement.status === 'penalized')
      ? `已查核正式處分：${c.officialEnforcement.decisionNo}`
      : '目前僅止於行政勸導／陳情紀錄（非主管機關違法裁罰認定）';
    const summary = escapeXml(`${c.agency || ''} ${c.letterNo || ''}｜${legalNote}｜${c.summary || ''}`);
    const domainTerm = escapeXml(c.domain || 'consumer');
    const safeCaseId = /^[A-Za-z0-9_-]+$/.test(String(c.id || '')) ? String(c.id) : '';
    const jsonApiLink = safeCaseId
      ? `    <link href="${escapeXml(`${base}api/cases/${safeCaseId}.json`)}" rel="alternate" type="application/json" />`
      : '';
    return [
      '  <entry>',
      `    <id>urn:yellow-card-ledger:${id}</id>`,
      `    <title>${title}</title>`,
      `    <category term="${domainTerm}" />`,
      `    <link href="${link}" rel="alternate" type="text/html" />`,
      ...(jsonApiLink ? [jsonApiLink] : []),
      `    <updated>${entryUpdated}</updated>`,
      `    <summary type="text">${summary}</summary>`,
      '  </entry>'
    ].join('\n');
  });

  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="zh-Hant-TW">',
    `  <title>${escapeXml(cfg.fullTitle || '黃牌接力板｜公民監督與行政勸導公開檔案庫')}</title>`,
    `  <subtitle>${escapeXml(cfg.subtitle || '民間獨立公開檔案庫，僅收錄去個資行政勸導、陳情公文與眾包實測，不代表主管機關違法認定。')}</subtitle>`,
    `  <id>${escapeXml(base)}feed.xml</id>`,
    `  <link href="${escapeXml(base)}feed.xml" rel="self" type="application/atom+xml" />`,
    `  <link href="${escapeXml(base)}" rel="alternate" type="text/html" />`,
    `  <updated>${updated}</updated>`,
    ...entries,
    '</feed>',
    ''
  ].join('\n');
}

if (require.main === module) {
  const args = {};
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i].startsWith('--') && i + 1 < process.argv.length) {
      args[process.argv[i].slice(2)] = process.argv[i + 1];
      i++;
    }
  }
  const ledgerPath = args.ledger || path.join(process.cwd(), 'public_ledger.json');
  const outputPath = args.output || path.join(process.cwd(), 'feed.xml');
  const siteUrl = args.site || loadSiteConfig(process.cwd()).siteUrl;
  const records = fs.existsSync(ledgerPath) ? JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) : [];
  const xml = generateAtomXml(records, siteUrl);
  fs.writeFileSync(outputPath, xml, 'utf8');
  console.log(`FEED_GENERATED entries=${records.length} bytes=${Buffer.byteLength(xml, 'utf8')}`);
}

module.exports = { escapeXml, sanitizeFeedBase, loadSiteConfig, generateAtomXml };
