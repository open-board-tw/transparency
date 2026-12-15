#!/usr/bin/env node
'use strict';
// 產生違停追蹤板的全台村里資料（手動執行；網站與 CI 不會呼叫）：
//   parking/data/areas.json                 縣市 → 鄉鎮市區 → 村里（代碼、名稱、戶數）
//   parking/data/villages/<縣市代碼>.geojson  各縣市村里界（選了縣市才載入）
//   supabase/parking_villages_seed.sql      pk_villages 種子資料（全部停用）
//
// 輸入：
//   --csv      村里清單 CSV：village_id,county,town,village,households
//              戶數＝內政部戶政司 ODRP014（村里戶數、單一年齡人口），名稱以村里界資料的正確字形為準
//   --pdmaptw  npm 套件 pdmaptw 的 county/ 資料夾（<縣市>.village.map.js，內政部國土測繪中心村里界衍生，MIT／政府資料開放授權）
// 只把 pdmaptw 檔案當資料解析（去掉外層包裝後 JSON.parse），不執行其中程式碼。

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SMALL_HOUSEHOLDS = 300;

function arg(name) {
  const i = process.argv.indexOf(name);
  if (i < 0 || !process.argv[i + 1]) throw new Error(`missing ${name}`);
  return process.argv[i + 1];
}

function readCsv(file) {
  const [header, ...lines] = fs.readFileSync(file, 'utf8').trim().split('\n');
  if (header !== 'village_id,county,town,village,households') throw new Error('unexpected CSV header');
  return lines.map((line) => {
    const [id, county, town, village, households] = line.split(',');
    if (!/^\d{11}$/.test(id) || !county || !town || !village || !/^\d+$/.test(households)) throw new Error(`bad row ${line}`);
    return { id, county, town, village, households: Number(households) };
  });
}

function loadPdmaptw(file) {
  const text = fs.readFileSync(file, 'utf8');
  const a = text.indexOf('({topo:');
  const b = text.lastIndexOf('},meta:');
  if (a < 0 || b < 0 || !text.trimEnd().endsWith('}});')) throw new Error(`unexpected format ${file}`);
  return JSON.parse(text.slice(a + 7, b + 1));
}

// 最小 TopoJSON 解碼（quantized arcs → 經緯度），避免為一次性轉檔加相依套件
function decodeTopo(topo) {
  const [sx, sy] = topo.transform.scale;
  const [tx, ty] = topo.transform.translate;
  const arcs = topo.arcs.map((arc) => {
    let x = 0, y = 0;
    return arc.map(([dx, dy]) => { x += dx; y += dy; return [x * sx + tx, y * sy + ty]; });
  });
  const round = (v) => Math.round(v * 1e4) / 1e4; // 約 10 公尺，夠畫里界
  const ring = (indexes) => {
    const out = [];
    for (const i of indexes) {
      const arc = i < 0 ? arcs[~i].slice().reverse() : arcs[i];
      arc.forEach((point, k) => { if (k > 0 || !out.length) out.push([round(point[0]), round(point[1])]); });
    }
    const dedup = out.filter((p, k) => k === 0 || p[0] !== out[k - 1][0] || p[1] !== out[k - 1][1]);
    return dedup.length >= 4 ? dedup : null;
  };
  const polygon = (rings) => rings.map(ring).filter(Boolean);
  return (geometry) => {
    if (geometry.type === 'Polygon') {
      const p = polygon(geometry.arcs);
      return p.length ? { type: 'Polygon', coordinates: p } : null;
    }
    if (geometry.type === 'MultiPolygon') {
      const ps = geometry.arcs.map(polygon).filter((p) => p.length);
      return ps.length ? { type: 'MultiPolygon', coordinates: ps } : null;
    }
    return null;
  };
}

