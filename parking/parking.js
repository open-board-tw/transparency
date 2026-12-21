(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const svgNS = 'http://www.w3.org/2000/svg';
  const idPattern = /^\d{11}$/;
  const townPattern = /^\d{8}$/;
  const areaPattern = /^\d{8}(?:\d{3})?$/;
  const trackCodePattern = /^[A-Za-z0-9_-]{43}$/;
  const SMALL_HOUSEHOLDS = 300;
  const LOCAL_STORAGE_KEY = 'pk_local_cases_v1';

  const ISSUE_LABELS = Object.freeze({
    red_line: '紅線停車',
    home_object: '住家物品佔用道路',
    space_hogging: '長期佔用停車空間',
    other_obstruction: '其他道路障礙'
  });

  const FOLLOWUP_STATE_LABELS = Object.freeze({
    still_there: '還在（未見改善）',
    sometimes: '偶爾還會出現',
    gone: '目前沒看到了（已改善）'
  });

  const PULSE_LABELS = Object.freeze({
    quiet: { badge: '累積中', text: '近 30 天的已審核回報還不夠多（達 5 筆、跨 3 天、3 位不同鄰居才會亮燈）。' },
    emerging: { badge: '🟡 已有數起鄰居回報', text: '近 30 天已有數起不同來源的鄰居回報；累積達 5 筆且跨 3 日將納入正式月報。' },
    active: { badge: '🟠 近期多起鄰居回報（5+ 筆）', text: '近 30 天已累積多起不同鄰居的已審核回報；正式月報另依月份結算，月底後 30 天才公開。' },
    persistent: { badge: '🔴 持續高頻回報（10+ 筆）', text: '近 30 天持續累積多起鄰居回報，建議將匿名摘要提供給里長或地方代表關注。' }
  });

  const TREND_LABELS = Object.freeze({
    collecting: '鄰居後續追蹤資料持續收集中（達 3 筆以上回訪將顯示趨勢）',
    mostly_still_there: '鄰居多數回訪反映：現場狀況仍持續存在',
    mixed: '鄰居回訪反映：現場偶爾仍會出現',
    mostly_gone: '鄰居多數回訪反映：目前較少看到了（有改善跡象）'
  });

  const TRIAGE_GUIDES = Object.freeze({
    red_line: {
      channel: '建議管道：一般路邊紅線停車（車已熄火／無人）依現行法規無法線上拍照檢舉，請撥 110，或改用警政署「110 視訊報案 App」切換「無聲報案（純文字模式）」（免開鏡頭、免開口、自動帶 GPS，送出即可離開）。',
      template: (place) => `${place}[路名或附近顯著地標]前有車輛紅線停車影響通行，請派員到場協助排除，謝謝。`
    },
    double_intersection: {
      channel: '建議管道：併排停車、路口十公尺、消防栓或人行道妨礙通行，可即時透過「110 視訊報案 App（無聲報案純文字模式）」請警方到場，或依道交條例第 7 條之 1 備妥佐證至下方縣市警察局系統線上檢舉。',
      template: (place) => `${place}[路名或附近顯著地標]有車輛於路口／人行道／併排停放阻礙通行與視線，請派員協助處理，謝謝。`
    },
    home_object: {
      channel: '建議管道：店家或住家以花盆、三角錐、雜物長期佔用道路，建議優先使用各縣市 1999 市民專線或線上陳情系統（可取得正式案號追蹤，免現場衝突）；若即時阻斷車道請透過 110 無聲報案。',
      template: (place) => `${place}[路名或附近顯著地標]旁道路遭放置固定雜物／障礙物佔用路面影響通行，請相關單位協助查察清除並提供案號追蹤，謝謝。`
    },
    space_hogging: {
      channel: '建議管道：長期佔用公共停車空間或疑似無牌廢棄車輛，建議透過各縣市 1999 線上陳情或環保局／停管單位通報（可留存案號追蹤），並可於本頁留存匿名追蹤紀錄。',
      template: (place) => `${place}[路名或附近顯著地標]周邊公共空間長期遭佔用／停放疑似久置車輛，請權責單位派員查察處理，謝謝。`
    },
    other_obstruction: {
      channel: '建議管道：有即時交通安全疑慮請優先使用 110（或「110 視訊報案 App」無聲純文字模式）；屬長期環境或道路障礙可透過各縣市 1999 線上陳情。',
      template: (place) => `${place}[路名或附近顯著地標]有道路障礙影響行人與車輛通行安全，請派員協助了解與處理，謝謝。`
    }
  });

  // 各縣市警察局交通違規檢舉入口（2026-12-11 依警政署保二總隊與花蓮縣警察局的官方連結表逐一開啟確認；
  // 2026-12-13 校正：雲林縣原舊網域 www.ylhpb.gov.tw DNS 失效，已改為官方現行檢舉系統 https://trv.ylhpb.gov.tw/；
  // 2026-12-20：南投縣警察局檢舉網站在台灣的 Chrome 出現憑證錯誤（NET::ERR_CERT_AUTHORITY_INVALID），負責人決定暫不放連結，改列在 POLICE_NO_LINK）
  // 2026-12-21：高雄改連交通違規檢舉聲明頁（WO-1242 台灣實測）
  const POLICE_LINKS = Object.freeze({
    '63000': ['臺北市政府警察局交通違規檢舉系統', 'https://prsweb.tcpd.gov.tw/'],
    '65000': ['新北市政府警察局交通違規檢舉系統', 'https://tvrs.ntpd.gov.tw/Home/Report'],
    '68000': ['桃園市政府警察局交通違規檢舉專區', 'https://tvrweb.typd.gov.tw:3444/'],
    '66000': ['臺中市政府警察局民眾檢舉網站', 'https://tvrweb.police.taichung.gov.tw/'],
    '67000': ['臺南市政府警察局交通檢舉信箱', 'https://www.tnpd.gov.tw/TrafficMailbox/Index/b591d651-e97c-70ae-1e46-b8b0a7d23064'],
    '64000': ['高雄市政府警察局警政信箱（交通違規檢舉聲明）', 'https://policemail.kcg.gov.tw/Statement.aspx'],
    '10017': ['基隆市警察局交通違規檢舉專區', 'https://tptv.klg.gov.tw/reportcase/index.aspx'],
    '10018': ['新竹市警察局交通違規檢舉專區', 'https://tra2.hccp.gov.tw/new/'],
    '10004': ['新竹縣政府警察局民眾檢舉交通違規系統', 'https://traffic.hchpb.gov.tw/'],
    '10005': ['苗栗縣警察局交通違規檢舉專區', 'https://trv.mpb.gov.tw/'],
    '10007': ['彰化縣警察局交通違規檢舉', 'https://traffic.chpb.gov.tw/ViolatePetition/C005400'],
    '10009': ['雲林縣警察局交通違規檢舉專區', 'https://trv.ylhpb.gov.tw/'],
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

  // 檢舉網站暫時無法安全開啟的縣市：只顯示文字，不放連結，避免居民習慣點過瀏覽器的安全警告。
  const POLICE_NO_LINK = Object.freeze({
    '10008': '南投縣：違規當下請撥 110，或洽南投縣政府警察局辦理交通違規檢舉。'
  });

  const state = {
    counties: [], countyById: new Map(), townById: new Map(), villageById: new Map(),
    activeByTown: new Map(), pulseByTown: new Map(), geoByCounty: new Map(),
    county: '', town: '', selected: null, active: [],
    open: false, supabaseUrl: '', anonKey: '', publicRows: new Map(),
    lastTrackCode: ''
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

  function safeReadLocalCases() {
    try {
      if (typeof localStorage === 'undefined') return [];
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => item && trackCodePattern.test(item.code || '')).slice(0, 20);
    } catch {
      return [];
    }
  }

  function safeWriteLocalCases(items) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(items.slice(0, 20)));
    } catch {
      // Ignore storage quota or private mode errors
    }
  }

  function addLocalCase(entry) {
    const list = safeReadLocalCases().filter((item) => item.code !== entry.code);
    list.unshift(entry);
    safeWriteLocalCases(list);
    renderLocalCases();
  }

  function updateLocalCase(code, patch) {
    const list = safeReadLocalCases();
    let changed = false;
    const next = list.map((item) => {
      if (item.code !== code) return item;
      changed = true;
      return { ...item, ...patch };
    });
    if (changed) {
      safeWriteLocalCases(next);
      renderLocalCases();
    }
  }

  function clearLocalCases() {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(LOCAL_STORAGE_KEY);
    } catch {
      // Ignore
    }
    renderLocalCases();
  }

  function daysBetweenIso(fromIso, toIso) {
    const a = Date.parse(`${fromIso}T00:00:00Z`);
    const b = Date.parse(`${toIso}T00:00:00Z`);
    if (Number.isNaN(a) || Number.isNaN(b)) return 0;
    return Math.floor((b - a) / 86400000);
  }

  async function copyText(text, statusSelector, okMessage) {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(statusSelector, okMessage);
    } catch {
      setStatus(statusSelector, '無法自動複製，請手動選取文字複製。');
    }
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

  function currentPlacePrefix() {
    if (state.selected && state.villageById.has(state.selected)) {
      const v = state.villageById.get(state.selected);
      return `${v.county}${v.town}${v.name}`;
    }
    if (state.town && state.townById.has(state.town)) {
      const t = state.townById.get(state.town);
      return `${t.county}${t.name}`;
    }
    if (state.county && state.countyById.has(state.county)) {
      return state.countyById.get(state.county).name;
    }
    return '[縣市鄉鎮村里]';
  }

  function renderTriage() {
    const select = $('#triage-type');
    const key = (select && TRIAGE_GUIDES[select.value]) ? select.value : 'red_line';
    const guide = TRIAGE_GUIDES[key];
    const channelNode = $('#triage-channel');
    const templateNode = $('#triage-template');
    if (channelNode) channelNode.textContent = guide.channel;
    if (templateNode) templateNode.textContent = guide.template(currentPlacePrefix());
  }

  function connectTriage() {
    const select = $('#triage-type');
    if (select) select.addEventListener('change', renderTriage);
    const copyBtn = $('#copy-triage-text');
    if (copyBtn) {
      copyBtn.addEventListener('click', () => {
        const text = $('#triage-template')?.textContent || '';
        if (text) copyText(text, '#triage-copy-status', '已複製報案文字，可直接貼進 110 無聲報案或 1999。');
      });
    }
    renderTriage();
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
      title.textContent = active ? `${info.name}：選擇此村里` : `${info.name}：目前暫停收件`;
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
    if (!holder) return;
    holder.replaceChildren();
    if (POLICE_NO_LINK[state.county]) {
      holder.textContent = POLICE_NO_LINK[state.county];
      return;
    }
    const entry = POLICE_LINKS[state.county];
    if (!entry) {
      holder.textContent = '符合道交條例第 7 條之 1 之正式交通違規檢舉請使用各縣市警察局的檢舉系統；選了縣市後這裡會顯示連結。';
      return;
    }
    const link = document.createElement('a');
    link.href = entry[1];
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = entry[0];
    holder.append('符合道交條例第 7 條之 1 之正式交通違規檢舉請使用', link, '。');
  }

  function buildPulseSummaryText(townName, rows) {
    if (!rows.length) return '';
    const lines = [`【社區道路通行居民匿名回報近期動態｜${townName}】`];
    for (const row of rows) {
      const label = areaLabel(row.area_id) || row.area_id;
      const tier = PULSE_LABELS[row.pulse_tier]?.badge || row.pulse_tier;
      const parts = [`- ${label}：${tier}`];
      if (row.top_issue && ISSUE_LABELS[row.top_issue]) parts.push(`主要類型為「${ISSUE_LABELS[row.top_issue]}」`);
      if (row.followup_trend && row.followup_trend !== 'collecting' && TREND_LABELS[row.followup_trend]) {
        parts.push(TREND_LABELS[row.followup_trend]);
      }
      lines.push(parts.join('；'));
    }
    lines.push('（資料為近 30 天跨多來源匿名彙整之粗粒度燈號，不含門牌、車牌或個資，僅供社區與地方代表了解居民反映情形，不代表違規認定或里別排名。）');
    return lines.join('\n');
  }

  function renderPulsePanel() {
    const panel = $('#pulse-panel');
    const cards = $('#pulse-cards');
    const title = $('#pulse-title');
    const copyBtn = $('#copy-pulse-summary');
    if (!panel || !cards) return;
    if (!state.town) {
      panel.hidden = true;
      return;
    }
    const town = state.townById.get(state.town);
    const rows = state.pulseByTown.get(state.town) || [];
    const selectedAreaId = state.selected
      ? ((state.villageById.get(state.selected)?.households || 0) < SMALL_HOUSEHOLDS ? state.selected.slice(0, 8) : state.selected)
      : '';
    const filtered = selectedAreaId ? rows.filter((r) => r.area_id === selectedAreaId) : rows;

    panel.hidden = false;
    if (title) {
      title.textContent = selectedAreaId
        ? `${areaLabel(selectedAreaId) || town.name}・鄰居近期動態`
        : `${town.county}${town.name}・各村里鄰居近期動態`;
    }
    cards.replaceChildren();
    setStatus('#pulse-copy-status', '');

    if (!filtered.length) {
      if (copyBtn) copyBtn.hidden = true;
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = selectedAreaId
        ? '此村里近 30 天尚無多筆不同來源的已審核鄰居回報；送出回報並通過審核後，累積 5 筆、跨 3 天、3 位不同鄰居就會在這裡亮燈。'
        : '此鄉鎮市區近 30 天尚無達亮燈門檻的村里動態（需同村里近 30 天至少 5 筆、跨 3 天、3 位不同鄰居的已審核回報）。';
      cards.append(p);
      return;
    }

    if (copyBtn) {
      copyBtn.hidden = false;
      copyBtn.dataset.summaryText = buildPulseSummaryText(`${town.county}${town.name}`, filtered);
    }

    for (const row of filtered) {
      const card = document.createElement('article');
      const tierKey = PULSE_LABELS[row.pulse_tier] ? row.pulse_tier : 'emerging';
      card.className = `pulse-card tier-${tierKey}`;
      const head = document.createElement('div');
      head.className = 'pulse-card-head';
      const h = document.createElement('strong');
      h.textContent = areaLabel(row.area_id) || row.area_id;
      const badge = document.createElement('span');
      badge.className = 'pulse-badge';
      badge.textContent = PULSE_LABELS[tierKey].badge;
      head.append(h, badge);

      const desc = document.createElement('p');
      desc.className = 'pulse-meta';
      const details = [PULSE_LABELS[tierKey].text];
      if (row.top_issue && ISSUE_LABELS[row.top_issue]) {
        details.push(`近期多數反映類型：${ISSUE_LABELS[row.top_issue]}。`);
      }
      if (row.followup_trend && TREND_LABELS[row.followup_trend]) {
        details.push(`${TREND_LABELS[row.followup_trend]}。`);
      }
      desc.textContent = details.join(' ');
      card.append(head, desc);
      cards.append(card);
    }
  }

  async function loadTownPulse(townId) {
    if (!townPattern.test(townId) || !state.supabaseUrl || !state.anonKey) return [];
    if (state.pulseByTown.has(townId)) return state.pulseByTown.get(townId);
    try {
      const response = await fetch(new URL('/rest/v1/rpc/pk_village_pulse', state.supabaseUrl), {
        method: 'POST',
        headers: {
          apikey: state.anonKey,
          Authorization: `Bearer ${state.anonKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ p_town_id: townId })
      });
      if (!response.ok) return [];
      const rows = await response.json();
      const valid = Array.isArray(rows)
        ? rows.filter((r) => r && areaPattern.test(r.area_id || '') && Boolean(PULSE_LABELS[r.pulse_tier]))
        : [];
      state.pulseByTown.set(townId, valid);
      return valid;
    } catch {
      return [];
    }
  }

  function resetSelection() {
    state.selected = null;
    $('#report-section').hidden = true;
    setStatus('#selected-village', '');
    setStatus('#small-village-note', '');
    renderTriage();
  }

  async function chooseCounty(countyId) {
    state.county = state.countyById.has(countyId) ? countyId : '';
    state.town = '';
    state.active = [];
    resetSelection();
    renderPickers();
    renderPoliceLink();
    renderPulsePanel();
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
    renderPulsePanel();
    drawMap();
    $('#town-select').focus({ preventScroll: true });
    if (!state.town) return;
    const requested = state.town;
    setStatus('#map-status', '載入開放中的村里與鄰居近期動態……');
    try {
      const [active] = await Promise.all([
        loadActiveVillages(requested),
        loadTownPulse(requested),
        loadCountyMap(state.county).catch(() => null)
      ]);
      if (state.town !== requested) return;
      state.active = active;
      renderPickers();
      renderPulsePanel();
      drawMap();
      $('#town-select').focus({ preventScroll: true });
      setStatus('#map-status', active.length
        ? `${town.name}目前開放 ${active.length} 個村里；從選單或地圖選擇。`
        : `${town.name}目前暫停收件。`);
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
        ? `這個村里未滿 ${SMALL_HOUSEHOLDS} 戶，公開與動態燈號會併入${info.town}其他小村里的合計，不會單獨列出。`
        : `這個村里未滿 ${SMALL_HOUSEHOLDS} 戶，且${info.town}只有這一個小村里，所以回報不會出現在公開摘要或動態燈號。`;
    }
    setStatus('#small-village-note', note);
    const select = $('#village-select');
    if (select && select.value !== id) select.value = id;
    renderTriage();
    renderPulsePanel();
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
      const infoWrap = document.createElement('div');
      const heading = document.createElement('h3');
      const [year, month] = row.month.split('-');
      const label = areaLabel(row.area_id);
      heading.textContent = `${label}・${year} 年 ${Number(month)} 月`;
      const count = document.createElement('p');
      count.textContent = `居民回報 ${row.reports} 筆`;
      infoWrap.append(heading, count);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'button small-btn';
      btn.textContent = '複製匿名摘要';
      btn.addEventListener('click', () => {
        const text = `【黃牌接力板・違停通報後追蹤月報摘要】${label} 於 ${year} 年 ${Number(month)} 月共彙整居民匿名回報 ${row.reports} 筆（達至少 5 筆且跨 3 日門檻，月底後 30 天公開；本資料為居民回報摘要，不是違規認定或里別排名）。`;
        copyText(text, '#public-copy-status', `已複製 ${label} 月報摘要。`);
      });

      article.append(infoWrap, btn);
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
    if (!response.ok) throw new Error('村里資料庫暫時無法連線');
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
    const text = typeof response.text === 'function' ? await response.text() : '';
    if (!text) return null;
    try { return JSON.parse(text); } catch { return null; }
  }

  function renderLocalCases() {
    const box = $('#local-cases-box');
    const listEl = $('#local-cases-list');
    const clearBtn = $('#clear-local-cases');
    if (!box || !listEl) return;
    const cases = safeReadLocalCases();
    box.hidden = !cases.length;
    if (clearBtn) clearBtn.hidden = !cases.length;
    listEl.replaceChildren();
    const today = todayString();

    for (const item of cases) {
      const row = document.createElement('div');
      row.className = 'local-case-item';

      const meta = document.createElement('div');
      meta.className = 'local-case-meta';
      const title = document.createElement('strong');
      title.textContent = `${item.villageLabel || '已記錄村里'}・${ISSUE_LABELS[item.issue] || '回報案件'}`;

      const tag = document.createElement('span');
      const ageDays = daysBetweenIso(item.createdDate || today, today);
      const rounds = Number(item.followupCount || 0);
      if (rounds >= 4 || ageDays > 90) {
        tag.className = 'local-case-tag';
        tag.textContent = rounds >= 4 ? '已完成 4 輪追蹤' : '已逾 90 天追蹤期';
      } else if (ageDays >= 5) {
        tag.className = 'local-case-tag is-ready';
        tag.textContent = `可追蹤回訪（${rounds}/4 輪）`;
      } else {
        tag.className = 'local-case-tag';
        tag.textContent = `${Math.max(1, 5 - ageDays)} 天後可回訪`;
      }

      const sub = document.createElement('span');
      sub.className = 'local-case-sub';
      sub.textContent = `回報日 ${item.createdDate || '—'}・目擊日 ${item.seenDate || '—'}`;
      meta.append(title, tag, sub);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'button small-btn';
      btn.textContent = '查進度／回訪';
      btn.addEventListener('click', () => {
        const input = $('#follow-track-input');
        if (input) input.value = item.code;
        checkCaseStatus(item.code);
      });

      row.append(meta, btn);
      listEl.append(row);
    }
  }

  function renderCaseStatusCard(data) {
    const card = $('#case-status-card');
    if (!card) return;
    card.replaceChildren();
    card.hidden = false;

    const heading = document.createElement('h3');
    const villageName = areaLabel(data.village_id || data.area_id || '') || '你的申報案件';
    heading.textContent = `${villageName}・案件追蹤進度`;

    const steps = document.createElement('ol');
    steps.className = 'case-steps';
    const addStep = (label, statusClass) => {
      const li = document.createElement('li');
      li.className = `case-step ${statusClass}`;
      li.textContent = label;
      steps.append(li);
    };

    addStep(`1. 已匿名收件（${data.seen_month || '近期'}）`, 'is-done');
    if (data.case_status === 'approved') {
      addStep('2. 已審核納入村里彙整', 'is-done');
    } else if (data.case_status === 'rejected') {
      addStep('2. 未納入（未通過審核）', '');
    } else {
      addStep('2. 審核中（待志工確認）', 'is-active');
    }

    const pulseInfo = PULSE_LABELS[data.area_pulse_tier] || PULSE_LABELS.quiet;
    addStep(`3. 鄰居動態：${pulseInfo.badge}`, data.area_pulse_tier && data.area_pulse_tier !== 'quiet' ? 'is-done' : 'is-active');

    const fuCount = Number(data.followup_count || 0);
    const maxFu = Number(data.max_followups || 4);
    addStep(`4. 持續追蹤（${fuCount}/${maxFu} 輪）`, fuCount > 0 ? 'is-done' : (data.next_followup_eligible === 'ready' ? 'is-active' : ''));

    const resonance = document.createElement('div');
    resonance.className = 'case-resonance';
    const p1 = document.createElement('p');
    p1.textContent = `同村里鄰居動態：${pulseInfo.text}`;
    const p2 = document.createElement('p');
    p2.textContent = `鄰居改善趨勢：${TREND_LABELS[data.area_followup_trend] || TREND_LABELS.collecting}。`;

    const p3 = document.createElement('p');
    let nextText = '';
    if (data.next_followup_eligible === 'ready') {
      nextText = '你的案件現在可以直接在下方選擇現場狀況，送出下一輪追蹤回訪！';
    } else if (data.next_followup_eligible === 'wait_initial') {
      nextText = `再過約 ${data.days_until_next_followup || 1} 天（滿 5 天後）即可送出第 1 輪追蹤回訪。`;
    } else if (data.next_followup_eligible === 'wait_cooldown') {
      nextText = `距離上次追蹤還需約 ${data.days_until_next_followup || 1} 天（每輪間隔 7 天），歡迎屆時回來更新現場變化。`;
    } else if (data.next_followup_eligible === 'pending_review') {
      nextText = '此筆回報正在審核中；審核納入並滿 5 天後即可開始多輪追蹤回訪。';
    } else {
      nextText = fuCount >= maxFu ? '此案件已完成 4 輪完整追蹤，感謝持續記錄！' : '此案件目前不在可回訪窗口內。';
    }
    if (data.last_followup_state && FOLLOWUP_STATE_LABELS[data.last_followup_state]) {
      nextText = `你上次追蹤回報為「${FOLLOWUP_STATE_LABELS[data.last_followup_state]}」。${nextText}`;
    }
    p3.textContent = nextText;

    resonance.append(p1, p2, p3);
    card.append(heading, steps, resonance);
  }

  async function checkCaseStatus(code) {
    const trimmed = String(code || '').trim();
    if (!trackCodePattern.test(trimmed)) {
      setStatus('#follow-status', '追蹤碼格式不正確。');
      return;
    }
    if (!state.supabaseUrl || !state.anonKey) {
      setStatus('#follow-status', '資料庫尚未設定或暫時無法連線；目前無法查詢進度。');
      return;
    }
    setStatus('#follow-status', '正在查詢案件進度與鄰居動態……');
    try {
      const data = await postgrest('/rest/v1/rpc/pk_check_case_status', {
        method: 'POST',
        body: JSON.stringify({ p_track_code: trimmed })
      });
      if (!data || typeof data !== 'object') {
        setStatus('#follow-status', '目前資料庫尚未啟用即時進度查詢，仍可直接送出回訪。');
        return;
      }
      renderCaseStatusCard(data);
      updateLocalCase(trimmed, { followupCount: Number(data.followup_count || 0) });
      setStatus('#follow-status', '已更新案件進度與同村里鄰居動態。');
    } catch (error) {
      setStatus('#follow-status', error.message || '查詢失敗，請稍後再試。');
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
        const selectedId = state.selected;
        const issueVal = values.get('issue');
        const seenDateVal = values.get('seen_date');
        await postgrest('/rest/v1/pk_reports', {
          method: 'POST',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({
            village_id: selectedId,
            issue: issueVal,
            seen_date: seenDateVal,
            time_slot: values.get('time_slot'),
            reported_110: values.get('reported_110'),
            police_outcome: values.get('police_outcome'),
            track_hash: trackHash
          })
        });
        state.lastTrackCode = code;
        addLocalCase({
          code,
          villageId: selectedId,
          villageLabel: areaLabel(selectedId),
          issue: issueVal,
          seenDate: seenDateVal,
          createdDate: todayString(),
          followupCount: 0
        });
        form.reset();
        $('#police-outcome').disabled = false;
        $('#police-outcome').required = true;
        notReportedOption.disabled = true;
        $('#track-code').textContent = code;
        $('#track-result').hidden = false;
        $('#track-result').scrollIntoView({ behavior: 'smooth', block: 'center' });
        setStatus('#report-status', '回報已收到並自動暫存在本機追蹤清單；你隨時可查進度與鄰居動態。');
      } catch (error) {
        setStatus('#report-status', error.message || '送出失敗，請稍後再試。');
      } finally {
        button.disabled = false;
      }
    });

    $('#copy-track').addEventListener('click', () => {
      copyText($('#track-code').textContent, '#copy-status', '已複製追蹤碼。');
    });

    const jumpBtn = $('#jump-to-track');
    if (jumpBtn) {
      jumpBtn.addEventListener('click', () => {
        const code = $('#track-code').textContent || state.lastTrackCode;
        const input = $('#follow-track-input');
        if (input && code) input.value = code;
        const panel = $('#follow-panel');
        if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (code) checkCaseStatus(code);
      });
    }
  }

  function connectFollowForm() {
    const checkBtn = $('#check-status-btn');
    if (checkBtn) {
      checkBtn.addEventListener('click', () => {
        const input = $('#follow-track-input');
        checkCaseStatus(input ? input.value : '');
      });
    }

    const clearBtn = $('#clear-local-cases');
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        clearLocalCases();
        setStatus('#follow-status', '已清除此瀏覽器本機儲存的追蹤紀錄。');
      });
    }

    const pulseCopyBtn = $('#copy-pulse-summary');
    if (pulseCopyBtn) {
      pulseCopyBtn.addEventListener('click', () => {
        const summary = pulseCopyBtn.dataset.summaryText || '';
        if (summary) copyText(summary, '#pulse-copy-status', '已複製匿名摘要，可貼到社區群組或轉交里長。');
      });
    }

    $('#follow-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = new FormData(form);
      const code = String(values.get('track_code') || '').trim();
      if (!trackCodePattern.test(code)) { setStatus('#follow-status', '追蹤碼格式不正確。'); return; }
      if (!state.supabaseUrl || !state.anonKey) {
        setStatus('#follow-status', '資料庫尚未設定或暫時無法連線；目前無法送出回訪。');
        return;
      }
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      setStatus('#follow-status', '正在送出持續追蹤回訪……');
      try {
        const res = await postgrest('/rest/v1/rpc/pk_submit_followup', {
          method: 'POST',
          body: JSON.stringify({ p_track_code: code, p_state: values.get('state') })
        });
        const roundNo = res && Number.isSafeInteger(res.round_no) ? res.round_no : null;
        if (roundNo) updateLocalCase(code, { followupCount: roundNo });
        form.reset();
        const input = $('#follow-track-input');
        if (input) input.value = code;
        setStatus('#follow-status', roundNo
          ? `第 ${roundNo} 輪追蹤回訪已收到，謝謝持續更新！`
          : '回訪已收到，謝謝補充。');
        checkCaseStatus(code).catch(() => {});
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
    connectTriage();
    connectMap();
    connectFollowForm();
    renderLocalCases();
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
        setStatus('#map-status', '目前系統暫停收件，但仍可查詢案件進度與送出追蹤回訪。');
      }
    } catch {
      setStatus('#map-status', '資料庫尚未設定或暫時無法連線；目前不能送出回報。');
    }
  }

  start();
})();
