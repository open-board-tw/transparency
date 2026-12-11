(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const svgNS = 'http://www.w3.org/2000/svg';
  const idPattern = /^\d{11}$/;
  const townPattern = /^\d{8}$/;
  const areaPattern = /^\d{8}(?:\d{3})?$/;
  const SMALL_HOUSEHOLDS = 300;
  // 各縣市警察局交通違規檢舉入口（2026-12-11 依警政署保二總隊與花蓮縣警察局的官方連結表逐一開啟確認；
  // 南投、雲林兩站的憑證在查證用的瀏覽器無法驗證，沿用官方連結表的網址）
  const POLICE_LINKS = Object.freeze({
    '63000': ['臺北市政府警察局交通違規檢舉系統', 'https://prsweb.tcpd.gov.tw/'],
    '65000': ['新北市政府警察局交通違規檢舉系統', 'https://tvrs.ntpd.gov.tw/Home/Report'],
    '68000': ['桃園市政府警察局交通違規檢舉專區', 'https://tvrweb.typd.gov.tw:3444/'],
    '66000': ['臺中市政府警察局民眾檢舉網站', 'https://tvrweb.police.taichung.gov.tw/'],
    '67000': ['臺南市政府警察局交通檢舉信箱', 'https://www.tnpd.gov.tw/TrafficMailbox/Index/b591d651-e97c-70ae-1e46-b8b0a7d23064'],
    '64000': ['高雄市政府警察局警政信箱（交通違規檢舉）', 'https://policemail.kcg.gov.tw/Index.aspx'],
    '10017': ['基隆市警察局交通違規檢舉專區', 'https://tptv.klg.gov.tw/reportcase/index.aspx'],
    '10018': ['新竹市警察局交通違規檢舉專區', 'https://tra2.hccp.gov.tw/new/'],
    '10004': ['新竹縣政府警察局民眾檢舉交通違規系統', 'https://traffic.hchpb.gov.tw/'],
    '10005': ['苗栗縣警察局交通違規檢舉專區', 'https://trv.mpb.gov.tw/'],
    '10007': ['彰化縣警察局交通違規檢舉', 'https://traffic.chpb.gov.tw/ViolatePetition/C005400'],
    '10008': ['南投縣政府警察局交通違規檢舉專區', 'https://jiaowei.ncpb.gov.tw/sc11/rwd/rincase1.aspx'],
    '10009': ['雲林縣警察局交通違規檢舉專區', 'https://www.ylhpb.gov.tw/content/index.aspx?Parser=1,6,850,50'],
    '10020': ['嘉義市警察局線上違規檢舉系統', 'https://trn.ccpb.gov.tw/'],
    '10010': ['嘉義縣警察局交通違規檢舉專區', 'https://www.cypd.gov.tw/TrafficMailbox/f21e7f75-04e2-082d-d2ae-1d038340ed7b'],
    '10013': ['屏東縣政府警察局交通違規檢舉', 'https://trafficmailbox.ptpolice.gov.tw/'],
    '10002': ['宜蘭縣政府警察局交通檢舉系統', 'https://ppl.report.ilcpb.gov.tw/index.php?catid=10'],
    '10015': ['花蓮縣警察局陳情檢舉（含交通違規檢舉）', 'https://www.hlpb.gov.tw/directories/35?node=35'],
    '10014': ['臺東縣警察局交通違規舉發', 'https://www.ttcpb.gov.tw/chinese/home.jsp?serno=201108090002&contlink=ap/mail1_1.jsp'],
    '10016': ['澎湖縣政府警察局交通違規檢舉信箱', 'https://www.phpb.gov.tw/home.jsp?id=404'],
    '09020': ['金門縣警察局交通違規檢舉專區', 'https://kpb.kinmen.gov.tw/Content_List.aspx?n=40C0F63E039C5390'],
    '09007': ['連江縣警察局交通違規檢舉專區', 'https://www.lchpd.gov.tw/Chhtml/content/2668']
  });
  const state = {
    counties: [], countyById: new Map(), townById: new Map(), villageById: new Map(),
    activeByTown: new Map(), geoByCounty: new Map(),
    county: '', town: '', selected: null, active: [],
    open: false, supabaseUrl: '', anonKey: '', publicRows: new Map()
  };
  function setStatus(selector, message) {
    const node = $(selector);
    if (node) node.textContent = message;
  }

  function makeOption(value, text) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = text;
    return option;
  }

  function makePolygonPath(geometry, project) {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    return polygons.map((polygon) => polygon.map((ring) => {
      if (!Array.isArray(ring) || !ring.length) return '';
      return `${ring.map((coordinate, index) => {
        const [x, y] = project(coordinate);
        return `${index ? 'L' : 'M'}${x.toFixed(2)} ${y.toFixed(2)}`;
      }).join(' ')} Z`;
    }).join(' ')).join(' ');
  }

  // 小村里合計是否可公開：同鄉鎮市區至少 2 個未滿 300 戶村里、合計 300 戶以上（與資料庫 pk_monthly_public 規則相同）
  function smallGroupPublishable(townId) {
    const town = state.townById.get(townId);
    if (!town) return false;
    const small = town.villages.filter((v) => v[2] < SMALL_HOUSEHOLDS);
    return small.length >= 2 && small.reduce((sum, v) => sum + v[2], 0) >= SMALL_HOUSEHOLDS;
  }

  function areaLabel(areaId) {
    if (idPattern.test(areaId)) {
      const v = state.villageById.get(areaId);
      return v ? `${v.county}${v.town}${v.name}` : '';
    }
    const town = state.townById.get(areaId);
    if (!town) return '';
    const n = town.villages.filter((v) => v[2] < SMALL_HOUSEHOLDS).length;
    return `${town.county}${town.name}・未滿 ${SMALL_HOUSEHOLDS} 戶的 ${n} 個村里合計`;
  }

  function drawMap() {
    const map = $('#village-map');
    const frame = $('#map-frame');
    map.replaceChildren();
    const features = (state.geoByCounty.get(state.county) || []).filter((f) => f.properties.village_id.startsWith(state.town));
    frame.hidden = !state.town || !features.length;
    if (frame.hidden) return;
    const town = state.townById.get(state.town);
    map.setAttribute('aria-label', `${town.county}${town.name}村里界圖`);
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    const visit = (coordinates) => {
      if (typeof coordinates[0] === 'number') {
        minLon = Math.min(minLon, coordinates[0]); maxLon = Math.max(maxLon, coordinates[0]);
        minLat = Math.min(minLat, coordinates[1]); maxLat = Math.max(maxLat, coordinates[1]);
        return;
      }
      coordinates.forEach(visit);
    };
    features.forEach((feature) => visit(feature.geometry.coordinates));
    // 經度依緯度縮放，避免地圖被壓扁
    const kx = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
    const pad = 14, width = 800, height = 650;
    const scale = Math.min((width - 2 * pad) / ((maxLon - minLon) * kx || 1e-6), (height - 2 * pad) / ((maxLat - minLat) || 1e-6));
    const drawnWidth = (maxLon - minLon) * kx * scale, drawnHeight = (maxLat - minLat) * scale;
    const offsetX = (width - drawnWidth) / 2, offsetY = (height - drawnHeight) / 2;
    const project = ([lon, lat]) => [offsetX + (lon - minLon) * kx * scale, offsetY + (maxLat - lat) * scale];
    const activeIds = new Set(state.active.map((v) => v.village_id));
    for (const feature of features) {
      const id = feature.properties.village_id;
      const info = state.villageById.get(id);
      if (!info) continue;
      const active = activeIds.has(id);
      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', makePolygonPath(feature.geometry, project));
      path.setAttribute('class', `village-shape${active ? ' is-active' : ''}${state.selected === id ? ' is-selected' : ''}`);
      path.dataset.areaId = id;
      const title = document.createElementNS(svgNS, 'title');
      title.textContent = active ? `${info.name}：選擇此村里` : `${info.name}：尚未開放`;
      path.append(title);
      if (active) {
        path.setAttribute('role', 'button');
        path.setAttribute('tabindex', '0');
        path.setAttribute('aria-label', `選擇${info.town}${info.name}`);
      } else {
        path.setAttribute('aria-disabled', 'true');
      }
      map.append(path);
    }
  }

  function renderPickers() {
    // 三層下拉選單：縣市 → 鄉鎮市區 → 村里。手機上會叫出系統原生選擇器，比點地圖好用。
    const list = $('#village-list');
    list.replaceChildren();
    const field = (labelText, id, options, value, disabled) => {
      const label = document.createElement('label');
      label.className = 'field';
      label.textContent = labelText;
      const select = document.createElement('select');
      select.id = id;
      select.append(makeOption('', disabled ? '—' : '請選擇'), ...options);
      select.value = value;
      select.disabled = disabled;
      label.append(select);
      list.append(label);
      return select;
    };
    const countySelect = field('縣市', 'county-select',
      state.counties.map((c) => makeOption(c.id, c.name)), state.county, false);
    const county = state.countyById.get(state.county);
    const townSelect = field('鄉鎮市區', 'town-select',
      county ? county.towns.map((t) => makeOption(t.id, t.name)) : [], state.town, !county);
    const villageSelect = field('村里', 'village-select',
      state.active.map((v) => makeOption(v.village_id, v.village)), state.selected || '', !state.town || !state.active.length);
    countySelect.addEventListener('change', () => chooseCounty(countySelect.value));
    townSelect.addEventListener('change', () => chooseTown(townSelect.value));
    villageSelect.addEventListener('change', () => { if (villageSelect.value) selectArea(villageSelect.value); });
  }

  function renderPoliceLink() {
    const holder = $('#police-link');
    holder.replaceChildren();
    const entry = POLICE_LINKS[state.county];
    if (!entry) {
      holder.textContent = '正式交通違規檢舉請使用各縣市警察局的檢舉系統；選了縣市後這裡會顯示連結。';
      return;
    }
    const link = document.createElement('a');
    link.href = entry[1];
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = entry[0];
    holder.append('正式交通違規檢舉請使用', link, '。');
  }

  function resetSelection() {
    state.selected = null;
    $('#report-section').hidden = true;
    setStatus('#selected-village', '');
    setStatus('#small-village-note', '');
  }

  async function chooseCounty(countyId) {
    state.county = state.countyById.has(countyId) ? countyId : '';
    state.town = '';
    state.active = [];
    resetSelection();
    renderPickers();
    renderPoliceLink();
    renderPublicRows();
    drawMap();
    $('#county-select').focus({ preventScroll: true });
    if (state.county) loadCountyMap(state.county).catch(() => {});
  }

  async function chooseTown(townId) {
    const town = state.townById.get(townId);
    state.town = town && town.id.startsWith(state.county) ? townId : '';
    state.active = [];
    resetSelection();
    renderPickers();
    drawMap();
    $('#town-select').focus({ preventScroll: true });
    if (!state.town) return;
    const requested = state.town;
    setStatus('#map-status', '載入開放中的村里……');
    try {
      const [active] = await Promise.all([loadActiveVillages(requested), loadCountyMap(state.county).catch(() => null)]);
      if (state.town !== requested) return;
      state.active = active;
      renderPickers();
      drawMap();
      $('#town-select').focus({ preventScroll: true });
      setStatus('#map-status', active.length
        ? `${town.name}目前開放 ${active.length} 個村里；從選單或地圖選擇。`
        : `${town.name}尚未開放收件。`);
    } catch {
      if (state.town === requested) setStatus('#map-status', '資料庫暫時無法連線；目前不能送出回報。');
    }
  }

  function selectArea(id) {
    const area = state.active.find((item) => item.village_id === id);
    const info = state.villageById.get(id);
    if (!area || !info) return;
    state.selected = id;
    $('#selected-village').textContent = `已選擇：${info.county}${info.town}${info.name}`;
    let note = '';
    if (info.households < SMALL_HOUSEHOLDS) {
      note = smallGroupPublishable(id.slice(0, 8))
        ? `這個村里未滿 ${SMALL_HOUSEHOLDS} 戶，公開時只會併入${info.town}其他小村里的合計，不會單獨列出。`
        : `這個村里未滿 ${SMALL_HOUSEHOLDS} 戶，且${info.town}只有這一個小村里，所以回報不會出現在公開摘要。`;
    }
    setStatus('#small-village-note', note);
    const select = $('#village-select');
    if (select && select.value !== id) select.value = id;
    $('#report-section').hidden = false;
    $('#village-map').querySelectorAll('.village-shape').forEach((path) => path.classList.toggle('is-selected', path.dataset.areaId === id));
    $('#report-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function validPublicRow(row) {
    return areaPattern.test(row.area_id || '') && /^\d{4}-(0[1-9]|1[0-2])-01$/.test(row.month || '') &&
      Number.isSafeInteger(row.reports) && row.reports >= 5 && areaLabel(row.area_id) !== '';
  }

  function renderPublicRows() {
    const holder = $('#public-records');
    holder.replaceChildren();
    const rows = [...state.publicRows.values()]
      .filter((row) => !state.county || row.area_id.startsWith(state.county))
      .sort((a, b) => b.month.localeCompare(a.month) || a.area_id.localeCompare(b.area_id));
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = state.county ? '這個縣市目前沒有符合公開門檻的資料。' : '目前沒有符合公開門檻的資料。';
      holder.append(empty);
      return;
    }
    for (const row of rows) {
      const article = document.createElement('article');
      article.className = 'record';
      const heading = document.createElement('h3');
      const [year, month] = row.month.split('-');
      heading.textContent = `${areaLabel(row.area_id)}・${year} 年 ${Number(month)} 月`;
      const count = document.createElement('p');
      count.textContent = `居民回報 ${row.reports} 筆`;
      article.append(heading, count);
      holder.append(article);
    }
  }

  async function loadSiteConfig() {
    const response = await fetch('../site.config.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('設定檔無法讀取');
    const config = await response.json();
    const url = new URL(config.supabaseUrl);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.supabase.co') || !config.supabaseAnonKey) throw new Error('服務設定不完整');
    state.supabaseUrl = url.origin;
    state.anonKey = config.supabaseAnonKey;
  }

  async function selectVillages(params) {
    const url = new URL('/rest/v1/pk_villages', state.supabaseUrl);
    url.search = new URLSearchParams(params);
    const response = await fetch(url, { headers: { apikey: state.anonKey, Authorization: `Bearer ${state.anonKey}` } });
    if (!response.ok) throw new Error('村里試辦資料尚未啟用');
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('村里資料格式不正確');
    return rows;
  }

  async function checkAnyOpen() {
    const rows = await selectVillages({ select: 'village_id', active: 'eq.true', limit: '1' });
    state.open = rows.length > 0;
  }

  async function loadActiveVillages(townId) {
    if (!townPattern.test(townId)) return [];
    if (state.activeByTown.has(townId)) return state.activeByTown.get(townId);
    const rows = await selectVillages({ select: 'village_id,village,active', active: 'eq.true', village_id: `like.${townId}*`, order: 'village_id.asc' });
    const active = rows.filter((row) => idPattern.test(row.village_id || '') && row.village_id.startsWith(townId) &&
      row.active === true && state.villageById.has(row.village_id))
      .map((row) => ({ village_id: row.village_id, village: state.villageById.get(row.village_id).name }));
    state.activeByTown.set(townId, active);
    return active;
  }

  async function loadAreas() {
    const response = await fetch('./data/areas.json', { cache: 'force-cache' });
    if (!response.ok) throw new Error('村里清單無法讀取');
    const data = await response.json();
    if (data.schema !== 1 || !Array.isArray(data.counties)) throw new Error('村里清單格式不正確');
    for (const county of data.counties) {
      if (!/^\d{5}$/.test(county.id || '') || typeof county.name !== 'string' || !Array.isArray(county.towns)) continue;
      const towns = [];
      for (const town of county.towns) {
        if (!townPattern.test(town.id || '') || !town.id.startsWith(county.id) || typeof town.name !== 'string' || !Array.isArray(town.villages)) continue;
        const villages = town.villages.filter((v) => Array.isArray(v) && idPattern.test(v[0] || '') && v[0].startsWith(town.id) &&
          typeof v[1] === 'string' && Number.isSafeInteger(v[2]));
        const entry = { id: town.id, name: town.name, county: county.name, villages };
        towns.push(entry);
        state.townById.set(town.id, entry);
        for (const [id, name, households] of villages) state.villageById.set(id, { name, households, town: town.name, county: county.name });
      }
      const entry = { id: county.id, name: county.name, towns };
      state.counties.push(entry);
      state.countyById.set(county.id, entry);
    }
  }

  async function loadCountyMap(countyId) {
    if (state.geoByCounty.has(countyId)) return state.geoByCounty.get(countyId);
    const response = await fetch(`./data/villages/${countyId}.geojson`, { cache: 'force-cache' });
    if (!response.ok) throw new Error('村里界檔無法讀取');
    const geojson = await response.json();
    if (geojson.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) throw new Error('村里界檔格式不正確');
    const features = geojson.features.filter((feature) => idPattern.test(feature.properties?.village_id || '') &&
      feature.properties.village_id.startsWith(countyId) && ['Polygon', 'MultiPolygon'].includes(feature.geometry?.type));
    state.geoByCounty.set(countyId, features);
    if (countyId === state.county) drawMap();
    return features;
  }

  async function loadPublicData() {
    const response = await fetch('./data/public.json', { cache: 'no-cache' });
    if (!response.ok) return;
    const data = await response.json();
    if (data.schemaVersion !== 3 || !Array.isArray(data.records)) return;
    for (const row of data.records) if (validPublicRow(row)) state.publicRows.set(`${row.area_id}:${row.month}`, row);
    if (data.generatedAt) {
      const date = new Date(data.generatedAt);
      if (!Number.isNaN(date.valueOf())) $('#public-updated').textContent = `更新於 ${new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeZone: 'Asia/Taipei' }).format(date)}`;
    }
  }

  function todayString() {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function makeTrackCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    let binary = '';
    bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  async function sha256Hex(value) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  }

  async function postgrest(path, options = {}) {
    const response = await fetch(new URL(path, state.supabaseUrl), {
      ...options,
      headers: {
        apikey: state.anonKey,
        Authorization: `Bearer ${state.anonKey}`,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    if (!response.ok) {
      if (response.status === 404) throw new Error('資料庫尚未完成設定，請稍後再試。');
      if (response.status === 429) throw new Error('送出次數已達限制，請稍後再試。');
      // 資料庫端的檢查（頻率限制、回訪期限、未開放的里）會以「代碼: 說明」回傳，只顯示固定格式的說明文字
      const body = await response.json().catch(() => null);
      const match = /^(?:invalid_submission|rate_limited): (.{1,80})$/.exec(String(body?.message || ''));
      if (match) throw new Error(match[1]);
      throw new Error('送出失敗，請檢查網路後再試。');
    }
  }

  function connectForms() {
    const today = todayString();
    const dateInput = $('#report-form [name="seen_date"]');
    const [year, month, day] = today.split('-').map(Number);
    const min = new Date(Date.UTC(year, month - 1, day - 14)).toISOString().slice(0, 10);
    dateInput.max = today;
    dateInput.min = min;

    const reportedRadios = [...document.querySelectorAll('[name="reported_110"]')];
    const outcome = $('#police-outcome');
    const notReportedOption = outcome.querySelector('option[value="not_reported"]');
    notReportedOption.disabled = true;
    reportedRadios.forEach((radio) => radio.addEventListener('change', () => {
      const notReported = radio.checked && radio.value === 'no';
      notReportedOption.disabled = !notReported;
      outcome.value = notReported ? 'not_reported' : (outcome.value === 'not_reported' ? '' : outcome.value);
      outcome.disabled = notReported;
      outcome.required = !notReported;
    }));

    $('#report-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = new FormData(form);
      if (values.get('website')) return;
      if (!state.selected) { setStatus('#report-status', '請先選擇開放中的村里。'); return; }
      if (values.get('reported_110') === 'no') values.set('police_outcome', 'not_reported');
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      setStatus('#report-status', '正在送出匿名回報……');
      try {
        const code = makeTrackCode();
        const trackHash = await sha256Hex(code);
        await postgrest('/rest/v1/pk_reports', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            village_id: state.selected,
            issue: values.get('issue'),
            seen_date: values.get('seen_date'),
            time_slot: values.get('time_slot'),
            reported_110: values.get('reported_110'),
            police_outcome: values.get('police_outcome'),
            track_hash: trackHash
          })
        });
        form.reset();
        $('#police-outcome').disabled = false;
        $('#police-outcome').required = true;
        notReportedOption.disabled = true;
        $('#track-code').textContent = code;
        $('#track-result').hidden = false;
        $('#track-result').scrollIntoView({ behavior: 'smooth', block: 'center' });
        setStatus('#report-status', '回報已收到。請保存追蹤碼；這組碼不會再次顯示。');
      } catch (error) {
        setStatus('#report-status', error.message || '送出失敗，請稍後再試。');
      } finally {
        button.disabled = false;
      }
    });

    $('#copy-track').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('#track-code').textContent);
        setStatus('#copy-status', '已複製追蹤碼。');
      } catch {
        setStatus('#copy-status', '無法自動複製，請長按或選取追蹤碼。');
      }
    });

    $('#follow-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = new FormData(form);
      const code = String(values.get('track_code') || '').trim();
      if (!/^[A-Za-z0-9_-]{43}$/.test(code)) { setStatus('#follow-status', '追蹤碼格式不正確。'); return; }
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      setStatus('#follow-status', '正在送出回訪……');
      try {
        await postgrest('/rest/v1/rpc/pk_submit_followup', {
          method: 'POST',
          body: JSON.stringify({ p_track_code: code, p_state: values.get('state') })
        });
        form.reset();
        setStatus('#follow-status', '回訪已收到，謝謝補充。');
      } catch (error) {
        setStatus('#follow-status', error.message || '送出失敗，請稍後再試。');
      } finally {
        button.disabled = false;
      }
    });
  }

  function connectMap() {
    $('#village-map').addEventListener('click', (event) => {
      const path = event.target.closest('.village-shape.is-active');
      if (path) selectArea(path.dataset.areaId);
    });
    $('#village-map').addEventListener('keydown', (event) => {
      const path = event.target.closest('.village-shape.is-active');
      if (path && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        selectArea(path.dataset.areaId);
      }
    });
  }

  async function start() {
    connectMap();
    renderPoliceLink();
    try {
      await loadAreas();
    } catch {
      setStatus('#map-status', '村里清單暫時無法載入。');
      return;
    }
    renderPickers();
    await loadPublicData().catch(() => {});
    renderPublicRows();
    try {
      await loadSiteConfig();
      await checkAnyOpen();
      if (state.open) {
        setStatus('#map-status', '先選縣市和鄉鎮市區，再選村里。');
        connectForms();
      } else {
        setStatus('#map-status', '試辦尚未開放收件，目前不能送出回報。');
      }
    } catch {
      setStatus('#map-status', '資料庫尚未設定或暫時無法連線；目前不能送出回報。');
    }
  }

  start();
})();
