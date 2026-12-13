'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  SCHEMA_V2,
  validateRecordStrict,
  validateSuppressionStrict,
  validatePublicJsonV2,
  loadAreaIndex
} = require('./preflight_parking_privacy');

const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const minimumReports = SCHEMA_V2.minimumReports;
const minimumDistinctDates = SCHEMA_V2.minimumDistinctDates;
const publicationDelayDays = SCHEMA_V2.publicationDelayDays;

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i += 1;
      }
    }
  }
  return args;
}

function taipeiTodayIso() {
  const now = new Date();
  const tpe = new Date(now.getTime() + 8 * 3600 * 1000);
  return tpe.toISOString().slice(0, 10);
}

function recordKey(row) {
  return `${row.area_id}:${row.month}`;
}

function sortRecords(records) {
  return records.sort((a, b) => a.month.localeCompare(b.month) || a.area_id.localeCompare(b.area_id));
}

function readPrevious(destination) {
  if (!fs.existsSync(destination)) {
    return {
      schemaVersion: SCHEMA_V2.schemaVersion,
      generatedAt: null,
      period: SCHEMA_V2.period,
      minimumReports,
      minimumDistinctDates,
      publicationDelayDays,
      archivePolicy: SCHEMA_V2.archivePolicy,
      records: [],
      suppressedPeriods: []
    };
  }
  const parsed = JSON.parse(fs.readFileSync(destination, 'utf8').replace(/^\uFEFF/, ''));
  if (parsed.schemaVersion !== SCHEMA_V2.schemaVersion || !Array.isArray(parsed.records) || !Array.isArray(parsed.suppressedPeriods)) {
    throw new Error(`Existing public.json must use monthly schema version ${SCHEMA_V2.schemaVersion}; refusing to replace the archive.`);
  }
  for (const row of parsed.records) {
    if (validateRecordStrict(row).length > 0) {
      throw new Error('Existing public.json contains an invalid archived month; refusing to replace it.');
    }
  }
  for (const row of parsed.suppressedPeriods) {
    if (validateSuppressionStrict(row).length > 0) {
      throw new Error('Existing public.json contains an invalid suppressed month; refusing to replace the archive.');
    }
  }
  return parsed;
}

async function fetchMonthlyRows(fromFile) {
  if (fromFile) {
    return JSON.parse(fs.readFileSync(fromFile, 'utf8').replace(/^\uFEFF/, ''));
  }
  if (!supabaseUrl || !serviceKey) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  const base = new URL(supabaseUrl);
  if (base.protocol !== 'https:' || !base.hostname.endsWith('.supabase.co')) {
    throw new Error('SUPABASE_URL must be an HTTPS Supabase project URL.');
  }
  const endpoint = new URL('/rest/v1/pk_monthly_public', base);
  endpoint.search = new URLSearchParams({ select: 'area_id,month,reports', order: 'month.asc,area_id.asc' });
  // 新版 sb_secret_ 金鑰不是 JWT，只能放 apikey 標頭；舊版 service_role JWT 兩個標頭都放（與 export_from_supabase.js 一致）
  const isJwt = /^eyJ/.test(serviceKey);
  const call = (headers) => fetch(endpoint, { headers });
  let response = await call(isJwt ? { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } : { apikey: serviceKey });
  if (response.status === 401 && !isJwt) response = await call({ apikey: serviceKey, Authorization: `Bearer ${serviceKey}` });
  if (!response.ok) {
    const detail = String(await response.text().catch(() => '')).replace(/sb_secret_\w+|eyJ[\w.-]+/g, '[redacted]').slice(0, 300);
    throw new Error(`Supabase export failed with HTTP ${response.status}. ${detail}`);
  }
  return response.json();
}

async function main() {
  const args = parseArgs(process.argv);
  const asOfDate = args['as-of'] || taipeiTodayIso();
  const areaIndex = loadAreaIndex(args.areas || undefined);
  const rows = await fetchMonthlyRows(args['from-file'] || null);
  if (!Array.isArray(rows)) throw new Error('The monthly public view response was not a list.');

  for (let i = 0; i < rows.length; i++) {
    const errs = validateRecordStrict(rows[i], { label: `view[${i}]`, asOfDate, areaIndex });
    if (errs.length > 0) {
      throw new Error(`The monthly public view violated privacy policy: ${errs.join('; ')}`);
    }
  }

  const defaultDest = path.join(__dirname, '..', 'parking', 'data', 'public.json');
  const prevPath = args.prev || defaultDest;
  const outPath = args.out || defaultDest;
  const previous = readPrevious(prevPath);

  const suppressed = new Set();
  for (const row of previous.suppressedPeriods) {
    const key = recordKey(row);
    if (suppressed.has(key)) throw new Error('Existing public.json contains a duplicate suppressed month; refusing to replace the archive.');
    suppressed.add(key);
  }
  const archive = new Map();
  for (const row of previous.records) {
    const key = recordKey(row);
    if (suppressed.has(key)) continue;
    if (archive.has(key)) throw new Error('Existing public.json contains a duplicate area-month; refusing to replace the archive.');
    archive.set(key, { area_id: row.area_id, month: row.month, reports: row.reports });
  }

  let added = 0;
  for (const row of rows) {
    const key = recordKey(row);
    if (suppressed.has(key)) continue;
    if (archive.has(key)) continue;
    archive.set(key, { area_id: row.area_id, month: row.month, reports: row.reports });
    added += 1;
  }

  const records = sortRecords([...archive.values()]);
  const removed = previous.records.filter((row) => !archive.has(recordKey(row))).length;
  const suppressedPeriods = sortRecords(previous.suppressedPeriods.map((row) => ({ area_id: row.area_id, month: row.month })));
  if (suppressedPeriods.some((row) => archive.has(recordKey(row)))) {
    throw new Error('A suppressed month is still present in the publication archive.');
  }
  const sameRecords = JSON.stringify(previous.records) === JSON.stringify(records) &&
    JSON.stringify(previous.suppressedPeriods) === JSON.stringify(suppressedPeriods);
  const output = {
    schemaVersion: SCHEMA_V2.schemaVersion,
    generatedAt: sameRecords ? previous.generatedAt : new Date().toISOString(),
    period: SCHEMA_V2.period,
    minimumReports,
    minimumDistinctDates,
    publicationDelayDays,
    archivePolicy: SCHEMA_V2.archivePolicy,
    suppressedPeriods,
    records
  };

  const gate = validatePublicJsonV2(output, { asOfDate, previousPublicJson: previous, areaIndex });
  if (!gate.ok) {
    throw new Error(`Export aborted by privacy preflight: ${gate.errors.join('; ')}`);
  }

  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  process.stdout.write(`Prepared ${added} new monthly summaries, withheld ${removed} archived months, and retained ${records.length - added} existing months.\n`);
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