function sqlText(value) {
  if (/[$'\n\r,]/.test(value)) throw new Error(`unsafe text ${value}`);
  return value;
}

function main() {
  const rows = readCsv(arg('--csv'));
  const pdDir = arg('--pdmaptw');
  const ids = new Set(rows.map((r) => r.id));
  if (ids.size !== rows.length) throw new Error('duplicate village_id');

  const counties = new Map();
  for (const r of rows) {
    const countyId = r.id.slice(0, 5), townId = r.id.slice(0, 8);
    if (!counties.has(countyId)) counties.set(countyId, { id: countyId, name: r.county, towns: new Map() });
    const county = counties.get(countyId);
    if (county.name !== r.county) throw new Error(`county name mismatch ${r.id}`);
    if (!county.towns.has(townId)) county.towns.set(townId, { id: townId, name: r.town, villages: [] });
    const town = county.towns.get(townId);
    if (town.name !== r.town) throw new Error(`town name mismatch ${r.id}`);
    town.villages.push([r.id, r.village, r.households]);
  }

  const areas = {
    schema: 1,
    householdsSource: '內政部戶政司 村里戶數（ODRP014），民國 115 年 10 月',
    boundarySource: '內政部國土測繪中心 村里界（VILLAGE_NLSC_1150817），經 pdmaptw 2.7.0 簡化',
    smallHouseholds: SMALL_HOUSEHOLDS,
    counties: [...counties.values()].sort((a, b) => a.id.localeCompare(b.id)).map((c) => ({
      id: c.id,
      name: c.name,
      towns: [...c.towns.values()].sort((a, b) => a.id.localeCompare(b.id)).map((t) => ({
        id: t.id, name: t.name, villages: t.villages.sort((a, b) => a[0].localeCompare(b[0]))
      }))
    }))
  };
  fs.writeFileSync(path.join(ROOT, 'parking/data/areas.json'), `${JSON.stringify(areas)}\n`);

  // 村里界：每縣市一檔
  const outDir = path.join(ROOT, 'parking/data/villages');
  fs.mkdirSync(outDir, { recursive: true });
  const seen = new Set();
  for (const file of fs.readdirSync(pdDir).filter((f) => f.endsWith('.village.map.js'))) {
    const topo = loadPdmaptw(path.join(pdDir, file));
    const decode = decodeTopo(topo);
    const byCounty = new Map();
    for (const g of topo.objects.pdmaptw.geometries) {
      const id = g.properties && g.properties.code;
      if (!ids.has(id)) continue; // 海域、特殊區等非現行村里代碼
      const geometry = decode(g);
      if (!geometry) continue;
      seen.add(id);
      const countyId = id.slice(0, 5);
      if (!byCounty.has(countyId)) byCounty.set(countyId, []);
      byCounty.get(countyId).push({ type: 'Feature', properties: { village_id: id }, geometry });
    }
    for (const [countyId, features] of byCounty) {
      features.sort((a, b) => a.properties.village_id.localeCompare(b.properties.village_id));
      fs.writeFileSync(path.join(outDir, `${countyId}.geojson`), `${JSON.stringify({ type: 'FeatureCollection', features })}\n`);
    }
  }

  // 種子 SQL
  const townLines = [];
  const villageLines = [];
  for (const c of areas.counties) for (const t of c.towns) {
    townLines.push(`${t.id},${sqlText(c.name)},${sqlText(t.name)}`);
    for (const [id, name, hh] of t.villages) villageLines.push(`${id},${sqlText(name)},${hh}`);
  }
  const sql = `-- 違停通報後追蹤板：全台村里主檔種子（${rows.length} 個村里、${areas.counties.length} 個縣市、${townLines.length} 個鄉鎮市區）。
-- 由 scripts/build_parking_areas.js 產生，請勿手改；內容與 parking/data/areas.json 相同。
-- 戶數：${areas.householdsSource}。名稱字形以內政部村里界資料為準。
-- 先執行 supabase/parking_setup.sql，再在 Supabase SQL Editor 貼上執行本檔。可重跑：只更新名稱與戶數，不會改動 active（新加入的村里一律停用，開放另執行 parking_activate_pilot.sql）。
with towns as (
  select split_part(l, ',', 1) as town_id, split_part(l, ',', 2) as county, split_part(l, ',', 3) as town
  from regexp_split_to_table($towns$
${townLines.join('\n')}
$towns$, '\\n') as l
  where l <> ''
), villages as (
  select split_part(l, ',', 1) as village_id, split_part(l, ',', 2) as village, split_part(l, ',', 3)::int as households
  from regexp_split_to_table($villages$
${villageLines.join('\n')}
$villages$, '\\n') as l
  where l <> ''
)
insert into public.pk_villages (village_id, county, town, village, households, active)
select v.village_id, t.county, t.town, v.village, v.households, false
from villages v
join towns t on t.town_id = left(v.village_id, 8)
on conflict (village_id) do update
  set county = excluded.county, town = excluded.town, village = excluded.village, households = excluded.households;

do $check$
begin
  if (select count(*) from public.pk_villages) < ${rows.length} then
    raise exception '村里主檔筆數不足，請確認整份檔案都有貼上';
  end if;
end;
$check$;

select count(*) as villages, count(*) filter (where active) as active_villages,
       count(*) filter (where households < ${SMALL_HOUSEHOLDS}) as small_villages
from public.pk_villages;
`;
  fs.writeFileSync(path.join(ROOT, 'supabase/parking_villages_seed.sql'), sql);
  const missing = rows.filter((r) => !seen.has(r.id)).map((r) => r.id);
  console.log(`villages ${rows.length}, counties ${areas.counties.length}, towns ${townLines.length}, without boundary: ${missing.join(' ') || 'none'}`);
}

main();
