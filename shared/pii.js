/* open-board-tw 共用個資偵測（瀏覽器版）。
 * 內容與 scripts/parse_issues_to_ledger.js 的 detectPii 相同，由 tests/test_submission_pipeline.js 鎖定兩邊結果一致。
 * 投稿頁在送出前先用它擋下明顯的個資；伺服器端匯出時會用 Node 版再檢查一次。 */
(function (root) {
  'use strict';
  const KNOWN_AGENCY_PHONES = ['02-23517588', '0223517588', '1950', '165', '1999', '110'];

  function isValidLuhnCard(digits) {
    const d = String(digits || '').replace(/\D/g, '');
    if (d.length < 13 || d.length > 19) return false;
    let sum = 0, alt = false;
    for (let i = d.length - 1; i >= 0; i--) {
      let n = parseInt(d[i], 10);
      if (alt) { n *= 2; if (n > 9) n -= 9; }
      sum += n; alt = !alt;
    }
    return sum % 10 === 0;
  }
  
  function detectPii(text) {
    const s = String(text || '').normalize('NFKC');
    const findings = [];
  
    const mobiles = s.match(/09\d{2}[-\s]?\d{3}[-\s]?\d{3}/g);
    if (mobiles && mobiles.length) findings.push({ type: '手機號碼', count: mobiles.length });
  
    const landlines = (s.match(/(?<![A-Za-z0-9])(?:\(0\d{1,2}\)|0\d{1,2})[-\s]?\d{6,8}(?![A-Za-z0-9])/g) || [])
      .filter((num) => !KNOWN_AGENCY_PHONES.some((ok) => num.replace(/[-\s()]/g, '').includes(ok.replace(/-/g, ''))));
    if (landlines.length) findings.push({ type: '市話號碼', count: landlines.length });
  
    const emails = s.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g);
    if (emails && emails.length) findings.push({ type: '電子郵件', count: emails.length });
  
    const twids = s.match(/\b[A-Z][1289]\d{8}\b/g);
    const cards = (s.match(/(?<![A-Za-z0-9])(?:\d{4}[-\s]?){3}\d{4}(?![A-Za-z0-9])/g) || []).filter(isValidLuhnCard);
    if (cards.length) findings.push({ type: '信用卡號', count: cards.length });
    if (twids && twids.length) findings.push({ type: '身分證字號', count: twids.length });
  
    const plates = (s.match(/\b(?:[A-Z]{2,3}-\d{3,4}|\d{3,4}-[A-Z]{2,3})\b/g) || [])
      .filter((p) => !/^(?:YC|SHA|AES|UTF|FNV|ISO|E2E|CC0|DOC|PDF|PNG|JPG|API|URL)-/i.test(p) && !/-(?:BIT|HEX|PNG|JPG|SVG|PDF|CSV|XML|API)$/i.test(p));
    if (plates.length) findings.push({ type: '車牌號碼', count: plates.length });
  
    const addrs = s.match(/[\u4e00-\u9fa5]{2,4}[市縣][\u4e00-\u9fa5]{2,4}[區鄉鎮市][\u4e00-\u9fa50-9巷弄段路街]{2,20}\d+號(?:\d+樓|之\d+)?/g);
    if (addrs && addrs.length) findings.push({ type: '門牌地址', count: addrs.length });
  
    const salutations = s.match(/[\u4e00-\u9fa5]{2,4}\s*(?:先生|小姐|君)(?=\s|[，,。：:您好台端])/g);
    if (salutations && salutations.length) {
      const filtered = salutations.filter((x) => !/^匿名\s*[A-Z]?\s*君$/.test(x.trim()));
      if (filtered.length) findings.push({ type: '自然人稱謂', count: filtered.length });
    }
  
    const handlers = s.match(/(?:承辦人|聯絡人|檢舉人|陳情人)[：:\s]*[\u4e00-\u9fa5]{2,4}/g);
    if (handlers && handlers.length) findings.push({ type: '承辦人或陳情人姓名', count: handlers.length });
  
    return findings;
  }
  
  root.OpenBoardPii = { detectPii: detectPii };
  if (typeof module !== 'undefined' && module.exports) module.exports = { detectPii: detectPii };
})(typeof window !== 'undefined' ? window : globalThis);
