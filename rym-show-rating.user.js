// ==UserScript==
// @name         RYM – Show Album Score
// @namespace    rym-show-rating
// @version      1.6.0
// @description  Shows the RateYourMusic average score, rating count and rank under the album title, plus per-track ratings in the track listing.
// @match        https://rateyourmusic.com/release/*
// @match        https://*.rateyourmusic.com/release/*
// @run-at       document-idle
// @grant        GM_addStyle
// ==/UserScript==

(function () {
  'use strict';

  const BADGE_ID = 'rym-score-badge';

  // ---------- helpers ----------
  const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const num = (s) => {
    if (s == null) return null;
    const m = String(s).replace(/,/g, '').match(/\d+(\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  };

  // ---------- extraction (several fallbacks, works even if the element is hidden by CSS) ----------
  function fromJsonLd(doc) {
    for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const data = JSON.parse(s.textContent);
        const items = Array.isArray(data) ? data : [data, ...(data['@graph'] || [])];
        for (const it of items) {
          const ar = it && it.aggregateRating;
          if (ar && ar.ratingValue != null) {
            return {
              avg: num(ar.ratingValue),
              count: num(ar.ratingCount ?? ar.reviewCount),
              best: num(ar.bestRating) || 5,
            };
          }
        }
      } catch (_) { /* ignore bad JSON */ }
    }
    return null;
  }

  function fromMicrodata(doc) {
    const v = doc.querySelector('[itemprop="ratingValue"]');
    if (!v) return null;
    const c = doc.querySelector('[itemprop="ratingCount"], [itemprop="reviewCount"]');
    const b = doc.querySelector('[itemprop="bestRating"]');
    return {
      avg: num(v.getAttribute('content') || txt(v)),
      count: c ? num(c.getAttribute('content') || txt(c)) : null,
      best: b ? num(b.getAttribute('content') || txt(b)) || 5 : 5,
    };
  }

  function fromInfoTable(doc) {
    const avgEl = doc.querySelector('.avg_rating, .avg_rating_friends, [class*="avg_rating"]');
    const cntEl = doc.querySelector('.num_ratings');
    if (!avgEl) return null;
    return { avg: num(txt(avgEl)), count: cntEl ? num(txt(cntEl)) : null, best: 5 };
  }

  function fromInfoRows(doc) {
    // Generic: find the "RYM Rating" row in the album info table.
    for (const th of doc.querySelectorAll('.album_info th, table th')) {
      if (/rym rating|rating/i.test(txt(th))) {
        const td = th.parentElement && th.parentElement.querySelector('td');
        const t = txt(td);
        const avg = num(t);
        if (avg != null && avg <= 5) {
          const cm = t.match(/from\s+([\d,]+)/i);
          return { avg, count: cm ? num(cm[1]) : null, best: 5 };
        }
      }
    }
    return null;
  }

  // Song pages (/song/...): <span class="page_section_main_info_music_rating_value_rating">4.84</span>
  //                         <span class="page_section_main_info_music_rating_value_number">139 ratings</span>
  function fromSongPage(doc) {
    const v = doc.querySelector('.page_section_main_info_music_rating_value_rating');
    if (!v) return null;
    const avg = num(txt(v));
    if (avg == null || avg > 5) return null;
    const c = doc.querySelector('.page_section_main_info_music_rating_value_number');
    return { avg, count: c ? num(txt(c)) : null, best: 5 };
  }

  // Last resort: "3.85 / 5.0 from 123 ratings" or "3.85 from 123 ratings" anywhere in the text.
  function fromPageText(doc) {
    const m = txt(doc.body).match(/\b([0-5]\.\d{2})\s*(?:\/\s*5(?:\.0+)?)?\s*from\s*([\d,]+)\s*ratings?/i);
    return m ? { avg: parseFloat(m[1]), count: num(m[2]), best: 5 } : null;
  }

  function getRank(doc) {
    for (const th of doc.querySelectorAll('.album_info th, table th')) {
      if (/^ranked$/i.test(txt(th))) {
        const td = th.parentElement && th.parentElement.querySelector('td');
        return txt(td) || null;
      }
    }
    return null;
  }

  function extract(doc) {
    const sources = [fromInfoTable, fromJsonLd, fromMicrodata, fromInfoRows];
    let result = null;
    for (const fn of sources) {
      const r = fn(doc);
      if (r && r.avg != null && !isNaN(r.avg)) {
        result = r;
        break;
      }
    }
    if (result) {
      // Fill in a missing count from any other source.
      if (result.count == null) {
        for (const fn of sources) {
          const r = fn(doc);
          if (r && r.count != null) { result.count = r.count; break; }
        }
      }
      result.rank = getRank(doc);
    }
    return result;
  }

  // ---------- rendering ----------
  function colorFor(avg, best) {
    const p = avg / best; // 0..1
    if (p >= 0.8) return '#1f9d55';   // 4.0+
    if (p >= 0.7) return '#5aa02c';   // 3.5+
    if (p >= 0.6) return '#c9a400';   // 3.0+
    if (p >= 0.5) return '#e07b00';   // 2.5+
    return '#d64545';
  }

  function stars(avg, best) {
    const pct = Math.max(0, Math.min(100, (avg / best) * 100));
    return `<span class="rym-sb-stars"><span class="rym-sb-stars-fill" style="width:${pct}%">★★★★★</span>★★★★★</span>`;
  }

  function render(r) {
    document.getElementById(BADGE_ID)?.remove();

    const badge = document.createElement('div');
    badge.id = BADGE_ID;

    if (!r) {
      badge.innerHTML = `<span class="rym-sb-none">No RYM score available yet</span>`;
    } else {
      const best = r.best || 5;
      const color = colorFor(r.avg, best);
      badge.innerHTML = `
        <span class="rym-sb-score" style="background:${color}">${r.avg.toFixed(2)}</span>
        <span class="rym-sb-body">
          ${stars(r.avg, best)}
          <span class="rym-sb-meta">
            out of ${best}${r.count != null ? ` · ${r.count.toLocaleString()} rating${r.count === 1 ? '' : 's'}` : ''}
          </span>
          ${r.rank ? `<span class="rym-sb-rank">${r.rank}</span>` : ''}
        </span>`;
    }

    const anchor =
      document.querySelector('.album_title') ||
      document.querySelector('h1') ||
      document.querySelector('.album_info');
    if (anchor) anchor.insertAdjacentElement('afterend', badge);
    else document.body.prepend(badge);
  }

  GM_addStyle(`
    #${BADGE_ID}{display:flex;align-items:center;gap:12px;margin:10px 0 14px;padding:10px 14px;
      border-radius:10px;background:rgba(127,127,127,.08);border:1px solid rgba(127,127,127,.25);
      font-family:inherit;width:fit-content;max-width:100%;box-sizing:border-box}
    #${BADGE_ID} .rym-sb-score{color:#fff;font-weight:700;font-size:26px;line-height:1;padding:8px 12px;
      border-radius:8px;font-variant-numeric:tabular-nums}
    #${BADGE_ID} .rym-sb-body{display:flex;flex-direction:column;gap:2px}
    #${BADGE_ID} .rym-sb-stars{position:relative;display:inline-block;font-size:18px;line-height:1;
      color:rgba(127,127,127,.35);letter-spacing:2px}
    #${BADGE_ID} .rym-sb-stars-fill{position:absolute;left:0;top:0;overflow:hidden;white-space:nowrap;color:#f5b301}
    #${BADGE_ID} .rym-sb-meta{font-size:13px;opacity:.8}
    #${BADGE_ID} .rym-sb-rank{font-size:12px;opacity:.7}
    #${BADGE_ID} .rym-sb-none{font-size:13px;opacity:.75}
    .rym-sb-track{display:inline-block;white-space:nowrap;min-width:32px;margin:0 6px 0 0;padding:0 5px;border-radius:5px;
      font-size:12px;font-weight:700;line-height:1.5;text-align:center;color:#fff;
      background:rgba(127,127,127,.35);font-variant-numeric:tabular-nums;vertical-align:middle}
    .rym-sb-track-none,.rym-sb-track-loading{color:inherit;opacity:.6;font-weight:400}
    .rym-sb-sortbar{display:flex;align-items:center;gap:6px;margin:0 0 8px;font-size:12px;flex-wrap:wrap}
    .rym-sb-sortbar span{opacity:.7}
    .rym-sb-sortbar button{font:inherit;font-size:12px;padding:2px 9px;border-radius:5px;cursor:pointer;
      color:inherit;background:rgba(127,127,127,.15);border:1px solid rgba(127,127,127,.35)}
    .rym-sb-sortbar button:hover{background:rgba(127,127,127,.28)}
    .rym-sb-sortbar button.active{background:#1f9d55;border-color:#1f9d55;color:#fff}
  `);

  // ---------- main ----------
  async function run() {
    let r = extract(document);

    // Fallback: re-fetch the page HTML and parse it (in case the score is
    // injected/hidden differently in the live DOM).
    if (!r) {
      try {
        const res = await fetch(location.href, { credentials: 'include' });
        if (res.ok) {
          const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
          r = extract(doc);
        }
      } catch (_) { /* ignore */ }
    }

    render(r);
    showTrackRatings();
  }

  // ---------- track ratings ----------
  const TRACK_CACHE_KEY = 'rym-sb-track-cache-v2'; // v2: drops old empty results
  try { localStorage.removeItem('rym-sb-track-cache-v1'); } catch (_) {}
  const TRACK_CACHE_TTL = 7 * 24 * 3600 * 1000; // 7 days
  const FETCH_DELAY_MS = 250; // pause per worker between requests
  const FETCH_WORKERS = 4;  // parallel requests (lower this if RYM starts blocking)

  function loadCache() {
    try { return JSON.parse(localStorage.getItem(TRACK_CACHE_KEY)) || {}; } catch (_) { return {}; }
  }
  function saveCache(c) {
    try { localStorage.setItem(TRACK_CACHE_KEY, JSON.stringify(c)); } catch (_) { /* ignore */ }
  }

  const isVisible = (el) => !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);

  function getTrackRows() {
    const all = [...document.querySelectorAll('li.track')];
    return all.filter((li) =>
      // skip rows nested inside another track row, hidden duplicate lists and "total length" lines
      !li.parentElement.closest('li.track') &&
      isVisible(li) &&
      !li.matches('.tracklist_total, .track_total') &&
      !/total length/i.test(txt(li)));
  }

  // A rating already present in the row's markup (often hidden by CSS).
  function ratingInRow(li) {
    const cands = li.querySelectorAll(
      '[class*="track_rating"], [class*="rating_avg"], [class*="avg_rating"], [itemprop="ratingValue"]');
    for (const el of cands) {
      const raw = el.getAttribute('content') || txt(el);
      if (/^\d\.\d{1,2}$/.test(raw.trim()) && parseFloat(raw) <= 5) {
        return { avg: parseFloat(raw), count: null };
      }
    }
    return null;
  }

  function songLink(li) {
    const a = li.querySelector('a[href*="/song/"]');
    return a ? new URL(a.getAttribute('href'), location.origin).href.split(/[?#]/)[0] : null;
  }

  // Put the pill in front of "Artist - Title" (right after the track number).
  function trackPill(li) {
    let pill = li.querySelector('.rym-sb-track');
    if (pill) return pill;
    pill = document.createElement('span');
    pill.className = 'rym-sb-track rym-sb-track-loading';
    pill.textContent = '…';
    // Insert inline, right before the first artist/song link, so it shares the
    // same text line as "Artist - Title" instead of becoming its own row.
    const title = li.querySelector('.tracklist_title');
    const firstLink = (title || li).querySelector('a');
    if (firstLink) firstLink.insertAdjacentElement('beforebegin', pill);
    else if (title) title.prepend(pill);
    else (li.querySelector('.tracklist_line') || li).prepend(pill);
    return pill;
  }

  function setPill(pill, r) {
    pill.classList.remove('rym-sb-track-loading');
    if (!r || r.avg == null) {
      pill.textContent = '–';
      pill.title = 'No track rating yet';
      pill.classList.add('rym-sb-track-none');
      return;
    }
    const li = pill.closest('li.track');
    if (li) { li.dataset.rymScore = r.avg; scheduleSort(); }
    pill.textContent = r.avg.toFixed(2);
    pill.style.background = colorFor(r.avg, 5);
    pill.title = r.count != null ? `${r.avg.toFixed(2)} from ${r.count.toLocaleString()} ratings` : `${r.avg.toFixed(2)}`;
  }

  // ---------- sorting ----------
  const SORT_KEY = 'rym-sb-sort';
  const SORT_MODES = [['order', 'Track order'], ['desc', 'Highest first'], ['asc', 'Lowest first']];
  let sortMode = 'order';
  try { sortMode = localStorage.getItem(SORT_KEY) || 'order'; } catch (_) {}
  let trackRows = [];
  const originalChildren = new Map(); // parent -> its children in original order
  let sortTimer = null;

  function scheduleSort() {
    if (sortMode === 'order' || !trackRows.length) return;
    clearTimeout(sortTimer);
    sortTimer = setTimeout(applySort, 150);
  }

  function applySort() {
    const score = (li) => (li.dataset.rymScore ? parseFloat(li.dataset.rymScore) : null);
    const cmp = (a, b) => {
      if (sortMode === 'order') return a.dataset.rymIdx - b.dataset.rymIdx;
      const sa = score(a), sb = score(b);
      if (sa == null && sb == null) return a.dataset.rymIdx - b.dataset.rymIdx;
      if (sa == null) return 1;   // unrated tracks always go last
      if (sb == null) return -1;
      return (sortMode === 'desc' ? sb - sa : sa - sb) || a.dataset.rymIdx - b.dataset.rymIdx;
    };
    // Sort within each list, putting tracks back into the slots tracks occupied,
    // so any non-track elements (disc headers, totals) keep their place.
    for (const [parent, kids] of originalChildren) {
      const isTrack = new Set(trackRows.filter((li) => li.parentElement === parent));
      const sorted = [...isTrack].sort(cmp);
      let k = 0;
      const order = kids.filter((c) => c.parentElement === parent).map((c) => (isTrack.has(c) ? sorted[k++] : c));
      order.forEach((c) => parent.appendChild(c));
    }
    document.querySelectorAll('.rym-sb-sortbar button').forEach((b) =>
      b.classList.toggle('active', b.dataset.mode === sortMode));
  }

  function addSortBar(rows) {
    trackRows = rows;
    rows.forEach((li, i) => { li.dataset.rymIdx = i; });
    for (const li of rows) {
      const p = li.parentElement;
      if (!originalChildren.has(p)) originalChildren.set(p, [...p.children]);
    }
    if (document.querySelector('.rym-sb-sortbar')) return;
    const bar = document.createElement('div');
    bar.className = 'rym-sb-sortbar';
    bar.innerHTML = '<span>Sort:</span>' +
      SORT_MODES.map(([m, label]) => `<button type="button" data-mode="${m}">${label}</button>`).join('');
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      sortMode = b.dataset.mode;
      try { localStorage.setItem(SORT_KEY, sortMode); } catch (_) {}
      applySort();
    });
    const firstList = rows[0].parentElement;
    firstList.insertAdjacentElement('beforebegin', bar);
    applySort();
  }

  async function fetchWithTimeout(url, ms) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try { return await fetch(url, { credentials: 'include', signal: ctl.signal }); }
    finally { clearTimeout(t); }
  }

  async function showTrackRatings() {
    const rows = getTrackRows();
    console.log('[RYM score] visible track rows:', rows.length);
    if (!rows.length) return;
    addSortBar(rows);

    const cache = loadCache();
    const pending = new Map(); // songUrl -> [pills] (dedupes repeated songs)

    for (const li of rows) {
      const inline = ratingInRow(li);
      if (inline) { setPill(trackPill(li), inline); continue; }

      const url = songLink(li);
      if (!url) continue; // e.g. "work" entries with no song page

      const pill = trackPill(li);
      const hit = cache[url];
      if (hit && hit.r && Date.now() - hit.t < TRACK_CACHE_TTL) { setPill(pill, hit.r); continue; }
      if (!pending.has(url)) pending.set(url, []);
      pending.get(url).push(pill);
    }
    console.log('[RYM score] song pages to fetch:', pending.size);

    let stopped = false;
    let logged = 0;
    const urls = [...pending.keys()];

    async function worker() {
      while (urls.length && !stopped) {
        const url = urls.shift();
        const pills = pending.get(url);
        try {
          const res = await fetchWithTimeout(url, 15000);
          if (res.status === 429 || res.status === 403 || res.status === 503) {
            console.warn('[RYM score] RYM refused request (' + res.status + '), stopping track lookups');
            stopped = true;
            pills.forEach((p) => { p.textContent = '!'; p.title = 'RYM blocked the lookup – reload later'; p.classList.remove('rym-sb-track-loading'); });
            break;
          }
          const html = await res.text();
          const doc = new DOMParser().parseFromString(html, 'text/html');
          const r = fromSongPage(doc) || extract(doc) || fromPageText(doc);
          const slim = r ? { avg: r.avg, count: r.count } : null;
          if (logged++ < 3) console.log('[RYM score]', res.status, url, '->', slim);
          if (!slim && logged <= 4) {
            const body = txt(doc.body);
            const i = body.search(/rating/i);
            console.log('[RYM score] no rating parsed for', url,
              '\n  title:', txt(doc.querySelector('title')),
              '\n  text near "rating":', i >= 0 ? body.slice(Math.max(0, i - 150), i + 250) : '(none)',
              '\n  rating-ish elements:', [...doc.querySelectorAll('[class*="rating"]')].slice(0, 8).map((e) => e.className + ' = ' + txt(e).slice(0, 60)));
          }
          if (slim) { cache[url] = { t: Date.now(), r: slim }; saveCache(cache); }
          pills.forEach((p) => setPill(p, slim));
        } catch (e) {
          console.warn('[RYM score] track fetch failed', url, e);
          pills.forEach((p) => setPill(p, null));
        }
        await new Promise((ok) => setTimeout(ok, FETCH_DELAY_MS));
      }
    }

    await Promise.all(Array.from({ length: FETCH_WORKERS }, worker));

    document.querySelectorAll('.rym-sb-track-loading').forEach((p) => {
      p.textContent = '?';
      p.classList.remove('rym-sb-track-loading');
    });
  }

  // Wait until the album info is present (RYM sometimes renders after a challenge redirect).
  let tries = 0;
  const timer = setInterval(() => {
    tries++;
    if (document.querySelector('.album_info, .album_title, h1') || tries > 20) {
      clearInterval(timer);
      run();
    }
  }, 250);
})();
