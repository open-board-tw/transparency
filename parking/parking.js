(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const svgNS = 'http://www.w3.org/2000/svg';
  const idPattern = /^\d{11}$/;
  const state = { areas: [], selected: null, supabaseUrl: '', anonKey: '', publicRows: new Map() };
  function setStatus(selector, message) {
    const node = $(selector);
    if (node) node.textContent = message;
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

  function drawMap(geojson) {
    const map = $('#village-map');
    const features = geojson.features;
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
    const pad = 14, width = 800, height = 650;
    const scale = Math.min((width - 2 * pad) / (maxLon - minLon), (height - 2 * pad) / (maxLat - minLat));
    const drawnWidth = (maxLon - minLon) * scale, drawnHeight = (maxLat - minLat) * scale;
    const offsetX = (width - drawnWidth) / 2, offsetY = (height - drawnHeight) / 2;
    const project = ([lon, lat]) => [offsetX + (lon - minLon) * scale, offsetY + (maxLat - lat) * scale];
    map.replaceChildren();
    for (const feature of features) {
      const id = feature.properties?.village_id;
      if (!idPattern.test(id || '') || typeof feature.properties.village !== 'string') continue;
      const active = state.areas.find((area) => area.village_id === id);
      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', makePolygonPath(feature.geometry, project));
      path.setAttribute('class', `village-shape${active ? ' is-active' : ''}`);
      path.dataset.areaId = id;
      const title = document.createElementNS(svgNS, 'title');
      title.textContent = active ? `${active.town}${active.village}：選擇此里` : `${feature.properties.town || ''}${feature.properties.village}：尚未開放`;
      path.append(title);
      if (active) {
        path.setAttribute('role', 'button');
        path.setAttribute('tabindex', '0');
        path.setAttribute('aria-label', `選擇${active.town}${active.village}`);
      } else {
        path.setAttribute('aria-disabled', 'true');
      }
      map.append(path);
    }
  }

  function renderVillageButtons() {
    // 開放的里可能有上百個：用依行政區分組的下拉選單，手機上會叫出系統原生的選擇器，比點地圖或一長排按鈕好用。
    const list = $('#village-list');
    list.replaceChildren();
    if (!state.areas.length) return;
    const label = document.createElement('label');
    label.className = 'field';
    label.textContent = '發生在哪個里';
    const select = document.createElement('select');
    select.id = 'village-select';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '請選擇';
    select.append(placeholder);
    const towns = new Map();
    for (const area of state.areas) {
      if (!towns.has(area.town)) towns.set(area.town, []);
      towns.get(area.town).push(area);
    }
    for (const [town, areas] of [...towns.entries()].sort((x, y) => x[0].localeCompare(y[0], 'zh-Hant'))) {
      const group = document.createElement('optgroup');
      group.label = town;
      for (const area of areas.sort((x, y) => x.village.localeCompare(y.village, 'zh-Hant'))) {
        const option = document.createElement('option');
        option.value = area.village_id;
        option.textContent = area.village;
        option.selected = state.selected === area.village_id;
        group.append(option);
      }
      select.append(group);
    }
    select.addEventListener('change', () => { if (select.value) selectArea(select.value); });
    label.append(select);
    list.append(label);
  }

  function selectArea(id) {
    const area = state.areas.find((item) => item.village_id === id);
    if (!area) return;
    state.selected = id;
    $('#selected-village').textContent = `已選擇：${area.town}${area.village}`;
    const select = $('#village-select');
    if (select && select.value !== id) select.value = id;
    $('#report-section').hidden = false;
    $('#village-map').querySelectorAll('.village-shape').forEach((path) => path.classList.toggle('is-selected', path.dataset.areaId === id));
    $('#report-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function validPublicRow(row) {
    return idPattern.test(row.village_id || '') && /^\d{4}-(0[1-9]|1[0-2])-01$/.test(row.month || '') &&
      Number.isSafeInteger(row.reports) && row.reports >= 5;
  }

  function renderPublicRows() {
    const holder = $('#public-records');
    holder.replaceChildren();
    if (!state.publicRows.size) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = '目前沒有符合公開門檻的資料。';
      holder.append(empty);
      return;
    }
    const names = new Map((window.parkingVillageFeatures || []).map((feature) => [feature.properties.village_id, `${feature.properties.town || ''}${feature.properties.village}`]));
    const rows = [...state.publicRows.values()].sort((a, b) =>
      b.month.localeCompare(a.month) || (names.get(a.village_id) || '').localeCompare(names.get(b.village_id) || '', 'zh-Hant'));
    for (const row of rows) {
      const article = document.createElement('article');
      article.className = 'record';
      const heading = document.createElement('h3');
      const [year, month] = row.month.split('-');
      heading.textContent = `${names.get(row.village_id) || '未知的里'}・${year} 年 ${Number(month)} 月`;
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

  async function loadActiveAreas() {
    const url = new URL('/rest/v1/pk_villages', state.supabaseUrl);
    url.search = new URLSearchParams({ select: 'village_id,town,village,active', active: 'eq.true', order: 'village_id.asc' });
    const response = await fetch(url, { headers: { apikey: state.anonKey, Authorization: `Bearer ${state.anonKey}` } });
    if (!response.ok) throw new Error('里級試辦資料尚未啟用');
    const rows = await response.json();
    state.areas = rows.filter((row) => idPattern.test(row.village_id || '') && row.active === true && typeof row.village === 'string' && typeof row.town === 'string');
  }

  async function loadPublicData() {
    const response = await fetch('./data/public.json', { cache: 'no-cache' });
    if (!response.ok) return;
    const data = await response.json();
    if (data.schemaVersion !== 2 || !Array.isArray(data.records)) return;
    for (const row of data.records) if (validPublicRow(row)) state.publicRows.set(`${row.village_id}:${row.month}`, row);
    if (data.generatedAt) {
      const date = new Date(data.generatedAt);
      if (!Number.isNaN(date.valueOf())) $('#public-updated').textContent = `更新於 ${new Intl.DateTimeFormat('zh-TW', { dateStyle: 'medium', timeZone: 'Asia/Taipei' }).format(date)}`;
    }
  }

  async function loadMap() {
    const response = await fetch('./data/villages.geojson', { cache: 'force-cache' });
    if (!response.ok) throw new Error('里界檔無法讀取');
    const geojson = await response.json();
    if (geojson.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) throw new Error('里界檔格式不正確');
    window.parkingVillageFeatures = geojson.features.filter((feature) =>
      idPattern.test(feature.properties?.village_id || '') && typeof feature.properties?.village === 'string');
    drawMap({ ...geojson, features: window.parkingVillageFeatures });
    renderVillageButtons();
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
      if (!state.selected) { setStatus('#report-status', '請先選擇已啟用的里。'); return; }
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
    try {
      await loadMap();
    } catch {
      setStatus('#map-status', '里界圖暫時無法載入。');
      return;
    }
    try {
      await Promise.all([loadSiteConfig(), loadPublicData()]);
      await loadActiveAreas();
      drawMap({ type: 'FeatureCollection', features: window.parkingVillageFeatures });
      renderVillageButtons();
      renderPublicRows();
      if (state.areas.length) {
        setStatus('#map-status', `目前開放 ${state.areas.length} 個里；從選單或地圖選里開始回報。`);
        connectForms();
      } else {
        setStatus('#map-status', '試辦里尚未啟用，目前不能送出回報。');
      }
    } catch {
      setStatus('#map-status', '資料庫尚未設定或暫時無法連線；目前不能送出回報。');
      renderPublicRows();
    }
  }

  start();
})();
