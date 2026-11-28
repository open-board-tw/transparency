#!/usr/bin/env node
/**
 * Yellow Card Ledger — Static SEO & Archival Discovery Generator (scripts/generate_seo_files.js, v24.0)
 * Zero external dependencies. Generates robots.txt and sitemap.xml covering all public datasets & per-case API endpoints.
 */

'use strict';

const fs = require('fs');
const path = require('path');

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeSiteBase(siteUrl) {
  const cleaned = String(siteUrl || '').replace(/[\r\n\t\x00-\x1f]+/g, '').trim();
  if (!/^https?:\/\//i.test(cleaned)) return 'https://yellow-card-ledger.local/';
  return cleaned.replace(/\/+$/, '') + '/';
}

function buildRobotsTxt(siteUrl = 'https://yellow-card-ledger.local/') {
  const base = sanitizeSiteBase(siteUrl);
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /tests/',
    'Disallow: /scripts/',
    `Sitemap: ${base}sitemap.xml`,
    ''
  ].join('\n');
}

function buildSitemapXml(records, siteUrl = 'https://yellow-card-ledger.local/') {
  const base = sanitizeSiteBase(siteUrl);
  const list = Array.isArray(records) ? records.filter((c) => c && typeof c === 'object') : [];
  const lastMod = list.length > 0 && list[0].lastCheckedDate
    ? String(list[0].lastCheckedDate).slice(0, 10)
    : new Date().toISOString().slice(0, 10);

  const urls = [
    { loc: base, lastmod: lastMod, priority: '1.0' },
    { loc: `${base}public_ledger.json`, lastmod: lastMod, priority: '0.8' },
    { loc: `${base}public_ledger.ndjson`, lastmod: lastMod, priority: '0.7' },
    { loc: `${base}feed.xml`, lastmod: lastMod, priority: '0.8' },
    { loc: `${base}api/summary.json`, lastmod: lastMod, priority: '0.7' },
    { loc: `${base}schema/public_ledger.schema.json`, lastmod: lastMod, priority: '0.5' },
    { loc: `${base}snapshots/index.json`, lastmod: lastMod, priority: '0.5' }
  ];

  for (const c of list) {
    if (c.id && /^[A-Za-z0-9_-]+$/.test(String(c.id))) {
      const cMod = c.lastCheckedDate ? String(c.lastCheckedDate).slice(0, 10) : lastMod;
      urls.push({ loc: `${base}api/cases/${c.id}.json`, lastmod: cMod, priority: '0.6' });
    }
  }

  const entries = urls.map((u) => [
    '  <url>',
    `    <loc>${escapeXml(u.loc)}</loc>`,
    `    <lastmod>${escapeXml(u.lastmod)}</lastmod>`,
    `    <priority>${escapeXml(u.priority)}</priority>`,
    '  </url>'
  ].join('\n'));

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    '</urlset>',
    ''
  ].join('\n');
}

if (require.main === module) {
  const rootDir = process.cwd();
  let cfgUrl = 'https://yellow-card-ledger.local/';
  try { const cp = path.join(rootDir, 'site.config.json'); if (fs.existsSync(cp)) cfgUrl = JSON.parse(fs.readFileSync(cp, 'utf8')).siteUrl || cfgUrl; } catch (e) {}
  const siteUrl = process.argv[2] || cfgUrl;
  const ledgerPath = path.join(rootDir, 'public_ledger.json');
  const records = fs.existsSync(ledgerPath) ? JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) : [];
  fs.writeFileSync(path.join(rootDir, 'robots.txt'), buildRobotsTxt(siteUrl), 'utf8');
  fs.writeFileSync(path.join(rootDir, 'sitemap.xml'), buildSitemapXml(records, siteUrl), 'utf8');
  console.log(`SEO_FILES_GENERATED entries=${records.length}`);
}

module.exports = { escapeXml, sanitizeSiteBase, buildRobotsTxt, buildSitemapXml };
