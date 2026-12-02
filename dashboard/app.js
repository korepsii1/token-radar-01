/* Token Radar radar-6. Renders window.RADAR. No network, no clock. */
(function () {
  'use strict';
  var DATA = window.RADAR;
  var root = document.getElementById('main');
  if (!DATA || !root) return;
  var M = DATA.model || {};
  var rows = DATA.rows || [];
  var live = DATA.live || [];
  var HASFIT = isFinite(M.size_intercept) && isFinite(M.size_slope) && isFinite(M.size_quad) && Array.isArray(M.odds_bands);
  var VD = M.verdict || {};
  var DEF = { ticket: 5000, drop: 0.07, hor: 12, tbill: 0.04, gasS: 8, gasW: 2, gasC: 3 };
  var econ = {
    ticket: isFinite(VD.ticket_usd) ? VD.ticket_usd : DEF.ticket,
    drop: isFinite(VD.drop_share) ? VD.drop_share : DEF.drop,
    hor: isFinite(VD.horizon_weeks) ? VD.horizon_weeks : DEF.hor,
    tbill: isFinite(VD.tbill_rate) ? VD.tbill_rate : DEF.tbill,
    gasS: isFinite(VD.gas_setup_usd) ? VD.gas_setup_usd : DEF.gasS,
    gasW: isFinite(VD.gas_weekly_usd) ? VD.gas_weekly_usd : DEF.gasW,
    gasC: isFinite(VD.gas_claim_usd) ? VD.gas_claim_usd : DEF.gasC
  };
  var state = { tab: 'pre', q: '', cat: 'all', chain: 'all', tier: 'all', watch: false, vf: 'all', sort: 'implied', dir: -1, slug: null };

  /* formatting */
  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtMoney(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(n);
  }
  function fmtSigned(n) { return (n < 0 ? '-' : '+') + fmtMoney(Math.abs(n)); }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtX(n) { return (n === null || n === undefined || !isFinite(n)) ? 'n/a' : 'x' + n.toFixed(2); }
  function fmtAge(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + ' y';
    return Math.max(0, Math.round(d)) + ' d';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function $(id) { return document.getElementById(id); }
  function mr(a, b) { return '<div class="math-row"><span>' + a + '</span><span>' + b + '</span></div>'; }

  /* radar-6 model: quadratic size curve + chain factor + survival odds. No growth
   * term multiplies the value any more — the radar-5 capped growth^2 factor was
   * removed (sign-blind, coefficient never significant, paired win is noise). */
  function bandFor(y) {
    var bands = M.odds_bands || [];
    for (var i = 0; i < bands.length; i++) {
      var b = bands[i];
      if (y >= b.min_years && (b.max_years === null || b.max_years === undefined || y < b.max_years)) return b;
    }
    return bands.length ? bands[bands.length - 1] : null;
  }
  function catEffect(row) {
    // Applied effect from the row; M.category_effects is tested-only (recompute breaks if used).
    return isFinite(row.category_effect) ? row.category_effect : 1;
  }
  function chainCountOf(row) {
    return isFinite(row.chain_count) ? row.chain_count : (row.chains || []).length;
  }
  function chainFactor(row) {
    var c = isFinite(M.chain_coef) ? M.chain_coef : 0;
    return Math.exp(c * Math.log(Math.max(1, chainCountOf(row))));
  }
  function oddsOf(row) {
    if (isFinite(row.launch_odds)) return row.launch_odds;
    var b = bandFor(isFinite(row.age_years) ? row.age_years : (row.age_days || 0) / 365.25);
    return b ? b.record_share : 0;
  }
  function sizeValue(row) {
    if (row.size_value_usd) return row.size_value_usd;
    var lt = Math.log(row.tvl_usd);
    return Math.exp(M.size_intercept + M.size_slope * lt + (isFinite(M.size_quad) ? M.size_quad : 0) * lt * lt);
  }
  function launchValue(row) { return sizeValue(row) * catEffect(row) * chainFactor(row); }
  function recompute(row) {
    var lv = launchValue(row), odds = oddsOf(row);
    var implied = Math.max(1, Math.round(lv * odds));
    return { size: sizeValue(row), cf: chainFactor(row), ce: catEffect(row), launch: lv, odds: odds, implied: implied };
  }
  function fnv1a(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }

  /* Farming economics (the verdict rule, radar-7): FARM when the net clears $25
   *  (about one hour of work at the $25/hour bar); MARGINAL when the net is within
   *  $25 of break-even either way (|net| <= $25) — a close call, symmetric because
   *  the net is an estimate with large uncertainty (the P25-P75 band itself is 9x
   *  wide), so a row $20 below the T-bill is not meaningfully different from one
   *  $20 above it; SKIP when it loses more than $25 to the T-bill. The radar-6 rule
   *  (net > $0 AND net/hour > $25) collapsed to a single threshold net > $62.50,
   *  because every plan takes the same 2.5 h — it farmed a single row. */
  function econRow(r) {
    var slice = r.implied_value_usd * econ.drop * (econ.ticket / r.tvl_usd);
    var gas = econ.gasS + econ.gasW * econ.hor + econ.gasC;
    var opp = econ.ticket * econ.tbill * (econ.hor / 52);
    var costs = gas + opp, net = slice - costs;
    var hours = 0.25 + econ.hor * (10 / 60) + 10 / 60 + 5 / 60;
    return { slice: slice, gas: gas, opp: opp, costs: costs, net: net, hours: hours, nph: net / hours,
      verdict: net > 25 ? 'farm' : Math.abs(net) <= 25 ? 'marginal' : 'skip' };
  }
  function vLabel(v) { return v === 'farm' ? 'FARM' : v === 'marginal' ? 'MARGINAL' : 'SKIP'; }

  /* Bear case: one sentence, first rule wins; row data only. */
  function bearCase(r) {
    var o = oddsOf(r), p25 = r.implied_p25_usd, p75 = r.implied_p75_usd;
    if (HASFIT && o < 0.4) return 'Bear case: the model gives only about ' + Math.round(o * 100) + '% odds that this protocol ever records a token, so the launch itself is far from certain.';
    if (isFinite(p25) && isFinite(p75) && p75 / p25 > 9) return 'Bear case: the value range is wide (P25–P75 spans ' + (p75 / p25).toFixed(0) + 'x), so the point estimate is fragile.';
    if (r.change_7d < 0) return 'Bear case: TVL fell ' + Math.abs(r.change_7d).toFixed(1) + '% in the last 7 days, so the base the value rests on is shrinking.';
    var q = r.implied_value_usd / r.tvl_usd;
    if (q < 0.02) return 'Bear case: at this TVL the implied token value is only ~' + (q * 100).toFixed(1) + '% of TVL, so most of the value is already in the deposits, not the token.';
    var r2 = HASFIT ? ' (R² ' + M.size_r2.toFixed(2) + ')' : '';
    return 'Bear case: the value rests on a fitted size curve' + r2 + ', so a protocol that breaks the size pattern can be worth far less than the model says.';
  }

  /* farm plan: same as lib/model.ts farmSteps. */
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
  var PLAN = [['curator', 'Curated vault'], ['allocator', 'Curated vault'], ['lend', 'Lending'], ['cdp', 'Lending'], ['collateral', 'Lending'], ['dex', 'Liquidity'], ['yield', 'Liquidity'], ['leveraged farm', 'Liquidity'], ['liquidity manager', 'Liquidity'], ['farm', 'Liquidity'], ['bridge', 'Bridge'], ['restak', 'Staking'], ['staking', 'Staking'], ['perpetual', 'Perps'], ['derivative', 'Perps'], ['option', 'Perps'], ['synthetic', 'Perps'], ['prediction', 'Prediction'], ['rwa', 'RWA asset'], ['stable', 'Stable asset'], ['basis', 'Basis vault'], ['insurance', 'Cover'], ['payment', 'Payments'], ['governance', 'Governance'], ['cedefi', 'CeDeFi']];
  function planLabel(p) {
    var c = (p.category || '').toLowerCase(), k = 'Core product';
    for (var i = 0; i < PLAN.length; i++) if (c.indexOf(PLAN[i][0]) >= 0) { k = PLAN[i][1]; break; }
    return k + ' · 6 steps';
  }

  /* hash state */
  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var p = new URLSearchParams(h);
    if (p.get('slug')) state.slug = p.get('slug');
    if (p.get('q') !== null) state.q = p.get('q');
    if (p.get('cat')) state.cat = p.get('cat');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('tier')) state.tier = p.get('tier');
    if (p.get('vf')) state.vf = p.get('vf');
    if (p.get('watch') === '1') state.watch = true;
    if (p.get('tab') === 'live' || p.get('tab') === 'pre') state.tab = p.get('tab');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.slug) p.set('slug', state.slug);
    if (state.q) p.set('q', state.q);
    if (state.cat !== 'all') p.set('cat', state.cat);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.tier !== 'all') p.set('tier', state.tier);
    if (state.vf !== 'all') p.set('vf', state.vf);
    if (state.watch) p.set('watch', '1');
    if (state.tab !== 'pre') p.set('tab', state.tab);
    var s = p.toString();
    try { window.history.replaceState(null, '', s ? '#' + s : window.location.pathname + window.location.search); } catch (e) { /* hash is best-effort */ }
  }

  /* ---------- verification (recomputed in this browser, from DATA.rows) ---------- */
  function verify() {
    var checks = [];
    // Provenance chips: which sealed input and which model this table comes from.
    if (DATA.as_of) checks.push({ label: 'Snapshot ' + DATA.as_of + ' · sealed input', ok: true });
    if (DATA.model_version) checks.push({ label: 'Model ' + DATA.model_version, ok: true });
    var n = rows.length, i;
    if (HASFIT) {
      var bad = 0;
      for (i = 0; i < n; i++) {
        var rc = recompute(rows[i]);
        if (Math.abs(rc.implied - rows[i].implied_value_usd) > Math.max(1, rows[i].implied_value_usd * 0.001)) bad++;
      }
      checks.push({ label: (n - bad) + '/' + n + ' rows recomputed', ok: bad === 0 });
    } else checks.push({ label: 'rows recomputed (needs radar-6 data)', ok: null });
    var ranksOk = true, riseOk = true;
    for (i = 0; i < n; i++) {
      if (rows[i].rank !== i + 1) ranksOk = false;
      if (i && rows[i].implied_value_usd > rows[i - 1].implied_value_usd) riseOk = false;
    }
    checks.push({ label: 'ranks in order', ok: ranksOk });
    checks.push({ label: 'values never rise', ok: riseOk });
    if (isFinite(M.total_implied_usd)) {
      var sum = rows.reduce(function (a, r) { return a + (r.implied_value_usd || 0); }, 0);
      checks.push({ label: 'totals equal: ' + fmtMoney(sum), ok: Math.abs(sum - M.total_implied_usd) <= Math.max(1, M.total_implied_usd * 0.001) });
    } else checks.push({ label: 'totals equal', ok: null });
    if (M.checksum) {
      var cs = fnv1a(JSON.stringify(rows.map(function (r) { return [r.rank, r.slug, r.implied_value_usd]; })));
      checks.push({ label: 'protocol hash ' + cs + (cs === M.checksum ? ' = model' : ' ≠ model'), ok: cs === M.checksum });
    } else checks.push({ label: 'checksum', ok: null });
    var w = rows.filter(function (r) { return r.watchlist === true; }).length;
    checks.push({ label: 'watchlist ' + w + '/' + DATA.watchlist_size, ok: w === DATA.watchlist_size });
    if (Array.isArray(DATA.accounting)) {
      var tot = DATA.accounting.reduce(function (a, g) { return a + (g.count || 0); }, 0);
      checks.push({ label: 'ledger ' + tot + '/758', ok: tot === 758 });
    } else checks.push({ label: 'ledger 758/758', ok: null });
    return checks;
  }

  /* ---------- filtering + sorting ---------- */
  function isWatch(r) { return r.watchlist === true; }
  function tierOf(r) {
    if (isWatch(r)) return 'watchlist';
    return r.tvl_usd < DATA.floor_usd ? 'early' : 'offlist';
  }
  function matchRow(r, q) {
    if (state.cat !== 'all' && (r.category || 'Other') !== state.cat) return false;
    if (state.chain !== 'all' && !(r.chains || []).includes(state.chain)) return false;
    if (state.tier !== 'all' && tierOf(r) !== state.tier) return false;
    if (state.watch && !isWatch(r)) return false;
    if (state.vf !== 'all' && econRow(r).verdict !== state.vf) return false;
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
      case 'tvl': return r.tvl_usd;
      case 'change': return r.change_7d == null ? -Infinity : r.change_7d;
      case 'age': return r.age_days == null ? -1 : r.age_days;
      case 'odds': return oddsOf(r);
      case 'launch': return r.launch_value_usd || launchValue(r);
      case 'net': return econRow(r).net;
      case 'nph': return econRow(r).nph;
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

  /* static sections */
  function initStatic() {
    $('asof').textContent = 'Snapshot ' + DATA.as_of;
    $('source').textContent = 'Source: ' + DATA.source;
    $('foot-source').textContent = DATA.source + ', snapshot ' + DATA.as_of;
    // stats
    var nw = rows.filter(isWatch).length;
    $('s-ranked').innerHTML = rows.length + ' <small>· ' + nw + ' watchlist</small>';
    if (HASFIT) {
      $('s-miss').innerHTML = fmtX(M.value_miss_wf) + ' <small>vs ' + fmtX(M.value_miss_flat_wf) + ' flat</small>';
      $('s-range').innerHTML = Math.round(M.range_within_p2575 * 100) + '% <small>· ' + Math.round(M.range_within_p1090 * 100) + '%</small>';
      $('s-brier').innerHTML = M.odds_brier.toFixed(3) + ' <small>vs ' + M.odds_brier_base.toFixed(3) + ' base</small>';
      var tv = (M.terms_value || []), to = (M.terms_odds || []);
      var kv = tv.filter(function (t) { return t.kept; }).length, ko = to.filter(function (t) { return t.kept; }).length;
      $('s-terms').innerHTML = kv + ' of ' + tv.length + ' <small>· ' + ko + ' of ' + to.length + '</small>';
    } else ['s-miss', 's-range', 's-brier', 's-terms'].forEach(function (id) { $(id).textContent = '—'; });
    // formula line
    if (HASFIT) {
      var beta = M.odds_beta || [];
      var se = M.coef_se || {};
      var seTxt = function (v) { return isFinite(v) ? ' ± ' + v.toFixed(2) : ''; };
      $('formula').innerHTML = 'implied value = launch value × odds · launch value = exp(' + M.size_intercept.toFixed(2) + seTxt(se.size_intercept) + ' + ' + M.size_slope.toFixed(3) + seTxt(se.size_slope) + ' · ln TVL ' + (M.size_quad < 0 ? '− ' : '+ ') + Math.abs(M.size_quad).toFixed(3) + seTxt(se.size_quad) + ' · ln² TVL) × chains<sup>' + M.chain_coef.toFixed(3) + seTxt(se.chain_coef) + '</sup> · fit on ' + M.size_n + ' peers, R² ' + M.size_r2.toFixed(2) + ' &nbsp;·&nbsp; odds: 2-year survival forward f = (s(a+2) − s(a)) / (1 − s(a)), s = 0.75 logistic + 0.25 isotonic, Brier ' + M.odds_brier.toFixed(3) + ' (base ' + M.odds_brier_base.toFixed(3) + ', walk-forward ' + M.odds_brier_wf.toFixed(3) + ')';
      $('method-meta').textContent = 'Model ' + DATA.model_version + ': ln(mcap) = ' + M.size_intercept.toFixed(3) + ' ± ' + (isFinite(se.size_intercept) ? se.size_intercept.toFixed(2) : 'n/a') + ' + ' + M.size_slope.toFixed(3) + ' ± ' + (isFinite(se.size_slope) ? se.size_slope.toFixed(2) : 'n/a') + ' ln(TVL) ' + (M.size_quad < 0 ? '− ' : '+ ') + Math.abs(M.size_quad).toFixed(4) + ' ± ' + (isFinite(se.size_quad) ? se.size_quad.toFixed(3) : 'n/a') + ' ln(TVL)², × chains^' + M.chain_coef.toFixed(4) + ', no growth term (radar-5 growth² removed: sign-blind, coef 11.343 ± 10.212), on ' + M.size_n + ' live peers (R² ' + M.size_r2.toFixed(2) + '). Odds: survival forward 2y on ' + M.odds_n + ' dated peers (Brier ' + M.odds_brier.toFixed(3) + ', walk-forward ' + M.odds_brier_wf.toFixed(3) + '). Coefficient s.e. are bootstrap (100 refits, seed 7); the intercept, slope and quad are jointly determined (ln TVL ≈ 17–21), so their individual s.e. are wide — the curve is pinned where the data lives, not at ln TVL = 0.';
    } else {
      $('formula').textContent = 'implied value = launch value × launch odds (radar-6 fields not in this data file).';
      $('method-meta').textContent = 'Model ' + DATA.model_version + ': no radar-6 fit in this data file; the board still ranks by implied value.';
    }
    // accounting — split the single "Early, ranked" segment into early (below the
    // watchlist floor) and off-list (at or above it), computed from the rows so the
    // split can never drift from the board. Total stays 758; buildAccounting in
    // lib/model.ts is untouched.
    if (Array.isArray(DATA.accounting)) {
      var tot = DATA.accounting.reduce(function (a, g) { return a + (g.count || 0); }, 0);
      $('acct-note').textContent = 'all ' + tot + ' snapshot protocols in exactly one group';
      var nEarly = rows.filter(function (r) { return !isWatch(r) && r.tvl_usd < DATA.floor_usd; }).length;
      var nOff = rows.filter(function (r) { return !isWatch(r) && r.tvl_usd >= DATA.floor_usd; }).length;
      var acct = [];
      DATA.accounting.forEach(function (g) {
        if (g.label === 'Early, ranked') {
          acct.push({ label: 'Early, ranked', count: nEarly });
          acct.push({ label: 'Off-list, ranked', count: nOff });
        } else acct.push(g);
      });
      var colors = ['#34d399', '#2dd4bf', '#f59e0b', '#a3e635', '#fbbf24', '#94a3b8', '#f87171', '#c084fc', '#38bdf8', '#fb923c', '#a1a1aa', '#64748b'];
      $('acct-bar').innerHTML = acct.map(function (g, i) {
        return '<span style="width:' + (g.count / tot * 100).toFixed(2) + '%;background:' + colors[i % colors.length] + '"></span>';
      }).join('');
      $('acct-legend').innerHTML = acct.map(function (g, i) {
        return '<li><span class="sw" style="background:' + colors[i % colors.length] + '"></span>' + esc(g.label) + ' <b>' + g.count + '</b></li>';
      }).join('');
    } else {
      $('acct-note').textContent = 'accounting not in this data file';
    }
    // never ranked, named: the largest pre-token protocols the board leaves out
    var nr = DATA.never_ranked || [];
    $('never-list').innerHTML = nr.map(function (n) {
      return '<li><b>' + esc(n.name) + '</b> <span class="tvl">' + fmtMoney(n.tvl_usd) + '</span> — <span>' + esc(n.reason) + '</span></li>';
    }).join('');
    // verification strip
    $('verify').innerHTML = verify().map(function (c) {
      return '<span class="vchk ' + (c.ok === true ? 'ok' : c.ok === false ? 'bad' : 'na') + '">' + (c.ok === true ? '✓ ' : c.ok === false ? '✗ ' : '– ') + esc(c.label) + '</span>';
    }).join('');
    // evidence
    renderEvidence();
    // scatter chart (implied vs TVL)
    renderScatter();
    // filter options
    function opts(id, list, allLabel) {
      $(id).innerHTML = '<option value="all">' + allLabel + '</option>' + list.map(function (c) {
        return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
      }).join('');
    }
    opts('cat', Array.from(new Set(rows.map(function (r) { return r.category || 'Other'; }))).sort(), 'All categories');
    opts('chain', Array.from(new Set(rows.reduce(function (a, r) { return a.concat(r.chains || []); }, []))).sort(), 'All chains');
    $('cat').value = state.cat; $('chain').value = state.chain;
    syncEconControls();
  }
  function renderEvidence() {
    var grid = $('ev-grid');
    if (!HASFIT) { grid.innerHTML = '<p class="ev-none">Out-of-sample evidence ships with the radar-6 model.</p>'; return; }
    function termTable(title, terms, isBrier) {
      var kept = terms.filter(function (t) { return t.kept; }).length;
      var body = terms.map(function (t) {
        return '<tr><td>' + esc(t.term) + '</td><td class="num">' + (isBrier ? t.loo.toFixed(3) : fmtX(t.loo)) + '</td><td class="num">' + (isBrier ? t.wf.toFixed(3) : fmtX(t.wf)) + '</td><td class="' + (t.kept ? 'kept' : 'drop') + '">' + (t.kept ? 'kept' : 'tested, not kept') + '</td></tr>';
      }).join('');
      return '<div class="ev-block"><h3>' + title + ' <span class="ev-kept">' + kept + ' of ' + terms.length + ' kept</span></h3>' +
        '<table class="ev"><thead><tr><th scope="col">Term</th><th scope="col" class="num">LOO</th><th scope="col" class="num">Walk-fwd</th><th scope="col">Kept?</th></tr></thead><tbody>' + body + '</tbody></table></div>';
    }
    function pct1(v) { return isFinite(v) ? Math.round(v * 100) + '%' : 'n/a'; }
    var range = '<div class="ev-block"><h3>Is the printed range honest?</h3>' +
      '<table class="ev"><thead><tr><th scope="col">Share of real caps inside the band</th><th scope="col" class="num">Stated</th><th scope="col" class="num">In-sample</th><th scope="col" class="num">Leave-one-out</th><th scope="col" class="num">Walk-forward</th></tr></thead><tbody>' +
      '<tr><td>inside P25–P75</td><td class="num">50%</td><td class="num">' + pct1(M.range_within_p2575) + '</td><td class="num">' + pct1(M.range_loo_p2575) + '</td><td class="num">' + pct1(M.range_wf_p2575) + '</td></tr>' +
      '<tr><td>inside P10–P90</td><td class="num">80%</td><td class="num">' + pct1(M.range_within_p1090) + '</td><td class="num">' + pct1(M.range_loo_p1090) + '</td><td class="num">' + pct1(M.range_wf_p1090) + '</td></tr></tbody></table>' +
      '<p class="ev-note">Walk-forward the P10–P90 band holds only ' + pct1(M.range_wf_p1090) + ' of later listings (stated 80%) — later listings are harder to price than the fit admits. Each row&rsquo;s detail view shows its P5–P95 rank across 200 bootstrap refits of the whole model.</p>' +
      '<h3 class="ev-sub">The odds record</h3>' +
      '<table class="ev"><thead><tr><th scope="col">Years</th><th scope="col" class="num">Peers</th><th scope="col" class="num">Recorded</th></tr></thead><tbody>' +
      (M.odds_bands || []).map(function (b) {
        return '<tr><td>' + (b.max_years === null || b.max_years === undefined ? b.min_years + ' or more' : b.min_years + ' to ' + b.max_years) + '</td><td class="num">' + b.peers + '</td><td class="num">' + Math.round(b.record_share * 100) + '%</td></tr>';
      }).join('') + '</tbody></table></div>';
    var se = M.coef_se || {};
    var seBeta = Array.isArray(se.odds_beta) ? se.odds_beta : [];
    function coefRow(label, coef, err) {
      return '<tr><td>' + label + '</td><td class="num">' + (isFinite(coef) ? coef.toFixed(3) : 'n/a') + '</td><td class="num">' + (isFinite(err) ? '± ' + err.toFixed(3) : 'n/a') + '</td></tr>';
    }
    var coefBlock = '<div class="ev-block"><h3>Fitted coefficients ± bootstrap s.e.</h3>' +
      '<table class="ev"><thead><tr><th scope="col">Coefficient</th><th scope="col" class="num">Fit</th><th scope="col" class="num">s.e. (100 refits)</th></tr></thead><tbody>' +
      coefRow('Size intercept', M.size_intercept, se.size_intercept) +
      coefRow('Size slope, ln TVL', M.size_slope, se.size_slope) +
      coefRow('Size quad, ln² TVL', M.size_quad, se.size_quad) +
      coefRow('Chain coef, ln chains', M.chain_coef, se.chain_coef) +
      '<tr><td>Growth² coef, capped — removed in radar-6</td><td class="num">—</td><td class="num">—</td></tr>' +
      (M.odds_beta || []).map(function (b, i) {
        return coefRow('Odds beta[' + i + '] ' + ['const', 'age (years)', 'ln TVL', 'growth ±30%', 'category share'][i], b, seBeta[i]);
      }).join('') + '</tbody></table>' +
      '<p class="ev-note">Standard errors are bootstrap (100 refits, seed 7, resampling comparables and peers). The intercept, slope and quad are jointly determined, so their individual s.e. are wide. The radar-5 growth² coef (11.343 ± 10.212) was noisy enough to cover zero, and a paired bootstrap could not tell its ladder win from the baseline — so radar-6 removed the term instead of keeping it for a point-estimate win.</p></div>';
    grid.innerHTML = termTable('Value if it launches · typical miss', M.terms_value || [], false) +
      termTable('Token odds · Brier score', M.terms_odds || [], true) + range + coefBlock +
      '<p class="ev-note">Control: the placebo row in the value table is the next protocol&rsquo;s 7-day growth in slug order — it carries no signal about this protocol, so it must fail, and it does. A term is kept only when it lowers the miss in both tests. Rejected in radar-6 (lab-radar6): the capped growth² term (sign-blind, coef not significant, paired win is noise) and its signed-growth and |growth| replacements (both lose leave-one-out outright). Rejected in the lab and not re-tested here: Platt and isotonic calibration, Elastic Net, Weibull survival, Cook&rsquo;s-distance and Tukey robust fits, lnTVL × chains, and TVL Stability / Chain HHI (the snapshot has no TVL series and no TVL per chain, so neither can be computed). CRPS is not reported: none of the top 10 entries reports it.</p>';
  }

  /* Scatter: implied value vs TVL, log-log, with the fitted size curve (chain
   *  factor 1) and the P25-P75 residual band around it. A point's vertical gap
   *  from the curve is roughly its odds x chain factor. Pure inline SVG. */
  function renderScatter() {
    var host = $('scatter');
    if (!host) return;
    if (!HASFIT || !rows.length) { host.innerHTML = '<p class="ev-none">Scatter ships with the radar-6 model.</p>'; return; }
    var W = 1100, H = 260, PL = 62, PR = 14, PT = 12, PB = 34;
    var xs = rows.map(function (r) { return Math.log(r.tvl_usd); });
    var ys = rows.map(function (r) { return Math.log(r.implied_value_usd); });
    var x0 = Math.min.apply(null, xs) - 0.25, x1 = Math.max.apply(null, xs) + 0.25;
    var y0 = Math.min.apply(null, ys) - 0.35, y1 = Math.max.apply(null, ys) + 0.35;
    function X(v) { return PL + (v - x0) / (x1 - x0) * (W - PL - PR); }
    function Y(v) { return PT + (y1 - v) / (y1 - y0) * (H - PT - PB); }
    function curve(lt) { return M.size_intercept + M.size_slope * lt + M.size_quad * lt * lt; }
    var path = '', band = '';
    for (var i = 0; i <= 60; i++) {
      var lt = x0 + (x1 - x0) * i / 60;
      path += (i ? 'L' : 'M') + X(lt).toFixed(1) + ',' + Y(curve(lt)).toFixed(1);
    }
    for (i = 0; i <= 60; i++) {
      lt = x0 + (x1 - x0) * i / 60;
      band += (i ? 'L' : 'M') + X(lt).toFixed(1) + ',' + Y(curve(lt) + Math.log(M.resid_p75)).toFixed(1);
    }
    for (i = 60; i >= 0; i--) {
      lt = x0 + (x1 - x0) * i / 60;
      band += 'L' + X(lt).toFixed(1) + ',' + Y(curve(lt) + Math.log(M.resid_p25)).toFixed(1);
    }
    var grid = '';
    [1e7, 1e8, 1e9].forEach(function (t) {
      grid += '<line x1="' + X(Math.log(t)).toFixed(1) + '" y1="' + PT + '" x2="' + X(Math.log(t)).toFixed(1) + '" y2="' + (H - PB) + '" class="sc-grid"/>' +
        '<text x="' + X(Math.log(t)).toFixed(1) + '" y="' + (H - 12) + '" class="sc-tick">' + fmtMoney(t) + ' TVL</text>';
    });
    [1e6, 1e7].forEach(function (t) {
      grid += '<line x1="' + PL + '" y1="' + Y(Math.log(t)).toFixed(1) + '" x2="' + (W - PR) + '" y2="' + Y(Math.log(t)).toFixed(1) + '" class="sc-grid"/>' +
        '<text x="' + (PL - 8) + '" y="' + (Y(Math.log(t)) + 4).toFixed(1) + '" class="sc-tick sc-y">' + fmtMoney(t) + '</text>';
    });
    var tierColor = { watchlist: '#34d399', early: '#60a5fa', offlist: '#f59e0b' };
    var dots = rows.map(function (r) {
      return '<circle cx="' + X(Math.log(r.tvl_usd)).toFixed(1) + '" cy="' + Y(Math.log(r.implied_value_usd)).toFixed(1) +
        '" r="3" fill="' + tierColor[tierOf(r)] + '"><title>' + esc(r.name) + ' — TVL ' + fmtMoney(r.tvl_usd) + ', implied ' + fmtMoney(r.implied_value_usd) + '</title></circle>';
    }).join('');
    var wf = isFinite(M.range_wf_p2575) ? Math.round(M.range_wf_p2575 * 100) : 56;
    var ins = isFinite(M.range_within_p2575) ? Math.round(M.range_within_p2575 * 100) : 50;
    $('sc-note').textContent = 'Each dot is one of the 199 ranked protocols (log scales). The curve is the fitted size curve at one chain; the band is P25–P75 of model residuals (in-sample ' + ins + '%, walk-forward ' + wf + '%) — ×' + M.resid_p25.toFixed(3) + ' to ×' + M.resid_p75.toFixed(3) + ', about 9x wide. A dot below the curve is held down by its odds and chain factor.';
    host.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Scatter of implied value against TVL, 199 protocols">' +
      grid + '<path d="' + band + 'Z" class="sc-band"/>' + '<path d="' + path + '" class="sc-curve"/>' + dots + '</svg>' +
      '<p class="sc-legend"><span><i style="background:#34d399"></i>Watchlist (40)</span><span><i style="background:#60a5fa"></i>Early (138)</span><span><i style="background:#f59e0b"></i>Off-list (21)</span><span><i class="sc-line"></i>Size curve, 1 chain</span><span><i class="sc-band-sw"></i>P25–P75 residual band</span></p>';
  }

  /* board rendering */
  function changeCell(v) {
    if (v == null) return '<span class="na">n/a</span>';
    return '<span class="' + (v >= 0 ? 'pos' : 'neg') + '">' + fmtPct(v) + '</span>';
  }
  function oddsCell(r) {
    var o = oddsOf(r), pc = Math.round(o * 100);
    if (!HASFIT) return '<span class="na">n/a</span>';
    return '<span class="odds"><span class="obar"><i style="width:' + pc + '%"></i></span>' + pc + '%</span>';
  }
  function renderBoard() {
    var list = sorted(filtered(rows));
    var tb = $('tbody');
    var farm = 0, marg = 0, skip = 0;
    rows.forEach(function (r) { var v = econRow(r).verdict; if (v === 'farm') farm++; else if (v === 'marginal') marg++; else skip++; });
    $('s-farm').innerHTML = '<b>' + farm + '</b> <small>of ' + rows.length + ' · ' + marg + ' marginal · ' + skip + ' skip</small>';
    $('empty').hidden = list.length > 0;
    $('board-table').style.display = list.length ? '' : 'none';
    tb.innerHTML = list.map(function (r) {
      var e = econRow(r), ch = r.chains || [];
      var lv = r.launch_value_usd || launchValue(r);
      var p25 = r.implied_p25_usd, p75 = r.implied_p75_usd;
      var range = (isFinite(p25) && isFinite(p75)) ? '<span class="psub">' + fmtMoney(p25) + '–' + fmtMoney(p75) + '</span>' : '';
      return '<tr tabindex="0" data-slug="' + esc(r.slug) + '"' + (state.slug === r.slug ? ' aria-current="true"' : '') + '>' +
        '<td><span class="rank">' + r.rank + '</span></td>' +
        '<td><span class="pname">' + esc(r.name) + (isWatch(r) ? '<span class="badge">Watchlist</span>' : '') + (tierOf(r) === 'offlist' ? '<span class="badge off">Off-list</span>' : '') + '</span>' +
        '<span class="psub">' + esc(r.category || 'Other') + ' · ' + esc(ch[0] || '—') + '</span></td>' +
        '<td class="num">' + fmtMoney(r.tvl_usd) + '</td>' +
        '<td class="num">' + changeCell(r.change_7d) + '</td>' +
        '<td class="num">' + esc(fmtAge(r.age_days)) + '</td>' +
        '<td class="num">' + oddsCell(r) + '</td>' +
        '<td class="num">' + fmtMoney(lv) + '</td>' +
        '<td class="num"><span class="implied">' + fmtMoney(r.implied_value_usd) + '</span>' + range + '</td>' +
        '<td class="num"><span class="verdict v-' + e.verdict + '">' + vLabel(e.verdict) + '</span><span class="psub">' + fmtSigned(e.net) + ' · ' + fmtMoney(e.costs) + '</span></td>' +
        '<td class="num"><span class="' + (e.nph >= 0 ? 'pos' : 'neg') + '">' + fmtSigned(e.nph) + '</span></td>' +
        '<td>' + esc(planLabel(r)) + '</td></tr>';
    }).join('');
    $('count').innerHTML = '<b>' + list.length + '</b> of ' + rows.length + ' rows' +
      (state.vf !== 'all' ? ' · ' + vLabel(state.vf) + ' only' : '') +
      (state.watch ? ' · watchlist only' : '') + (state.q ? ' · matching \u201c' + esc(state.q) + '\u201d' : '');
  }
  function renderLive() {
    var list = filtered(live);
    $('live-tbody').innerHTML = list.map(function (r) {
      var ratio = (r.mcap_usd != null && r.tvl_usd) ? r.mcap_usd / r.tvl_usd : null;
      return '<tr><td><span class="pname">' + esc(r.name) + '</span><span class="psub">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || 'Other') + '</td><td>' + esc((r.chains || []).join(', ')) + '</td>' +
        '<td class="num">' + fmtMoney(r.tvl_usd) + '</td>' +
        '<td class="num">' + changeCell(r.change_7d) + '</td>' +
        '<td class="num"><span class="implied">' + fmtMoney(r.mcap_usd) + '</span></td>' +
        '<td class="num">' + fmtX(ratio) + '</td></tr>';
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
    $('econ').style.display = pre ? '' : 'none';
    if (pre) renderBoard(); else renderLive();
  }

  /* export */
  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function exportRows(asCsv) {
    var list = sorted(filtered(rows));
    function vals(r) {
      var e = econRow(r);
      return [r.rank, r.slug, r.name, r.category, (r.chains || []).join(';'), r.tvl_usd, r.change_7d, r.age_days,
        oddsOf(r), r.launch_value_usd || Math.round(launchValue(r)),
        r.implied_value_usd, r.implied_p25_usd, r.implied_p75_usd, r.rank_p5, r.rank_p95, e.verdict,
        +e.slice.toFixed(2), +e.costs.toFixed(2), +e.net.toFixed(2), +e.nph.toFixed(2)];
    }
    var head = ['rank', 'slug', 'name', 'category', 'chains', 'tvl_usd', 'change_7d', 'age_days', 'launch_odds', 'launch_value_usd', 'implied_value_usd', 'implied_p25_usd', 'implied_p75_usd', 'rank_p5', 'rank_p95', 'verdict', 'slice_usd', 'costs_usd', 'net_usd', 'net_per_hour_usd'];
    if (asCsv) {
      var csv = head.join(',') + '\n' + list.map(function (r) {
        return vals(r).map(function (v) {
          v = v === null || v === undefined ? '' : String(v);
          return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
        }).join(',');
      }).join('\n');
      download('token-radar-board.csv', csv, 'text/csv');
    } else {
      var objs = list.map(function (r) {
        var o = {}, v = vals(r); head.forEach(function (k, i) { o[k] = v[i]; }); return o;
      });
      download('token-radar-board.json', JSON.stringify({ as_of: DATA.as_of, model_version: DATA.model_version, ticket_usd: econ.ticket, drop_share: econ.drop, horizon_weeks: econ.hor, tbill_rate: econ.tbill, rows: objs }), 'application/json');
    }
  }

  /* Break-even and sensitivity for one row, at the current econ settings.
   *  Break-even odds: the launch odds at which the slice exactly covers gas +
   *  forgone T-bill (slice = launch value x odds x drop x ticket / TVL).
   *  Break-even launch value: the launch value at which the same holds at the
   *  row's own odds. The sensitivity table is the net at each drop share x
   *  ticket combination (same horizon and T-bill as the verdict above). */
  function breakEvenHtml(row, e) {
    var unit = (econ.drop * econ.ticket) / row.tvl_usd; // slice per unit of (launch value x odds)
    var lv = row.launch_value_usd || launchValue(row);
    var beOdds = unit > 0 && lv > 0 ? e.costs / (lv * unit) : null;
    var beLaunch = unit > 0 && oddsOf(row) > 0 ? e.costs / (oddsOf(row) * unit) : null;
    return '<div class="math">' +
      mr('Break-even odds <span class="m">odds at which slice = gas + T-bill</span>', isFinite(beOdds) ? (beOdds > 1 ? '> 100% — never breaks even at this ticket' : Math.round(beOdds * 100) + '% (now ' + Math.round(oddsOf(row) * 100) + '%)') : 'n/a') +
      mr('Break-even launch value <span class="m">at the row&rsquo;s own odds</span>', isFinite(beLaunch) ? fmtMoney(beLaunch) + ' (now ' + fmtMoney(lv) + ')' : 'n/a') + '</div>';
  }
  function sensHtml(row) {
    var drops = [0.035, 0.07, 0.14];
    var tickets = [1000, 5000, 25000];
    function netAt(drop, ticket) {
      var slice = row.implied_value_usd * drop * (ticket / row.tvl_usd);
      var gas = econ.gasS + econ.gasW * econ.hor + econ.gasC;
      var opp = ticket * econ.tbill * (econ.hor / 52);
      return slice - gas - opp;
    }
    var head = '<tr><th scope="col">Net · drop \\ ticket</th>' + tickets.map(function (t) {
      return '<th scope="col" class="num">$' + t.toLocaleString('en-US') + '</th>';
    }).join('') + '</tr>';
    var body = drops.map(function (d) {
      return '<tr><td>' + (d * 100).toFixed(1) + '%</td>' + tickets.map(function (t) {
        var n = netAt(d, t);
        return '<td class="num"><span class="' + (n >= 0 ? 'pos' : 'neg') + '">' + fmtSigned(n) + '</span></td>';
      }).join('') + '</tr>';
    }).join('');
    return '<h3 class="ev-sub">Sensitivity — net at each drop share × ticket</h3>' +
      '<p class="comp-note">Same horizon (' + econ.hor + ' weeks) and T-bill (' + (econ.tbill * 100).toFixed(0) + '%) as the verdict above. Change the ticket, drop share or horizon in the board controls and this table recomputes.</p>' +
      '<table class="comp"><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
  }

  /* detail dialog */
  var dialog = $('detail');
  function openDetail(slug) {
    var row = rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.slug = slug;
    writeHash();
    var e = econRow(row);
    var comps = live.filter(function (l) { return l.category === row.category; })
      .sort(function (a, b) { return (b.mcap_usd || 0) - (a.mcap_usd || 0); });
    var compsShown = comps.slice(0, 5);
    var compRows = compsShown.map(function (l) {
      var ratio = (l.mcap_usd !== null && l.mcap_usd !== undefined && l.tvl_usd) ? l.mcap_usd / l.tvl_usd : null;
      return '<tr><td>' + esc(l.name) + '</td><td class="num">' + fmtMoney(l.tvl_usd) + '</td>' +
        '<td class="num">' + fmtMoney(l.mcap_usd) + '</td><td class="num">' + fmtX(ratio) + '</td></tr>';
    }).join('');
    var steps = farmSteps(row).map(function (s) {
      return '<li>' + esc(s.text) + '<span class="cost"><b>Cost:</b> ' + esc(s.cost) + ' · <b>Time:</b> ' + esc(s.time) + '</span></li>';
    }).join('');
    var mathHtml, matchHtml;
    if (HASFIT) {
      var rc = recompute(row);
      var match = Math.abs(rc.implied - row.implied_value_usd) <= Math.max(1, row.implied_value_usd * 0.001);
      var ceN = (M.category_effect_n || {})[row.category || ''];
      var p25 = row.implied_p25_usd, p75 = row.implied_p75_usd;
      var beta = M.odds_beta || [];
      var lt = Math.log(row.tvl_usd);
      var oddsRows = '';
      if (beta.length === 5 && isFinite(row.odds_logit)) {
        var g = Math.min(0.30, Math.max(-0.30, Math.min(120, Math.max(-60, isFinite(row.change_7d) ? row.change_7d : 0)) / 100));
        var ageY = isFinite(row.age_years) ? row.age_years : (isFinite(row.age_days) ? row.age_days / 365.25 : 0);
        oddsRows = mr('Log-odds <span class="m">' + beta[0].toFixed(2) + ' + ' + beta[1].toFixed(2) + '·age ' + ageY.toFixed(1) + 'y + ' + beta[2].toFixed(2) + '·ln TVL ' + (beta[3] < 0 ? '− ' : '+ ') + Math.abs(beta[3]).toFixed(2) + '·growth (±30%: ' + (g * 100).toFixed(0) + '%) + ' + beta[4].toFixed(2) + '·category share</span>', row.odds_logit.toFixed(2)) +
          mr('Category share <span class="m">' + esc(row.category || 'Other') + ' peers that record a token, shrunk with prior k = ' + (isFinite(M.odds_cat_prior) ? M.odds_cat_prior : 100) + '</span>', (isFinite(row.odds_cat_share) ? Math.round(row.odds_cat_share * 100) + '%' : 'n/a')) +
          (isFinite(row.odds_s) ? mr('s(a) — has a token by this age <span class="m">0.75 logistic + 0.25 isotonic per category</span>', Math.round(row.odds_s * 100) + '%') : '') +
          (isFinite(row.odds_s2) ? mr('s(a+2) — has a token 2 years later', Math.round(row.odds_s2 * 100) + '%') : '') +
          mr('Forward odds f = (s(a+2) − s(a)) / (1 − s(a)) <span class="m">gains a token within 2 years, given none yet</span>', Math.round(rc.odds * 100) + '%');
      } else if (isFinite(row.age_days)) {
        var b = bandFor(isFinite(row.age_years) ? row.age_years : (row.age_days || 0) / 365.25);
        oddsRows = mr('Launch odds <span class="m">' + (b ? (b.max_years == null ? b.min_years + 'y+' : b.min_years + '–' + b.max_years + 'y') + ' · ' + Math.round(b.record_share * 100) + '% of ' + b.peers + ' peers' : 'no band') + '</span>', Math.round(rc.odds * 100) + '%');
      } else {
        oddsRows = mr('Launch odds <span class="m">no listed date — base rate of ' + M.odds_n + ' dated peers</span>', Math.round(rc.odds * 100) + '%');
      }
      mathHtml = '<div class="math">' +
        mr('TVL', fmtMoney(row.tvl_usd)) +
        mr('Size curve <span class="m">exp(' + M.size_intercept.toFixed(2) + ' + ' + M.size_slope.toFixed(3) + ' · ln TVL ' + (M.size_quad < 0 ? '− ' : '+ ') + Math.abs(M.size_quad).toFixed(3) + ' · ln² TVL)</span>', fmtMoney(rc.size)) +
        mr('× Chain factor <span class="m">' + chainCountOf(row) + ' chain(s) · coef ' + M.chain_coef.toFixed(3) + '</span>', rc.cf.toFixed(3) + 'x') +
        mr('× Category effect <span class="m">' + esc(row.category || 'Other') + (isFinite(ceN) ? ', ' + ceN + ' live peer(s)' : ', no live peer') + ' — tested, not kept</span>', rc.ce.toFixed(3) + 'x') +
        mr('= Launch value, if it launches', fmtMoney(rc.launch)) +
        oddsRows +
        mr('× Launch odds', Math.round(rc.odds * 100) + '%') +
        mr('= Implied value', fmtMoney(row.implied_value_usd)) +
        ((isFinite(p25) && isFinite(p75)) ? mr('Honest range P25–P75', fmtMoney(p25) + ' – ' + fmtMoney(p75)) : '') +
        ((isFinite(row.rank_p5) && isFinite(row.rank_p95)) ? mr('Bootstrap rank range <span class="m">P5–P95 across 200 refits of the whole model</span>', 'rank ' + row.rank_p5 + '–' + row.rank_p95) : '') + '</div>';
      matchHtml = '<span class="match ' + (match ? 'ok' : 'bad') + '">' + (match
        ? 'Recomputed from the snapshot figures: ' + fmtMoney(rc.implied) + ' — matches the board.'
        : 'Recomputed: ' + fmtMoney(rc.implied) + ' — differs from the board figure ' + fmtMoney(row.implied_value_usd) + '.') + '</span>';
    } else {
      mathHtml = '<p class="comp-note">This data file predates radar-6; no fitted breakdown. Board implied value: <b>' + fmtMoney(row.implied_value_usd) + '</b>.</p>';
      matchHtml = '';
    }
    var compNote = 'Category effect ' + esc(row.category || 'Other') + ': ' + catEffect(row).toFixed(3) + 'x — tested, not kept, so the multiple applied above is 1.00x' +
      (comps.length ? ', from the ' + (comps.length > 5 ? 'largest 5 of ' + comps.length : comps.length) + ' live protocol(s) in this category below.' : '. No live peer in this category.');
    var nearest = live.slice().sort(function (a, b) {
      return Math.abs(Math.log(a.tvl_usd) - Math.log(row.tvl_usd)) - Math.abs(Math.log(b.tvl_usd) - Math.log(row.tvl_usd));
    }).slice(0, 5);
    var nearRows = nearest.map(function (l) {
      var ratio = (l.mcap_usd !== null && l.mcap_usd !== undefined && l.tvl_usd) ? l.mcap_usd / l.tvl_usd : null;
      return '<tr><td>' + esc(l.name) + '</td><td class="num">' + fmtMoney(l.tvl_usd) + '</td>' +
        '<td class="num">' + fmtMoney(l.mcap_usd) + '</td><td class="num">' + fmtX(ratio) + '</td></tr>';
    }).join('');
    $('detail-body').innerHTML =
      '<div class="d-head"><div><p class="d-kicker">Rank ' + row.rank + ' of ' + rows.length +
      (isWatch(row) ? ' · Watchlist' : '') + '</p><h2 id="detail-title">' + esc(row.name) + '</h2>' +
      '<p class="d-sub">' + esc(row.category || 'Other') + ' · ' + esc((row.chains || []).join(', ') || 'no chain listed') + '</p></div>' +
      '<button type="button" class="d-close" id="d-close" aria-label="Close details">Close</button></div>' +
      '<section class="d-sec" aria-label="Implied value breakdown"><h3>Implied value — the math</h3>' + mathHtml + matchHtml + '</section>' +
      '<p class="bear">' + esc(bearCase(row)) + '</p>' +
      '<section class="d-sec" aria-label="Key facts"><h3>Key facts</h3><dl class="facts">' +
      [['TVL', fmtMoney(row.tvl_usd)], ['7-day change', fmtPct(row.change_7d)], ['Age, no token', fmtAge(row.age_days)], ['First listed', row.listed_at || 'unknown'], ['Token odds', HASFIT ? Math.round(oddsOf(row) * 100) + '%' : 'n/a']].map(function (f) {
        return '<div class="fact"><dt>' + f[0] + '</dt><dd>' + esc(f[1]) + '</dd></div>';
      }).join('') + '</dl></section>' +
      '<section class="d-sec" aria-label="Verdict"><h3>Verdict — net of fees</h3>' +
      '<p>Ticket $' + econ.ticket.toLocaleString('en-US') + ' · drop ' + (econ.drop * 100).toFixed(1) + '% · ' + econ.hor + ' weeks · T-bill ' + (econ.tbill * 100).toFixed(0) + '%. FARM when the net clears $25 (about one hour of work at the $25/hour bar); MARGINAL when the net is within $25 of break-even either way; SKIP when it loses more than $25 to the T-bill.</p>' +
      '<div class="math">' +
      mr('Your slice <span class="m">implied × drop × ticket / TVL</span>', fmtMoney(e.slice)) +
      mr('Gas <span class="m">setup $' + econ.gasS + ' + $' + econ.gasW + ' / week + $' + econ.gasC + ' claim</span>', fmtMoney(e.gas)) +
      mr('Opportunity <span class="m">ticket × T-bill × horizon</span>', fmtMoney(e.opp)) +
      mr('= Net', fmtSigned(e.net)) +
      mr('Net per hour <span class="m">' + e.hours.toFixed(2) + ' h of work</span>', fmtSigned(e.nph)) + '</div>' +
      '<span class="match ' + (e.verdict === 'farm' ? 'ok' : e.verdict === 'marginal' ? 'warn' : 'bad') + '">' + vLabel(e.verdict) + ' — net ' + fmtSigned(e.net) + ' (' + fmtSigned(e.nph) + ' / hour)</span>' +
      breakEvenHtml(row, e) + sensHtml(row) + '</section>' +
      '<section class="d-sec" aria-label="Farm plan"><h3>Farm plan — 6 steps</h3>' +
      '<ol class="steps">' + steps + '</ol></section>' +
      '<section class="d-sec" aria-label="Same-category comparables"><h3>Same-category comparables</h3>' +
      (comps.length
        ? '<table class="comp"><thead><tr><th scope="col">Live protocol</th><th scope="col" class="num">TVL</th><th scope="col" class="num">Market cap</th><th scope="col" class="num">Mcap / TVL</th></tr></thead><tbody>' + compRows + '</tbody></table>' + '<p class="comp-note">' + compNote + '</p>'
        : '<p class="comp-note">' + compNote + '</p>') +
      '</section>' +
      '<section class="d-sec" aria-label="Nearest priced peers"><h3>Nearest priced peers</h3>' +
      '<p class="comp-note">Live-token protocols closest to this TVL — the market&rsquo;s own prices at this size, whatever their category.</p>' +
      '<table class="comp"><thead><tr><th scope="col">Live protocol</th><th scope="col" class="num">TVL</th><th scope="col" class="num">Market cap</th><th scope="col" class="num">Mcap / TVL</th></tr></thead><tbody>' + nearRows + '</tbody></table></section>';
    $('d-close').addEventListener('click', function () { if (dialog.close) dialog.close(); else dialog.removeAttribute('open'); });
    if (dialog.showModal) { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
    renderBoard();
  }
  dialog.addEventListener('close', function () {
    if (state.slug) { state.slug = null; writeHash(); renderBoard(); }
  });
  dialog.addEventListener('click', function (e) { if (e.target === dialog) dialog.close(); });

  /* econ controls */
  function press(attr, v) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-' + attr + ']'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-' + attr) == v ? 'true' : 'false');
    });
  }
  function syncEconControls() {
    press('ticket', econ.ticket); press('drop', econ.drop); press('tbill', econ.tbill); press('vf', state.vf);
    $('hor').value = econ.hor;
    $('hor-out').textContent = econ.hor + ' wk';
    $('dep').value = econ.ticket;
    $('dep-out').textContent = '$' + econ.ticket.toLocaleString('en-US');
    $('drop').value = Math.round(econ.drop * 1000) / 10;
    $('drop-out').textContent = (econ.drop * 100).toFixed(1) + '%';
  }
  function econChanged() { writeHash(); syncEconControls(); renderTabs(); }

  /* events */
  function seg(attr, fn) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-' + attr + ']'), function (b) {
      b.addEventListener('click', function () { fn(b.getAttribute('data-' + attr)); econChanged(); });
    });
  }
  $('q').addEventListener('input', function (e) { state.q = e.target.value; writeHash(); renderTabs(); });
  $('cat').addEventListener('change', function (e) { state.cat = e.target.value; writeHash(); renderTabs(); });
  $('chain').addEventListener('change', function (e) { state.chain = e.target.value; writeHash(); renderTabs(); });
  $('tier').addEventListener('change', function (e) { state.tier = e.target.value; writeHash(); renderTabs(); });
  $('watch').addEventListener('change', function (e) { state.watch = e.target.checked; writeHash(); renderTabs(); });
  $('clear-filters').addEventListener('click', function () {
    state.q = ''; state.cat = 'all'; state.chain = 'all'; state.tier = 'all'; state.watch = false; state.vf = 'all';
    $('q').value = ''; $('cat').value = 'all'; $('chain').value = 'all'; $('tier').value = 'all'; $('watch').checked = false;
    writeHash(); syncEconControls(); renderTabs();
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (b) {
    b.addEventListener('click', function () { state.tab = b.getAttribute('data-tab'); writeHash(); renderTabs(); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('#board-table thead button'), function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-sort');
      if (state.sort === k) state.dir = -state.dir;
      else { state.sort = k; state.dir = (k === 'name') ? 1 : -1; }
      renderBoard();
    });
  });
  seg('vf', function (v) { state.vf = v; });
  seg('ticket', function (v) { econ.ticket = +v; });
  seg('drop', function (v) { econ.drop = +v; });
  seg('tbill', function (v) { econ.tbill = +v; });
  $('hor').addEventListener('input', function (e) { econ.hor = +e.target.value; econChanged(); });
  $('dep').addEventListener('input', function (e) { econ.ticket = +e.target.value; econChanged(); });
  $('drop').addEventListener('input', function (e) { econ.drop = +e.target.value / 100; econChanged(); });
  $('reset-econ').addEventListener('click', function () {
    econ.ticket = DEF.ticket; econ.drop = DEF.drop; econ.hor = DEF.hor; econ.tbill = DEF.tbill; econChanged();
  });
  $('csv').addEventListener('click', function () { exportRows(true); });
  $('json').addEventListener('click', function () { exportRows(false); });
  $('tbody').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });
  $('tbody').addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var tr = e.target.closest('tr[data-slug]');
    if (tr) { e.preventDefault(); openDetail(tr.getAttribute('data-slug')); }
  });
  window.addEventListener('hashchange', function () { readHash(); syncControls(); syncEconControls(); renderTabs(); if (state.slug) openDetail(state.slug); });

  function syncControls() {
    $('q').value = state.q;
    $('cat').value = state.cat;
    $('chain').value = state.chain;
    $('tier').value = state.tier;
    $('watch').checked = state.watch;
  }

  readHash();
  initStatic();
  syncControls();
  renderTabs();
  if (state.slug) openDetail(state.slug);
})();
