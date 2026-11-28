#!/usr/bin/env node
/**
 * Yellow Card Ledger — Engineering Health & Architecture Metrics Reporter (scripts/repo_metrics.js, v10.8)
 * Outputs objective repository size, modularity, test suite, and security posture metrics.
 */

'use strict';

const fs = require('fs');
const path = require('path');

function collectMetrics(rootDir) {
  const walk = (dir) => {
    let files = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) files = files.concat(walk(full));
      else files.push(full);
    }
    return files;
  };
  const allFiles = walk(rootDir);
  const totalBytes = allFiles.reduce((acc, f) => acc + fs.statSync(f).size, 0);
  const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const hasModularSrc = fs.existsSync(path.join(rootDir, 'src', 'app.js')) &&
    fs.existsSync(path.join(rootDir, 'src', 'template.html')) &&
    fs.existsSync(path.join(rootDir, 'src', 'compiled_tailwind.css'));

  return {
    version: pkg.version,
    totalFiles: allFiles.length,
    totalKB: Math.round((totalBytes / 1024) * 10) / 10,
    indexKB: Math.round((Buffer.byteLength(indexHtml, 'utf8') / 1024) * 10) / 10,
    runtimeDependencies: Object.keys(pkg.dependencies || {}).length,
    modularSrcReady: hasModularSrc,
    zeroExternalJs: !/<script[^>]+src=["']https?:\/\//i.test(indexHtml),
    hasCsp: indexHtml.includes('http-equiv="Content-Security-Policy"')
  };
}

if (require.main === module) {
  const m = collectMetrics(process.cwd());
  console.log(`METRICS_OK version=${m.version} files=${m.totalFiles} totalKB=${m.totalKB} indexKB=${m.indexKB} deps=${m.runtimeDependencies} modularSrc=${m.modularSrcReady} zeroExternalJs=${m.zeroExternalJs}`);
}

module.exports = { collectMetrics };
