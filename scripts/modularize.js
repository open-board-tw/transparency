#!/usr/bin/env node
/**
 * Yellow Card Ledger — Modular Source Extractor, Builder & Byte-Exact Reassembler (scripts/modularize.js, v16.0)
 * Usage:
 *   node scripts/modularize.js                    # Extract index.html into src/
 *   node scripts/modularize.js --build            # Reassemble src/ into index.html
 *   node scripts/modularize.js --verify-roundtrip # Verify src/ reassembles index.html byte-for-byte
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function sha256(str) {
  return crypto.createHash('sha256').update(str, 'utf8').digest('hex');
}

function extractModules(rootDir) {
  const indexPath = path.join(rootDir, 'index.html');
  const html = fs.readFileSync(indexPath, 'utf8');
  const styleMatch = html.match(/(<style id="compiled-tailwind-css">)([\s\S]*?)(<\/style>)/);
  const scriptMatch = html.match(/(  <script>\n)([\s\S]*?)(\n  <\/script>\n<\/body>)/);
  if (!styleMatch || !scriptMatch) {
    throw new Error('Could not locate compiled-tailwind-css or main <script> block in index.html');
  }

  const srcDir = path.join(rootDir, 'src');
  if (!fs.existsSync(srcDir)) fs.mkdirSync(srcDir, { recursive: true });

  const cssContent = styleMatch[2];
  const jsContent = scriptMatch[2];
  const templateHtml = html
    .replace(styleMatch[0], `${styleMatch[1]}/*__INJECT_COMPILED_CSS__*/${styleMatch[3]}`)
    .replace(scriptMatch[0], `${scriptMatch[1]}/*__INJECT_APP_JS__*/${scriptMatch[3]}`);

  fs.writeFileSync(path.join(srcDir, 'compiled_tailwind.css'), cssContent, 'utf8');
  fs.writeFileSync(path.join(srcDir, 'app.js'), jsContent, 'utf8');
  fs.writeFileSync(path.join(srcDir, 'template.html'), templateHtml, 'utf8');

  return {
    cssBytes: Buffer.byteLength(cssContent, 'utf8'),
    jsBytes: Buffer.byteLength(jsContent, 'utf8'),
    templateBytes: Buffer.byteLength(templateHtml, 'utf8')
  };
}

function assembleFromModules(rootDir) {
  const srcDir = path.join(rootDir, 'src');
  const tpl = fs.readFileSync(path.join(srcDir, 'template.html'), 'utf8');
  const css = fs.readFileSync(path.join(srcDir, 'compiled_tailwind.css'), 'utf8');
  const js = fs.readFileSync(path.join(srcDir, 'app.js'), 'utf8');
  return tpl
    .replace('/*__INJECT_COMPILED_CSS__*/', () => css)
    .replace('/*__INJECT_APP_JS__*/', () => js);
}

function buildFromModules(rootDir) {
  const rebuilt = assembleFromModules(rootDir);
  const indexPath = path.join(rootDir, 'index.html');
  fs.writeFileSync(indexPath, rebuilt, 'utf8');
  return {
    sha256: sha256(rebuilt),
    bytes: Buffer.byteLength(rebuilt, 'utf8')
  };
}

if (require.main === module) {
  const rootDir = process.cwd();
  if (process.argv.includes('--build')) {
    const out = buildFromModules(rootDir);
    console.log(`MODULAR_BUILD_OK sha256=${out.sha256.slice(0, 16)} bytes=${out.bytes}`);
  } else if (process.argv.includes('--verify-roundtrip')) {
    const orig = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
    const rebuilt = assembleFromModules(rootDir);
    if (sha256(orig) !== sha256(rebuilt)) {
      console.error('MODULAR_ROUNDTRIP_MISMATCH');
      process.exit(1);
    }
    console.log(`MODULAR_ROUNDTRIP_OK sha256=${sha256(orig).slice(0, 16)} bytes=${Buffer.byteLength(orig, 'utf8')}`);
  } else {
    const stats = extractModules(rootDir);
    console.log(`MODULES_EXTRACTED css=${stats.cssBytes} js=${stats.jsBytes} template=${stats.templateBytes}`);
  }
}

module.exports = { extractModules, assembleFromModules, buildFromModules };
