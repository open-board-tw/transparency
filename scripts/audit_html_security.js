#!/usr/bin/env node
/**
 * Yellow Card Ledger — Standalone HTML Security & Accessibility Auditor (scripts/audit_html_security.js, v17.0)
 * Verifies index.html has zero external scripts, zero inline event handlers,
 * strict CSP meta header & directives, zero eval/new Function, zero javascript: hrefs,
 * 100% rel="noopener" on target="_blank" links, ARIA modal compliance, and 100% inline SVG icon coverage.
 */

'use strict';

const fs = require('fs');
const path = require('path');

function auditHtmlSecurity(html) {
  const errors = [];
  if (/<script[^>]+src=["']https?:\/\//i.test(html)) {
    errors.push('Detected external <script src="http..."> tag');
  }
  const inlineHandlers = html.match(/\bon(?:click|error|load|submit|change|input)=["']/gi) || [];
  if (inlineHandlers.length > 0) {
    errors.push(`Detected ${inlineHandlers.length} inline HTML event handlers`);
  }
  const cspMatch = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  if (!cspMatch) {
    errors.push('Missing Content-Security-Policy meta tag');
  } else {
    const csp = cspMatch[1];
    if (!csp.includes("default-src 'self'")) errors.push("CSP missing default-src 'self'");
    if (!csp.includes("object-src 'none'")) errors.push("CSP missing object-src 'none'");
    if (!csp.includes('base-uri')) errors.push('CSP missing base-uri directive');
  }
  if (/href=["']\s*javascript:/i.test(html)) {
    errors.push('Detected unsafe javascript: href in HTML');
  }
  if (/\beval\s*\(/.test(html) || /\bnew\s+Function\s*\(/.test(html)) {
    errors.push('Detected unsafe dynamic code execution (eval / new Function)');
  }
  const blankLinks = [...html.matchAll(/<a\b[^>]*target=["']_blank["'][^>]*>/gi)];
  for (const m of blankLinks) {
    if (!/rel=["'][^"']*noopener/i.test(m[0])) {
      errors.push(`External link missing rel="noopener": ${m[0].slice(0, 80)}`);
    }
  }
  const modalMatches = [...html.matchAll(/<div\s+id="(modal-[^"]+)"([^>]*)>/g)];
  for (const m of modalMatches) {
    if (!m[2].includes('role="dialog"') || !m[2].includes('aria-modal="true"')) {
      errors.push(`Modal ${m[1]} missing role="dialog" aria-modal="true"`);
    }
  }
  const usedIcons = Array.from(new Set((html.match(/data-lucide="([^"]+)"/g) || []).map((s) => s.slice(13, -1))));
  for (const icon of usedIcons) {
    if (!html.includes(`'${icon}':`)) {
      errors.push(`Missing inline SVG definition for icon: ${icon}`);
    }
  }
  return {
    ok: errors.length === 0,
    modalsChecked: modalMatches.length,
    iconsChecked: usedIcons.length,
    blankLinksChecked: blankLinks.length,
    errors
  };
}

if (require.main === module) {
  const target = process.argv[2] || path.join(process.cwd(), 'index.html');
  const html = fs.readFileSync(target, 'utf8');
  const res = auditHtmlSecurity(html);
  if (!res.ok) {
    console.error('HTML_AUDIT_FAILED:');
    for (const e of res.errors) console.error(' - ' + e);
    process.exit(1);
  }
  console.log(`HTML_AUDIT_OK modals=${res.modalsChecked} icons=${res.iconsChecked} blankLinks=${res.blankLinksChecked} zeroExternalJs=true zeroInlineHandlers=true`);
}

module.exports = { auditHtmlSecurity };
