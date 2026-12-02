/* Token Radar dashboard. Reads window.RADAR (data.js beside dashboard/) and renders
   the ranked pre-token board, the live-token list, filters, and per-protocol detail.
   No network, no randomness, no clock: rendering is a pure function of the snapshot. */
(function () {
  'use strict';
  var DATA = window.RADAR;
  var root = document.getElementById('main');
  if (!DATA || !root) return;
  var M = DATA.model || {};
  var rows = DATA.rows || [];
  var live = DATA.live || [];

  var state = { tab: 'pre', q: '', cat: 'all', chain: 'all', watch: false, sort: 'implied', dir: -1, slug: null };

  /* ---------- formatting ---------- */
  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtMoney(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtRatio(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return n.toFixed(2) + 'x';
  }
  function fmtAge(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(d)) + 'd';
  }
  function fmtDate(s) { return s ? s : 'unknown'; }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  /* ---------- model: recompute a row from snapshot figures + model constants ----------
     Mirrors lib/model.ts scoreProtocol exactly: same clamps, same age fallback, same
     breadth (2% per chain up to 5 chains, capped), same category multiple taken from
     the model's own table at full precision, so the recomputed figure agrees with the
     board's to the dollar. */
  function catMult(row) {
    var cm = M.category_multiples || {};
    var key = (row.category === null || row.category === undefined) ? '' : row.category;
    if (isFinite(cm[key]) && cm[key] > 0) return cm[key];
    if (isFinite(row.category_multiple) && row.category_multiple > 0) return row.category_multiple;
    return M.base_multiple || 1;
  }
  function recompute(row) {
    var change = (row.change_7d === null || row.change_7d === undefined) ? 0 : row.change_7d;
    var growth = 1 + (clamp(change, M.growth_floor, M.growth_cap) / 100) * M.growth_weight;
    var age = (row.age_days === null || row.age_days === undefined) ? M.unknown_age_days : row.age_days;
    var maturity = M.maturity_floor + (clamp(age, 0, M.maturity_days) / M.maturity_days) * M.maturity_range;
    var n = (row.chains || []).length;
    var breadth = Math.min(M.breadth_cap, 1 + Math.min(n, 5) * M.breadth_per_chain);
    var base = row.tvl_usd * catMult(row);
    var implied = Math.max(1, Math.round(base * growth * maturity * breadth));
    return { base: base, growth: growth, maturity: maturity, breadth: breadth, implied: implied };
  }

  /* ---------- farm plan: the same category-based derivation as the model ----------
     Mirrors lib/model.ts farmSteps / actionFor exactly — same branches in the same
     order, same capital and hold rules, same wording — so the plan the page shows is
     the plan board.json carries for the same row. */
  function chainOf(p) { return (p.chains && p.chains.length) ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) {
    if (p.tvl_usd >= 5e9) return 250;
    if (p.tvl_usd >= 1e9) return 150;
    if (p.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdFor(age) {
    if (age === null || age === undefined) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function coreAction(p, cap, chain) {
    var c = (p.category || '').toLowerCase();
    var n = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0)
      return 'Supply $' + cap + ' of USDC to ' + n + ' on ' + chain + ' and keep the position open so it counts as an active lender.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0 || c.indexOf('leveraged farm') >= 0 || c.indexOf('liquidity manager') >= 0 || c === 'farm')
      return 'Provide $' + cap + ' of liquidity to ' + n + '\'s main pool on ' + chain + ' and keep the position open.';
    if (c.indexOf('bridge') >= 0)
      return 'Bridge $' + cap + ' of USDC to ' + chain + ' through ' + n + ' and use the bridged funds in its app.';
    if (c.indexOf('restak') >= 0 || c.indexOf('staking') >= 0)
      return 'Stake $' + cap + ' of the chain\'s staking asset through ' + n + ' on ' + chain + ' and keep the receipt token.';
    if (c.indexOf('perpetual') >= 0 || c.indexOf('derivative') >= 0 || c.indexOf('option') >= 0 || c.indexOf('synthetic') >= 0)
      return 'Deposit $' + cap + ' of USDC as margin on ' + n + ' and open one small hedge so the account shows real trading activity.';
    if (c.indexOf('prediction') >= 0)
      return 'Fund $' + cap + ' on ' + n + ' and place one market position on ' + chain + ' so the account is an active trader.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0)
      return 'Deposit $' + cap + ' into a ' + n + ' vault on ' + chain + ' and keep the vault shares.';
    if (c.indexOf('stable') >= 0)
      return 'Mint or deposit $' + cap + ' of the stable asset through ' + n + ' on ' + chain + ' and hold it.';
    if (c.indexOf('rwa') >= 0)
      return 'Mint $' + cap + ' of the protocol\'s yield-bearing asset on ' + chain + ' through ' + n + ' and hold it.';
    if (c.indexOf('insurance') >= 0)
      return 'Buy $' + cap + ' of cover from ' + n + ' on ' + chain + ' and keep the policy active.';
    if (c === 'chain')
      return 'Bridge $' + cap + ' of USDC to ' + chain + ' through ' + n + '\'s own bridge, then use two of its apps so the wallet shows real activity.';
    if (c.indexOf('payment') >= 0)
      return 'Route a $' + cap + ' payment through ' + n + ' on ' + chain + ' so the wallet shows a settled payment.';
    if (c.indexOf('governance') >= 0)
      return 'Deposit $' + cap + ' into ' + n + ' on ' + chain + ', then vote on or delegate to one live proposal.';
    if (c.indexOf('basis') >= 0)
      return 'Deposit $' + cap + ' into the ' + n + ' basis vault on ' + chain + ' and keep the position open.';
    if (c.indexOf('cedefi') >= 0)
      return 'Deposit $' + cap + ' of USDC into ' + n + ' on ' + chain + ' and keep the position open.';
    return 'Deposit $' + cap + ' of USDC into ' + n + ' on ' + chain + ' and keep the position open.';
  }
  function farmSteps(p) {
    var chain = chainOf(p), cap = capitalFor(p), hold = holdFor(p.age_days);
    var gas = cap >= 150 ? 8 : 4;
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm on ' + p.name + ', and keep its seed phrase offline on paper, never in a screenshot or a chat.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: coreAction(p, cap, chain), cost: '$' + cap + ' of capital and about $' + gas + ' of gas', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week on ' + p.name + ', such as a deposit, a swap, a borrow or a vote, so the wallet stays active across weekly snapshots.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot instead of looking like a one-day visit.', cost: 'the $' + cap + ' stays in the position', time: hold + ' days' },
      { text: 'Before you withdraw, open ' + p.name + '\'s own points or rewards page and claim only from the link it publishes there, and never pay anyone to claim on your behalf.', cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet address, the dates and every transaction hash in a farm log for ' + p.name + ' so you can repeat the position or unwind it cleanly.', cost: 'nothing but the log', time: '5 minutes' }
    ];
  }

  /* ---------- hash state ---------- */
  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var p = new URLSearchParams(h);
    if (p.get('slug')) state.slug = p.get('slug');
    if (p.get('q') !== null) state.q = p.get('q');
    if (p.get('cat')) state.cat = p.get('cat');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('watch') === '1') state.watch = true;
    if (p.get('tab') === 'live' || p.get('tab') === 'pre') state.tab = p.get('tab');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.slug) p.set('slug', state.slug);
    if (state.q) p.set('q', state.q);
    if (state.cat !== 'all') p.set('cat', state.cat);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.watch) p.set('watch', '1');
    if (state.tab !== 'pre') p.set('tab', state.tab);
    var s = p.toString();
    window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search);
  }

  /* ---------- filtering + sorting ---------- */
  /* A row is on the watchlist when the snapshot says so — never by rank: the watchlist
     is the bounty's own list of 40 slugs, and an early row can outrank a watchlist row. */
  function isWatch(r) { return r.watchlist === true; }
  function matchRow(r, q) {
    if (state.cat !== 'all' && (r.category || 'Other') !== state.cat) return false;
    if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
    if (state.watch && !isWatch(r)) return false;
    if (!q) return true;
    return ((r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) >= 0);
  }
  function filtered(list) {
    var q = state.q.trim().toLowerCase();
    return list.filter(function (r) { return matchRow(r, q); });
  }
  function sortKey(r) {
    switch (state.sort) {
      case 'rank': return r.rank;
      case 'name': return (r.name || '').toLowerCase();
      case 'category': return (r.category || '').toLowerCase();
      case 'chains': return (r.chains || []).length;
      case 'tvl': return r.tvl_usd;
      case 'change': return (r.change_7d === null || r.change_7d === undefined) ? -Infinity : r.change_7d;
      default: return r.implied_value_usd;
    }
  }
  function sorted(list) {
    var dir = state.dir;
    return list.slice().sort(function (a, b) {
      var av = sortKey(a), bv = sortKey(b);
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.rank - b.rank;
    });
  }

  /* ---------- static header / methodology ---------- */
  function $(id) { return document.getElementById(id); }
  function initStatic() {
    $('asof').textContent = 'Snapshot ' + DATA.as_of;
    $('source').textContent = 'Source: ' + DATA.source;
    $('foot-source').textContent = DATA.source + ', snapshot ' + DATA.as_of;
    $('stat-ranked').innerHTML = esc(String(rows.length)) + ' <small>protocols</small>';
    $('stat-watch').innerHTML = esc(String(DATA.watchlist_size)) + ' <small>top by TVL</small>';
    $('stat-floor').textContent = fmtMoney(DATA.floor_usd);
    $('stat-model').textContent = DATA.model_version;
    var cm = M.category_multiples || {};
    var cc = M.category_comparables || {};
    var cats = Object.keys(cm).sort().map(function (c) {
      var n = cc[c];
      return c + ' ' + fmtRatio(cm[c]) + (isFinite(n) ? ' (' + n + ')' : '');
    }).join(' · ');
    $('method-meta').textContent = 'Model ' + DATA.model_version + ': category multiples from token-bearing comparables with TVL at or above the ' + fmtMoney(DATA.floor_usd) + ' floor, each ratio winsorized to 0.01–3.00x, then shrunk toward the market median with prior ' + M.blend_prior + '; a category with no qualifying comparable falls back to the market median of ' + fmtRatio(M.base_multiple) + '. Growth weight ' + M.growth_weight +
      ', growth clamped to ' + M.growth_floor + '% … ' + M.growth_cap + '%, maturity ' + M.maturity_floor +
      ' + up to ' + M.maturity_range + ' over ' + M.maturity_days + ' days (unknown age: ' + M.unknown_age_days +
      ' days), breadth +' + Math.round(M.breadth_per_chain * 100) + '% per chain up to 5 chains, capped at ' +
      fmtRatio(M.breadth_cap) + '. Category multiples (qualifying comparables in brackets) — ' + cats + '.';
    // filter options
    var cats2 = Array.from(new Set(rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(rows.reduce(function (a, r) { return a.concat(r.chains || []); }, []))).sort();
    var catSel = $('cat'), chainSel = $('chain');
    catSel.innerHTML = '<option value="all">All categories</option>' + cats2.map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    chainSel.innerHTML = '<option value="all">All chains</option>' + chains.map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
  }

  /* ---------- board rendering ---------- */
  function chainChips(r) {
    return '<span class="chips">' + (r.chains || []).slice(0, 3).map(function (c) {
      return '<span class="chip">' + esc(c) + '</span>';
    }).join('') + ((r.chains || []).length > 3 ? '<span class="chip">+' + ((r.chains || []).length - 3) + '</span>' : '') + '</span>';
  }
  function changeCell(v) {
    if (v === null || v === undefined) return '<span class="na">n/a</span>';
    return '<span class="' + (v >= 0 ? 'pos' : 'neg') + '">' + esc(fmtPct(v)) + '</span>';
  }
  function renderBoard() {
    var list = sorted(filtered(rows));
    var max = rows.reduce(function (m, r) { return Math.max(m, r.implied_value_usd || 0); }, 1);
    var tb = $('tbody');
    $('empty').hidden = list.length > 0;
    $('board-table').style.display = list.length ? '' : 'none';
    tb.innerHTML = list.map(function (r) {
      var pct = Math.max(3, Math.round((r.implied_value_usd / max) * 100));
      return '<tr tabindex="0" data-slug="' + esc(r.slug) + '"' + (state.slug === r.slug ? ' aria-current="true"' : '') + '>' +
        '<td><span class="rank">' + esc(String(r.rank)) + '</span></td>' +
        '<td><span class="pname">' + esc(r.name) + (isWatch(r) ? '<span class="badge">Watchlist</span>' : '') + '</span>' +
        '<span class="psub">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || 'Other') + '</td>' +
        '<td>' + chainChips(r) + '</td>' +
        '<td class="num">' + esc(fmtMoney(r.tvl_usd)) + '</td>' +
        '<td class="num">' + changeCell(r.change_7d) + '</td>' +
        '<td class="num"><span class="implied">' + esc(fmtMoney(r.implied_value_usd)) + '</span>' +
        '<span class="bar" aria-hidden="true"><i style="width:' + pct + '%"></i></span></td></tr>';
    }).join('');
    $('count').innerHTML = '<b>' + list.length + '</b> of ' + rows.length + ' pre-token protocols shown' +
      (state.watch ? ' · watchlist only' : '') + (state.q ? ' · matching \u201c' + esc(state.q) + '\u201d' : '');
    // sort indicators
    Array.prototype.forEach.call(document.querySelectorAll('#board-table thead button'), function (b) {
      if (b.getAttribute('data-sort') === state.sort) {
        b.setAttribute('aria-sort', state.dir < 0 ? 'descending' : 'ascending');
        b.setAttribute('data-arrow', state.dir < 0 ? '↓' : '↑');
      } else { b.removeAttribute('aria-sort'); b.removeAttribute('data-arrow'); }
    });
  }
  function renderLive() {
    var list = filtered(live);
    $('live-tbody').innerHTML = list.map(function (r) {
      var ratio = (r.mcap_usd !== null && r.mcap_usd !== undefined && r.tvl_usd) ? r.mcap_usd / r.tvl_usd : null;
      return '<tr><td><span class="pname">' + esc(r.name) + '</span><span class="psub">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || 'Other') + '</td><td>' + chainChips(r) + '</td>' +
        '<td class="num">' + esc(fmtMoney(r.tvl_usd)) + '</td>' +
        '<td class="num">' + changeCell(r.change_7d) + '</td>' +
        '<td class="num"><span class="implied">' + esc(fmtMoney(r.mcap_usd)) + '</span></td>' +
        '<td class="num">' + esc(fmtRatio(ratio)) + '</td></tr>';
    }).join('');
    $('count').innerHTML = '<b>' + list.length + '</b> of ' + live.length + ' live-token protocols shown' +
      (state.q ? ' · matching \u201c' + esc(state.q) + '\u201d' : '');
  }
  function renderTabs() {
    var pre = state.tab === 'pre';
    $('tab-pre').setAttribute('aria-selected', pre ? 'true' : 'false');
    $('tab-live').setAttribute('aria-selected', pre ? 'false' : 'true');
    $('table-wrap').hidden = !pre;
    $('live-wrap').hidden = pre;
    $('controls').style.display = '';
    if (pre) renderBoard(); else renderLive();
  }

  /* ---------- detail dialog ---------- */
  var dialog = $('detail');
  function openDetail(slug) {
    var row = rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.slug = slug;
    writeHash();
    var rc = recompute(row);
    var match = Math.abs(rc.implied - row.implied_value_usd) <= Math.max(1, row.implied_value_usd * 0.001);
    var comps = live.filter(function (l) { return l.category === row.category; })
      .sort(function (a, b) { return (b.mcap_usd || 0) - (a.mcap_usd || 0); });
    var compRows = comps.map(function (l) {
      var ratio = (l.mcap_usd !== null && l.mcap_usd !== undefined && l.tvl_usd) ? l.mcap_usd / l.tvl_usd : null;
      return '<tr><td>' + esc(l.name) + '</td><td class="num">' + esc(fmtMoney(l.tvl_usd)) + '</td>' +
        '<td class="num">' + esc(fmtMoney(l.mcap_usd)) + '</td><td class="num">' + esc(fmtRatio(ratio)) + '</td></tr>';
    }).join('');
    var steps = farmSteps(row).map(function (s) {
      return '<li>' + esc(s.text) + '<span class="cost"><b>Cost:</b> ' + esc(s.cost) + ' · <b>Time:</b> ' + esc(s.time) + '</span></li>';
    }).join('');
    var nComp = (M.category_comparables || {})[(row.category === null || row.category === undefined) ? '' : row.category];
    var compNote;
    if (comps.length) {
      compNote = 'Category multiple for ' + esc(row.category || 'Other') + ': ' + esc(fmtRatio(catMult(row))) + ' — from ' + (isFinite(nComp) ? nComp : 'several') + ' qualifying comparables in this category (token-bearing, TVL at or above the floor), winsorized and blended toward the market median. The table shows the largest live-token protocols in the category.';
    } else if (isFinite(nComp) && nComp > 0) {
      compNote = 'Category multiple for ' + esc(row.category || 'Other') + ': ' + esc(fmtRatio(catMult(row))) + ' — from ' + nComp + ' qualifying comparables in this category. None of them is among the 24 largest live tokens, so no row is shown here.';
    } else {
      compNote = 'No token-bearing protocol in this snapshot shares the category ' + esc(row.category || 'Other') + ' at or above the floor, so the multiple falls back to the market median of ' + esc(fmtRatio(M.base_multiple)) + '.';
    }
    $('detail-body').innerHTML =
      '<div class="d-head"><div><p class="d-kicker">Rank ' + esc(String(row.rank)) + ' of ' + rows.length +
      (isWatch(row) ? ' · Watchlist' : '') + '</p><h2 id="detail-title">' + esc(row.name) + '</h2>' +
      '<p class="d-sub">' + esc(row.category || 'Other') + ' · ' + esc((row.chains || []).join(', ') || 'no chain listed') + '</p></div>' +
      '<button type="button" class="d-close" id="d-close" aria-label="Close details">Close</button></div>' +
      '<section class="d-sec" aria-label="Implied value breakdown"><h3>Implied value — the math</h3>' +
      '<div class="math">' +
      '<div class="math-row"><span>TVL</span><span>' + esc(fmtMoney(row.tvl_usd)) + '</span></div>' +
      '<div class="math-row"><span>&times; Category multiple <span class="m">median mcap/TVL, ' + esc(row.category || 'Other') + '</span></span><span>' + esc(fmtRatio(catMult(row))) + '</span></div>' +
      '<div class="math-row"><span>= Base value</span><span>' + esc(fmtMoney(rc.base)) + '</span></div>' +
      '<div class="math-row"><span>&times; Growth multiplier <span class="m">7d ' + esc(fmtPct(row.change_7d)) + '</span></span><span>' + rc.growth.toFixed(3) + 'x</span></div>' +
      '<div class="math-row"><span>&times; Maturity multiplier <span class="m">age ' + esc(fmtAge(row.age_days)) + '</span></span><span>' + rc.maturity.toFixed(3) + 'x</span></div>' +
      '<div class="math-row"><span>&times; Breadth multiplier <span class="m">' + (row.chains || []).length + ' chain(s)</span></span><span>' + rc.breadth.toFixed(3) + 'x</span></div>' +
      '<div class="math-row"><span>= Implied value</span><span>' + esc(fmtMoney(row.implied_value_usd)) + '</span></div></div>' +
      '<span class="match ' + (match ? 'ok' : 'bad') + '">' + (match
        ? 'Recomputed from the snapshot figures: ' + esc(fmtMoney(rc.implied)) + ' — matches the board.'
        : 'Recomputed: ' + esc(fmtMoney(rc.implied)) + ' — differs from the board figure ' + esc(fmtMoney(row.implied_value_usd)) + '.') +
      '</span></section>' +
      '<section class="d-sec" aria-label="Key facts"><h3>Key facts</h3><dl class="facts">' +
      '<div class="fact"><dt>TVL</dt><dd>' + esc(fmtMoney(row.tvl_usd)) + '</dd></div>' +
      '<div class="fact"><dt>7-day change</dt><dd>' + esc(fmtPct(row.change_7d)) + '</dd></div>' +
      '<div class="fact"><dt>Age, no token</dt><dd>' + esc(fmtAge(row.age_days)) + '</dd></div>' +
      '<div class="fact"><dt>First listed</dt><dd>' + esc(fmtDate(row.listed_at)) + '</dd></div></dl></section>' +
      '<section class="d-sec" aria-label="Farm plan"><h3>Farm plan — 6 steps</h3>' +
      '<p>A generic plan derived from this protocol\'s category, chains, TVL and age. Capital is sized to TVL; the hold is longer for younger protocols.</p>' +
      '<ol class="steps">' + steps + '</ol></section>' +
      '<section class="d-sec" aria-label="Same-category comparables"><h3>Same-category comparables — where the multiple comes from</h3>' +
      (comps.length
        ? '<table class="comp"><thead><tr><th scope="col">Live protocol</th><th scope="col" class="num">TVL</th><th scope="col" class="num">Market cap</th><th scope="col" class="num">Mcap / TVL</th></tr></thead><tbody>' + compRows + '</tbody></table>' + '<p class="comp-note">' + compNote + '</p>'
        : '<p class="comp-note">' + compNote + '</p>') +
      '</section>';
    $('d-close').addEventListener('click', function () { dialog.close(); });
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
    renderBoard();
  }
  dialog.addEventListener('close', function () {
    if (state.slug) { state.slug = null; writeHash(); renderBoard(); }
  });
  dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });

  /* ---------- events ---------- */
  $('q').addEventListener('input', function (e) { state.q = e.target.value; writeHash(); renderTabs(); });
  $('cat').addEventListener('change', function (e) { state.cat = e.target.value; writeHash(); renderTabs(); });
  $('chain').addEventListener('change', function (e) { state.chain = e.target.value; writeHash(); renderTabs(); });
  $('watch').addEventListener('change', function (e) { state.watch = e.target.checked; writeHash(); renderTabs(); });
  $('clear-filters').addEventListener('click', function () {
    state.q = ''; state.cat = 'all'; state.chain = 'all'; state.watch = false;
    $('q').value = ''; $('cat').value = 'all'; $('chain').value = 'all'; $('watch').checked = false;
    writeHash(); renderTabs();
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (b) {
    b.addEventListener('click', function () { state.tab = b.getAttribute('data-tab'); writeHash(); renderTabs(); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('#board-table thead button'), function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-sort');
      if (state.sort === k) state.dir = -state.dir;
      else { state.sort = k; state.dir = (k === 'name' || k === 'category') ? 1 : -1; }
      renderBoard();
    });
  });
  $('tbody').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });
  $('tbody').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var tr = e.target.closest('tr[data-slug]');
    if (tr) { e.preventDefault(); openDetail(tr.getAttribute('data-slug')); }
  });
  window.addEventListener('hashchange', function () { readHash(); syncControls(); renderTabs(); if (state.slug) openDetail(state.slug); });

  function syncControls() {
    $('q').value = state.q;
    $('cat').value = state.cat;
    $('chain').value = state.chain;
    $('watch').checked = state.watch;
  }

  readHash();
  initStatic();
  syncControls();
  renderTabs();
  if (state.slug) openDetail(state.slug);
})();
