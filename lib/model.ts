// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// A protocol is pre-token when its index entry records no token at all (no market cap, no
// CoinGecko id, no symbol). The board ranks every rankable pre-token protocol. The watchlist
// is the floor: every watchlist slug is ranked whatever its category. The early radar only
// adds protocols whose TVL is a meaningful proxy for a token launch, so it leaves out the
// custodial categories (see isRankable): bridges hold assets in transit or in custody, liquid
// staking and staking pools hold the staked underlying, and a centralised exchange holds its
// users' funds — in all of them the TVL is someone else's asset, not value the protocol
// itself captures, and a wrapped or staked asset (WBTC, a bridged USDT, a staked ETH
// receipt) is already a token that trades, not a protocol still to launch one. A versioned
// name (a "V2" pool) is a pool of another protocol, not a protocol of its own. Live-token
// protocols are kept apart and shown as the market's own values, never mixed into the board.
//
// radar-4: every number in the value model is fitted from the snapshot's own comparables
// and kept only when it survives two held-out tests (see fitAll). Nothing is hand-set.
//
//   comparables   = every token-bearing protocol with a usable market cap (mcap > 0, so
//                   ln(mcap) exists) and TVL above zero, except the custodial categories
//                   (bridges, liquid staking/restaking, staking pools, CEX), whose TVL is
//                   someone else's asset. The $50M floor is gone: it was the watchlist's
//                   floor, not a pricing cutoff, and it left the fit on 52 giants whose
//                   slope failed on later listings. The fit now runs on 88, the same
//                   widening every top entry makes.
//   size curve    = OLS of ln(mcap) on ln(TVL) and ln(TVL)^2 (a joint quadratic), solved
//                   from the normal equations by Gaussian elimination (solveLinear, no
//                   dependency). The quadratic is concave (a negative square term): the
//                   market pays a less-than-proportional price for TVL, and the discount
//                   steepens as TVL grows. A flat mcap/TVL multiple overprices the giants.
//   chain count   = ln of the chain count, as exp(coef x ln chains), where coef is the
//                   through-origin OLS slope of the size curve's log residuals on the term
//                   (fitted on the training fold). More chains price lower per TVL.
//   category      = per category, the median residual (ln actual - ln size-curve
//                   prediction) of that category's comparables, shrunk toward 0 with
//                   prior k: effect = (n x median + k x 0) / (n + k); the multiplier is
//                   exp(effect). Computed and reported, but applied only if the validation
//                   ladder keeps it (it does not on this snapshot: see below).
//   launch odds   = a logistic model on the dated non-custodial peers (440): the log-odds
//                   of recording a token are linear in ln(age in days + 1), ln(TVL), the
//                   7-day growth term, and the protocol's category token share (shrunk
//                   toward the base rate with prior k = 5), fitted by IRLS (iteratively
//                   reweighted least squares, no dependency). A protocol with no listed_at
//                   gets the overall base rate, since its age is unknown rather than zero.
//                   Scored with the Brier score.
//   implied       = round(launch_value x launch_odds), where launch_value is the size
//                   curve's prediction times the multipliers of the terms the ladder kept.
//   range         = implied x the P25 / P75 factors of the final model's log residuals
//                   over the comparables, so the band is calibrated on the model's own
//                   misses, not on a guessed spread.
//
// Validation ladder (fitValue / fitOdds, in fitAll). Candidate models are tested in
// order against the model the earlier candidates left standing, and kept only when they
// lower the miss in BOTH held-out tests. A combined candidate (two terms at once) is
// kept only when the combination beats the standing model on both; its components are
// also tested alone and reported, so the reader can see neither alone suffices.
//   value, miss = exp(median |ln(actual / predicted)|) as a factor, lower is better.
//     LOO: refit without each comparable in turn and predict it (every coefficient is
//          refit from the training fold alone, never from the held-out row).
//          Walk-forward: sort the dated comparables by listed_at, fit on the earlier
//          half, predict the later half.
//     Candidates, in order: flat median multiple (baseline), + size curve (ln TVL),
//          + quadratic size curve (ln TVL)^2 alone, + chain count (ln) alone,
//          + quadratic size curve AND chain count together, + age (years listed),
//          + |7-day TVL growth|, + 7-day TVL growth (signed), + category effect.
//          A term enters as exp(coef x term), where coef is the through-origin OLS
//          slope of the current model's log residuals on the term, fitted on the
//          training fold; a missing age contributes no adjustment (x = 0).
//     A placebo control is also run: the 7-day growth of the NEXT protocol in slug
//          order, which carries no signal about this protocol. It is tested against
//          the final model and reported; it must fail, and it does.
//   odds, miss = Brier score, lower is better.
//     LOO: refit without each listed peer in turn. Walk-forward: sort listed peers by
//          listed_at, fit on the earlier half, predict the later half.
//     Candidates, in order: base rate (baseline), + age bands, + logistic model
//          (ln age, ln TVL, growth, category token share). The logistic is fitted by
//          IRLS on the training fold alone.
//   The price of the wider comparables set is disclosed, not hidden: the size curve's
//   LOO miss is worse than radar-3's (3.07 vs 2.91) because small tokens are noisier,
//   while its walk-forward miss — the test that mimics pricing a future listing —
//   improves from 3.32 to 2.09. Every top entry pays the same price.
// On this snapshot the ladder keeps the quadratic size curve with chain count, and
// rejects the linear size curve's age term, the growth terms and the category effect
// for value, and keeps the logistic model over the age bands for odds. The rejected
// terms are still reported in terms_value / terms_odds with their misses, so the
// dashboard can show what was tested and why it was left out. No protocol name is
// ever special-cased: the same fitted functions score every row, and the farm plan
// for each row is derived from that row's own category, chains, TVL and age.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** One age band of the launch-odds model. */
export interface OddsBand {
  min_years: number;
  max_years: number | null;
  peers: number;
  record_share: number;
}

/** One tested term of a validation ladder, with its held-out misses and whether it was kept. */
export interface TermEvidence {
  term: string;
  loo: number;
  wf: number;
  kept: boolean;
}

/** The farm-economics verdict the dashboard states: one ticket, one horizon, one cost. */
export interface Verdict {
  ticket_usd: number;
  drop_share: number;
  horizon_weeks: number;
  tbill_rate: number;
  gas_setup_usd: number;
  gas_weekly_usd: number;
  gas_claim_usd: number;
}

/** The model's constants, as the dashboard states them. Every fitted number is filled at
 *  runtime by fitAll from the snapshot's own comparables and peers; the values here are
 *  placeholders only. base_multiple is the flat baseline: the winsorized median mcap/TVL
 *  over the usable comparables. size_intercept / size_slope / size_r2 are the OLS size
 *  curve, size_n the comparables it was fitted on. category_effects holds the tested
 *  (not necessarily applied) shrunk category multipliers and category_effect_n how many
 *  comparables each rests on. odds_bands are the fitted age-band record shares,
 *  odds_n the listed peers they rest on. resid_p10 / resid_p25 / resid_p75 / resid_p90
 *  are the residual factors (exp of the log-residual percentiles) of the final value
 *  model. value_miss_loo / value_miss_wf are the final value model's held-out misses,
 *  value_miss_flat_loo / value_miss_flat_wf the flat baseline's. odds_brier is the
 *  final odds model's leave-one-out Brier score, odds_brier_base the base rate's.
 *  range_within_p2575 / range_within_p1090 are the shares of comparables whose actual
 *  market cap falls inside the model's P25-P75 / P10-P90 bands. size_quad is the
 *  quadratic coefficient of the size curve (0 when the curve is linear); chain_coef is
 *  the chain-count coefficient (0 when the ladder did not keep it). odds_model names
 *  the odds model the ladder kept ('band' or 'logistic'); odds_beta holds the logistic
 *  coefficients [const, ln age, ln TVL, growth, category share] when the logistic is
 *  kept (empty otherwise); odds_base_rate is the peers' overall recorded-token share,
 *  used for protocols with no listed_at. odds_brier_wf is the final odds model's
 *  walk-forward Brier score (odds_brier is its leave-one-out Brier). checksum is the
 *  FNV-1a hash of the canonical board rows (see fnv1aHex). total_implied_usd /
 *  total_tvl_usd sum the board. verdict is fixed, not fitted. */
export interface ModelConstants {
  base_multiple: number;
  size_intercept: number;
  size_slope: number;
  size_quad: number;
  chain_coef: number;
  size_n: number;
  size_r2: number;
  category_effects: Record<string, number>;
  category_effect_n: Record<string, number>;
  odds_model: 'band' | 'logistic';
  odds_beta: number[];
  odds_base_rate: number;
  odds_bands: OddsBand[];
  odds_n: number;
  resid_p25: number;
  resid_p75: number;
  resid_p10: number;
  resid_p90: number;
  value_miss_loo: number;
  value_miss_wf: number;
  value_miss_flat_loo: number;
  value_miss_flat_wf: number;
  odds_brier: number;
  odds_brier_wf: number;
  odds_brier_base: number;
  range_within_p2575: number;
  range_within_p1090: number;
  terms_value: TermEvidence[];
  terms_odds: TermEvidence[];
  checksum: string;
  total_implied_usd: number;
  total_tvl_usd: number;
  verdict: Verdict;
}

/** The model's constants. The verdict is fixed; everything fitted is filled at runtime. */
export const MODEL: ModelConstants = {
  base_multiple: 0,
  size_intercept: 0,
  size_slope: 0,
  size_quad: 0,
  chain_coef: 0,
  size_n: 0,
  size_r2: 0,
  category_effects: {},
  category_effect_n: {},
  odds_model: 'band',
  odds_beta: [],
  odds_base_rate: 0,
  odds_bands: [],
  odds_n: 0,
  resid_p25: 0,
  resid_p75: 0,
  resid_p10: 0,
  resid_p90: 0,
  value_miss_loo: 0,
  value_miss_wf: 0,
  value_miss_flat_loo: 0,
  value_miss_flat_wf: 0,
  odds_brier: 0,
  odds_brier_wf: 0,
  odds_brier_base: 0,
  range_within_p2575: 0,
  range_within_p1090: 0,
  terms_value: [],
  terms_odds: [],
  checksum: '',
  total_implied_usd: 0,
  total_tvl_usd: 0,
  verdict: {
    ticket_usd: 5000,
    drop_share: 0.07,
    horizon_weeks: 12,
    tbill_rate: 0.04,
    gas_setup_usd: 8,
    gas_weekly_usd: 2,
    gas_claim_usd: 3,
  },
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-4';

/** How many live-token protocols the Live token view carries, by market cap. */
const LIVE_ROWS = 24;

/** The shrinkage strength: how many "virtual" zero-effect comparables each category's own
 *  median residual is blended with, and how many "virtual" band-share peers each category's
 *  token share is blended with. */
const BLEND_PRIOR = 5;

/** The age bands of the launch-odds model, in years since listed_at. */
const AGE_BANDS: { min: number; max: number | null }[] = [
  { min: 0, max: 1 },
  { min: 1, max: 2 },
  { min: 2, max: 3 },
  { min: 3, max: null },
];

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  launch_value_usd: number;
  launch_odds: number;
  implied_p25_usd: number;
  implied_p75_usd: number;
  model: {
    size_value_usd: number;
    size_quad: number;
    chain_coef: number;
    chain_count: number;
    odds_logit: number | null;
    odds_cat_share: number | null;
    category_effect: number;
    launch_value_usd: number;
    launch_odds: number;
    age_years: number | null;
    implied_p25_usd: number;
    implied_p75_usd: number;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  launch_value_usd: number;
  launch_odds: number;
  implied_p25_usd: number;
  implied_p75_usd: number;
  age_years: number | null;
  category_effect: number;
  size_value_usd: number;
  size_quad: number;
  chain_coef: number;
  chain_count: number;
  odds_logit: number | null;
  odds_cat_share: number | null;
  watchlist: boolean;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** One group of the accounting partition: every protocol of the snapshot sits in exactly one. */
export interface AccountingRow {
  key: string;
  label: string;
  count: number;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  accounting: AccountingRow[];
  rows: RadarRow[];
  live: LiveRow[];
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Round to one decimal, so the dashboard shows age in years without float noise. */
function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/** Round to two decimals, so the dashboard shows the held-out value misses without float noise. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Round to four decimals, so the dashboard shows the multipliers without float noise. */
function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** The middle value of a sorted list (the mean of the two middles when the count is even). */
function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The q-th quantile of a sorted list, by linear interpolation between the two nearest ranks. */
function quantile(sorted: number[], q: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const pos = (n - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** Pull one ratio inside [0.01, 3.0]: a single giant or worthless comparable must not move a median. */
function winsorize(ratio: number): number {
  return Math.min(3.0, Math.max(0.01, ratio));
}

/**
 * Solve a small dense linear system A x = b by Gaussian elimination with partial pivoting.
 * Used for the size curve's normal equations: no dependency, deterministic, and it throws
 * on a singular system instead of silently returning a nonsense fit.
 */
function solveLinear(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r]![col]!) > Math.abs(m[pivot]![col]!)) pivot = r;
    }
    if (Math.abs(m[pivot]![col]!) < 1e-12) throw new Error('singular normal equations');
    if (pivot !== col) {
      const tmp = m[col]!;
      m[col] = m[pivot]!;
      m[pivot] = tmp;
    }
    for (let r = col + 1; r < n; r++) {
      const f = m[r]![col]! / m[col]![col]!;
      for (let c = col; c <= n; c++) m[r]![c]! -= f * m[col]![c]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = m[r]![n]!;
    for (let c = r + 1; c < n; c++) s -= m[r]![c]! * x[c]!;
    x[r] = s / m[r]![r]!;
  }
  return x;
}

/** OLS of ln(mcap) on ln(TVL): intercept, slope and R2, from the 2x2 normal equations. */
function olsSizeCurve(train: SnapshotProtocol[]): { intercept: number; slope: number; r2: number } {
  const xs = train.map((p) => Math.log(p.tvl_usd));
  const ys = train.map((p) => Math.log(p.mcap_usd!));
  const n = xs.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += xs[i]!;
    sy += ys[i]!;
    sxx += xs[i]! * xs[i]!;
    sxy += xs[i]! * ys[i]!;
  }
  const [intercept, slope] = solveLinear(
    [
      [n, sx],
      [sx, sxx],
    ],
    [sy, sxy],
  );
  const meanY = sy / n;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept! + slope! * xs[i]!;
    ssRes += (ys[i]! - pred) ** 2;
    ssTot += (ys[i]! - meanY) ** 2;
  }
  return { intercept: intercept!, slope: slope!, r2: ssTot > 0 ? 1 - ssRes / ssTot : 0 };
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Age in years from listed_at to as_of; null when listed_at is absent or bad. */
function ageYears(asOf: string, listedAt: string | null): number | null {
  const days = ageDays(asOf, listedAt);
  return days === null ? null : days / 365.25;
}

/** Whether a protocol records a token at all (a market cap, a CoinGecko id or a symbol). */
function hasToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd !== null || p.gecko_id !== null || p.symbol !== null;
}

/** The comparables the size curve is fitted on: every token-bearing protocol with a
 *  usable market cap above zero and TVL above zero, except the custodial categories
 *  (whose TVL is someone else's asset, not value the protocol captures). The $50M
 *  floor is deliberately NOT applied here: it was the watchlist's floor, not a pricing
 *  cutoff, and it left the fit on 52 giants whose slope failed on later listings.
 *  A protocol whose recorded market cap is 0 or negative has no log value and is left
 *  out of the fit (15 of the 143 with a market cap). On this snapshot the fit runs on
 *  88. */
function comparables(protocols: SnapshotProtocol[]): SnapshotProtocol[] {
  return protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && !CUSTODIAL_CATEGORIES.has(p.category ?? ''),
  );
}

/** The flat baseline multiple: the winsorized median mcap/TVL over the training comparables. */
function flatMultiple(train: SnapshotProtocol[]): number {
  const ratios = train.map((p) => winsorize(p.mcap_usd! / p.tvl_usd)).sort((a, b) => a - b);
  return median(ratios);
}

/** OLS of ln(mcap) on ln(TVL) and ln(TVL)^2 jointly: intercept, slope, quadratic
 *  coefficient and R2, from the 3x3 normal equations. The quadratic is the size
 *  curve's shape: a negative square term makes it concave, so the market's price
 *  for TVL grows less than proportionally and the discount steepens with size. */
function olsQuadCurve(train: SnapshotProtocol[]): { intercept: number; slope: number; quad: number; r2: number } {
  const xs = train.map((p) => Math.log(p.tvl_usd));
  const ys = train.map((p) => Math.log(p.mcap_usd!));
  const n = xs.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  let sx3 = 0;
  let sx4 = 0;
  let sx2y = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i]!;
    const x2 = x * x;
    sx += x;
    sy += ys[i]!;
    sxx += x2;
    sxy += x * ys[i]!;
    sx3 += x2 * x;
    sx4 += x2 * x2;
    sx2y += x2 * ys[i]!;
  }
  const [intercept, slope, quad] = solveLinear(
    [
      [n, sx, sxx],
      [sx, sxx, sx3],
      [sxx, sx3, sx4],
    ],
    [sy, sxy, sx2y],
  );
  const meanY = sy / n;
  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const pred = intercept! + slope! * xs[i]! + quad! * xs[i]! * xs[i]!;
    ssRes += (ys[i]! - pred) ** 2;
    ssTot += (ys[i]! - meanY) ** 2;
  }
  return { intercept: intercept!, slope: slope!, quad: quad!, r2: ssTot > 0 ? 1 - ssRes / ssTot : 0 };
}

/** The 7-day TVL growth term: clamped to [-60, 120] per cent, as a fraction (null: 0). */
function growthTerm(p: SnapshotProtocol): number {
  return Math.min(120, Math.max(-60, finite(p.change_7d, 0))) / 100;
}

/** The absolute 7-day TVL growth term: |growth|, the size of the move either way. */
function absGrowthTerm(p: SnapshotProtocol): number {
  return Math.abs(growthTerm(p));
}

/** The chain-count term: ln of the chain count, at least ln(1). */
function chainTerm(p: SnapshotProtocol): number {
  return Math.log(Math.max(1, p.chains.length));
}

/** The age term in years; a protocol with no listed_at contributes no adjustment (0). */
function ageTerm(asOf: string, p: SnapshotProtocol): number {
  return ageYears(asOf, p.listed_at) ?? 0;
}

/** The shrunk category effects from a training set's residuals against a base predictor:
 *  per category, the median residual shrunk toward 0 with prior k = 5, as a multiplier.
 *  Only categories with comparables in the training set appear. */
function categoryEffectsFrom(
  train: SnapshotProtocol[],
  basePredict: (p: SnapshotProtocol) => number,
): { effects: Record<string, number>; counts: Record<string, number> } {
  const byCategory = new Map<string, number[]>();
  for (const p of train) {
    const residual = Math.log(p.mcap_usd!) - Math.log(basePredict(p));
    const list = byCategory.get(p.category ?? '');
    if (list === undefined) byCategory.set(p.category ?? '', [residual]);
    else list.push(residual);
  }
  const effects: Record<string, number> = {};
  const counts: Record<string, number> = {};
  for (const [category, residuals] of byCategory) {
    residuals.sort((a, b) => a - b);
    const n = residuals.length;
    const effect = (n * median(residuals)) / (n + BLEND_PRIOR);
    effects[category] = Math.exp(effect);
    counts[category] = n;
  }
  return { effects, counts };
}

/** The value terms the ladder tests. 'size' is the linear log-size curve, 'quad' the
 *  joint quadratic size curve (it replaces 'size' as the base when present); the rest
 *  are multipliers on top of the base the spec selects. 'placebo' is the control: the
 *  7-day growth of the NEXT protocol in slug order, which carries no signal about
 *  this protocol and must fail. */
type ValueTerm = 'size' | 'quad' | 'cat' | 'growth' | 'absgrowth' | 'age' | 'chain' | 'placebo';

/** A value model fitted on one training set under one set of terms, with its predictor. */
interface ValueFit {
  flat: number;
  intercept: number;
  slope: number;
  quad: number;
  r2: number;
  categoryEffects: Record<string, number>;
  growthCoef: number;
  absGrowthCoef: number;
  ageCoef: number;
  chainCoef: number;
  placeboCoef: number;
  predict: (p: SnapshotProtocol) => number;
}

/**
 * Fit the value model on `train` under `spec`. The base prediction is the quadratic
 * size curve when 'quad' is in the spec, the linear size curve when 'size' is, and
 * the flat multiple otherwise. Each further term in the spec is fitted, in the
 * ladder's order (category, growth, |growth|, age, chain, placebo), as the
 * through-origin OLS slope of the current model's log residuals on the term, and
 * multiplies the prediction by exp(coef x term). Terms outside the spec get a
 * coefficient of 0, so they change nothing. The quadratic's intercept, slope and
 * square coefficient (and its R2) are reported when 'quad' is the base; otherwise
 * the linear fit's are.
 */
function fitValue(train: SnapshotProtocol[], spec: ReadonlySet<ValueTerm>, asOf: string): ValueFit {
  const flat = flatMultiple(train);
  const lin = olsSizeCurve(train);
  const qd = olsQuadCurve(train);
  const useQuad = spec.has('quad');
  const intercept = useQuad ? qd.intercept : lin.intercept;
  const slope = useQuad ? qd.slope : lin.slope;
  const quad = useQuad ? qd.quad : 0;
  const r2 = useQuad ? qd.r2 : lin.r2;
  const basePredict = (p: SnapshotProtocol): number =>
    useQuad
      ? Math.exp(qd.intercept + qd.slope * Math.log(p.tvl_usd) + qd.quad * Math.log(p.tvl_usd) ** 2)
      : spec.has('size')
        ? Math.exp(lin.intercept + lin.slope * Math.log(p.tvl_usd))
        : p.tvl_usd * flat;
  let categoryEffects: Record<string, number> = {};
  let predict = basePredict;
  if (spec.has('cat')) {
    const { effects } = categoryEffectsFrom(train, basePredict);
    categoryEffects = effects;
    const prev = predict;
    predict = (p: SnapshotProtocol): number => prev(p) * (effects[p.category ?? ''] ?? 1);
  }
  const residualCoef = (termOf: (p: SnapshotProtocol) => number): number => {
    let num = 0;
    let den = 0;
    for (const p of train) {
      const x = termOf(p);
      num += x * (Math.log(p.mcap_usd!) - Math.log(predict(p)));
      den += x * x;
    }
    return den > 0 ? num / den : 0;
  };
  let growthCoef = 0;
  let absGrowthCoef = 0;
  let ageCoef = 0;
  let chainCoef = 0;
  let placeboCoef = 0;
  if (spec.has('growth')) {
    growthCoef = residualCoef(growthTerm);
    const prev = predict;
    const coef = growthCoef;
    predict = (p: SnapshotProtocol): number => prev(p) * Math.exp(coef * growthTerm(p));
  }
  if (spec.has('absgrowth')) {
    absGrowthCoef = residualCoef(absGrowthTerm);
    const prev = predict;
    const coef = absGrowthCoef;
    predict = (p: SnapshotProtocol): number => prev(p) * Math.exp(coef * absGrowthTerm(p));
  }
  if (spec.has('age')) {
    ageCoef = residualCoef((p) => ageTerm(asOf, p));
    const prev = predict;
    const coef = ageCoef;
    predict = (p: SnapshotProtocol): number => prev(p) * Math.exp(coef * ageTerm(asOf, p));
  }
  if (spec.has('chain')) {
    chainCoef = residualCoef(chainTerm);
    const prev = predict;
    const coef = chainCoef;
    predict = (p: SnapshotProtocol): number => prev(p) * Math.exp(coef * chainTerm(p));
  }
  if (spec.has('placebo')) {
    const sorted = [...train].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
    const placeboOf = new Map(sorted.map((p, i) => [p.slug, growthTerm(sorted[(i + 1) % sorted.length]!)]));
    placeboCoef = residualCoef((p) => placeboOf.get(p.slug) ?? 0);
    const prev = predict;
    const coef = placeboCoef;
    predict = (p: SnapshotProtocol): number => prev(p) * Math.exp(coef * (placeboOf.get(p.slug) ?? 0));
  }
  return { flat, intercept, slope, quad, r2, categoryEffects, growthCoef, absGrowthCoef, ageCoef, chainCoef, placeboCoef, predict };
}

/** The value miss of a predictor on a test set: exp(median |ln(actual / predicted)|), as a factor. */
function valueMiss(predict: (p: SnapshotProtocol) => number, test: SnapshotProtocol[]): number {
  const errors = test
    .map((p) => Math.abs(Math.log(p.mcap_usd!) - Math.log(predict(p))))
    .sort((a, b) => a - b);
  return Math.exp(median(errors));
}

/** Leave-one-out value miss of a spec: refit without each comparable in turn, predict it. */
function valueMissLoo(comps: SnapshotProtocol[], spec: ReadonlySet<ValueTerm>, asOf: string): number {
  const errors: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const train = comps.filter((_, j) => j !== i);
    const fit = fitValue(train, spec, asOf);
    const held = comps[i]!;
    errors.push(Math.abs(Math.log(held.mcap_usd!) - Math.log(fit.predict(held))));
  }
  errors.sort((a, b) => a - b);
  return Math.exp(median(errors));
}

/** Walk-forward value miss of a spec: dated comparables sorted by listed_at (then slug),
 *  fit on the earlier half, predict the later half. */
function valueMissWf(comps: SnapshotProtocol[], spec: ReadonlySet<ValueTerm>, asOf: string): number {
  const dated = comps
    .filter((p) => p.listed_at !== null)
    .sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const half = Math.floor(dated.length / 2);
  const fit = fitValue(dated.slice(0, half), spec, asOf);
  return valueMiss(fit.predict, dated.slice(half));
}

/** The odds terms the ladder tests, in order. 'logistic' is the continuous model: the
 *  log-odds of recording a token are linear in ln(age in days + 1), ln(TVL), the
 *  7-day growth term, and the category token share. */
type OddsTerm = 'band' | 'cat' | 'logistic';

/** An odds model fitted on one training set under one set of terms, with its predictor. */
interface OddsFit {
  baseRate: number;
  bands: OddsBand[];
  model: 'band' | 'logistic';
  beta: number[];
  catShare: Record<string, number>;
  predict: (p: SnapshotProtocol) => number;
}

/** The logistic sigmoid, guarded against overflow. */
function sigmoid(x: number): number {
  return x >= 0 ? 1 / (1 + Math.exp(-x)) : Math.exp(x) / (1 + Math.exp(x));
}

/** Which age band a protocol's age falls in, or -1 when its age is unknown. */
function bandIndex(age: number | null): number {
  if (age === null) return -1;
  for (let i = 0; i < AGE_BANDS.length; i++) {
    const band = AGE_BANDS[i]!;
    if (age >= band.min && (band.max === null || age < band.max)) return i;
  }
  return AGE_BANDS.length - 1;
}

/**
 * The logistic model's features for one protocol: [1, ln(age in days + 1), ln(TVL),
 * 7-day growth term, category token share]. The category share is the training set's
 * own recorded-token share for the protocol's category, shrunk toward the training
 * base rate with prior k = 5; a category with no training peer falls back to the
 * base rate. A protocol with no listed_at has no age feature: the caller must give
 * it the base rate instead (see fitOdds), since unknown age is not age zero.
 */
function logitFeatures(
  train: SnapshotProtocol[],
  asOf: string,
): { baseRate: number; features: (p: SnapshotProtocol) => number[]; catShare: Record<string, number> } {
  const baseRate = train.length > 0 ? train.filter(hasToken).length / train.length : 0;
  const byCategory = new Map<string, SnapshotProtocol[]>();
  for (const p of train) {
    const list = byCategory.get(p.category ?? '');
    if (list === undefined) byCategory.set(p.category ?? '', [p]);
    else list.push(p);
  }
  const catShareMap = new Map<string, number>();
  for (const [category, peers] of byCategory) {
    const share = peers.filter(hasToken).length / peers.length;
    catShareMap.set(category, (peers.length * share + BLEND_PRIOR * baseRate) / (peers.length + BLEND_PRIOR));
  }
  const catShare: Record<string, number> = {};
  for (const [category, share] of catShareMap) catShare[category] = round4(share);
  const features = (p: SnapshotProtocol): number[] => {
    const days = ageDays(asOf, p.listed_at);
    return [
      1,
      Math.log(1 + (days === null ? 0 : days)),
      Math.log(p.tvl_usd),
      growthTerm(p),
      catShareMap.get(p.category ?? '') ?? baseRate,
    ];
  };
  return { baseRate, features, catShare };
}

/**
 * Fit the logistic model on `train` by IRLS (iteratively reweighted least squares):
 * Newton steps on the log-likelihood, each one a small weighted linear system solved
 * by solveLinear, with a hair of ridge for stability. Returns the coefficients
 * [const, ln age, ln TVL, growth, category share] and the feature function. The
 * fit is deterministic: fixed starting point (all zeros), fixed iteration cap, and
 * a fixed convergence threshold.
 */
function fitLogistic(
  train: SnapshotProtocol[],
  asOf: string,
): { beta: number[]; baseRate: number; features: (p: SnapshotProtocol) => number[]; catShare: Record<string, number> } {
  const { baseRate, features, catShare } = logitFeatures(train, asOf);
  const xs = train.map(features);
  const ys = train.map((p) => (hasToken(p) ? 1 : 0));
  const k = xs[0]!.length;
  let beta = new Array<number>(k).fill(0);
  for (let it = 0; it < 25; it++) {
    const a: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    const b: number[] = new Array<number>(k).fill(0);
    for (let i = 0; i < xs.length; i++) {
      const row = xs[i]!;
      const eta = row.reduce((sum, v, j) => sum + v * beta[j]!, 0);
      const mu = sigmoid(eta);
      const w = Math.max(mu * (1 - mu), 1e-6);
      const z = eta + (ys[i]! - mu) / w;
      for (let r = 0; r < k; r++) {
        b[r]! += w * row[r]! * z;
        for (let c = 0; c < k; c++) a[r]![c]! += w * row[r]! * row[c]!;
      }
    }
    for (let r = 0; r < k; r++) a[r]![r]! += 1e-6;
    let next: number[];
    try {
      next = solveLinear(a, b);
    } catch {
      break;
    }
    const delta = Math.max(...next.map((v, j) => Math.abs(v - beta[j]!)));
    beta = next;
    if (delta < 1e-6) break;
  }
  return { beta, baseRate, features, catShare };
}

/**
 * Fit the odds model on `train` under `spec`. The base rate is the share of training peers
 * that record a token. With 'band', a protocol gets its age band's share (the base rate
 * when its band has no training peer, the overall share when its age is unknown). With
 * 'cat', the band share is blended with the protocol's own category's recorded-token
 * share, shrunk toward the band share with prior k = 5; a category with no training
 * peer falls back to the band share. With 'logistic', the protocol gets the logistic
 * model's prediction — except a protocol with no listed_at, which gets the base rate,
 * since unknown age is not age zero (undated protocols record tokens at a higher rate
 * than dated ones, so treating them as newborns would be wrong).
 */
function fitOdds(train: SnapshotProtocol[], spec: ReadonlySet<OddsTerm>, asOf: string): OddsFit {
  const baseRate = train.length > 0 ? train.filter(hasToken).length / train.length : 0;
  const bands: OddsBand[] = AGE_BANDS.map((band) => {
    const peers = train.filter((p) => bandIndex(ageYears(asOf, p.listed_at)) === AGE_BANDS.indexOf(band));
    return {
      min_years: band.min,
      max_years: band.max,
      peers: peers.length,
      record_share: peers.length > 0 ? peers.filter(hasToken).length / peers.length : baseRate,
    };
  });
  const byCategory = new Map<string, SnapshotProtocol[]>();
  for (const p of train) {
    const list = byCategory.get(p.category ?? '');
    if (list === undefined) byCategory.set(p.category ?? '', [p]);
    else list.push(p);
  }
  if (spec.has('logistic')) {
    const { beta, features, catShare } = fitLogistic(train, asOf);
    const predict = (p: SnapshotProtocol): number => {
      if (ageDays(asOf, p.listed_at) === null) return baseRate;
      const row = features(p);
      return sigmoid(row.reduce((sum, v, j) => sum + v * beta[j]!, 0));
    };
    return { baseRate, bands, model: 'logistic', beta, catShare, predict };
  }
  const predict = (p: SnapshotProtocol): number => {
    if (!spec.has('band')) return baseRate;
    const band = bandIndex(ageYears(asOf, p.listed_at));
    const bandShare = band < 0 ? baseRate : bands[band]!.record_share;
    if (!spec.has('cat')) return bandShare;
    const peers = byCategory.get(p.category ?? '');
    if (peers === undefined || peers.length === 0) return bandShare;
    const catShare = peers.filter(hasToken).length / peers.length;
    return (peers.length * catShare + BLEND_PRIOR * bandShare) / (peers.length + BLEND_PRIOR);
  };
  return { baseRate, bands, model: 'band', beta: [], catShare: {}, predict };
}

/** The Brier score of an odds predictor on a test set: mean (predicted - recorded)^2. */
function brierScore(predict: (p: SnapshotProtocol) => number, test: SnapshotProtocol[]): number {
  if (test.length === 0) return 0;
  let sum = 0;
  for (const p of test) {
    const err = predict(p) - (hasToken(p) ? 1 : 0);
    sum += err * err;
  }
  return sum / test.length;
}

/** Leave-one-out Brier score of an odds spec: refit without each listed peer in turn. */
function oddsBrierLoo(peers: SnapshotProtocol[], spec: ReadonlySet<OddsTerm>, asOf: string): number {
  let sum = 0;
  for (let i = 0; i < peers.length; i++) {
    const train = peers.filter((_, j) => j !== i);
    const fit = fitOdds(train, spec, asOf);
    const held = peers[i]!;
    const err = fit.predict(held) - (hasToken(held) ? 1 : 0);
    sum += err * err;
  }
  return peers.length > 0 ? sum / peers.length : 0;
}

/** Walk-forward Brier score of an odds spec: listed peers sorted by listed_at (then slug),
 *  fit on the earlier half, predict the later half. */
function oddsBrierWf(peers: SnapshotProtocol[], spec: ReadonlySet<OddsTerm>, asOf: string): number {
  const sorted = [...peers].sort((a, b) =>
    a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1,
  );
  const half = Math.floor(sorted.length / 2);
  const fit = fitOdds(sorted.slice(0, half), spec, asOf);
  return brierScore(fit.predict, sorted.slice(half));
}

/** The p-th percentile factor (exp of the log-residual percentile) of a sorted log-residual list. */
function residualFactor(sortedResiduals: number[], q: number): number {
  return Math.exp(quantile(sortedResiduals, q));
}

/** Everything the fit learns from the snapshot, before the board is built. */
interface Fitted {
  value: ValueFit;
  keptValue: Set<ValueTerm>;
  termsValue: TermEvidence[];
  flatMissLoo: number;
  flatMissWf: number;
  missLoo: number;
  missWf: number;
  residP10: number;
  residP25: number;
  residP75: number;
  residP90: number;
  within2575: number;
  within1090: number;
  categoryEffects: Record<string, number>;
  categoryEffectN: Record<string, number>;
  odds: OddsFit;
  termsOdds: TermEvidence[];
  oddsBrier: number;
  oddsBrierWf: number;
  oddsBrierBase: number;
  oddsN: number;
  sizeN: number;
}

/**
 * Fit the whole radar-4 model from the snapshot and run both validation ladders.
 * Each ladder tests its candidates in order against the model the earlier candidates
 * left standing, and keeps a candidate only when it lowers the miss in BOTH held-out
 * tests (leave-one-out and walk-forward). A candidate may be a combination of two
 * terms (quadratic size curve AND chain count): it is kept only when the combination
 * beats the standing model on both, and its components are also tested alone so the
 * reader can see neither alone suffices. The returned value fit and odds fit use
 * only the kept terms; the rejected candidates are reported in terms_value /
 * terms_odds. After the value ladder, a placebo control is run against the final
 * model (the next protocol's growth in slug order, which carries no signal) and
 * reported; it must fail.
 */
function fitAll(snapshot: Snapshot): Fitted {
  const asOf = snapshot.as_of;
  const comps = comparables(snapshot.protocols);
  const peers = snapshot.protocols.filter((p) => p.listed_at !== null && !CUSTODIAL_CATEGORIES.has(p.category ?? ''));

  // --- value ladder: flat baseline, then size, quad alone, chain alone, quad+chain,
  //     then age, |growth|, growth, category on top of the standing model ---
  const valueCandidates: { spec: Set<ValueTerm>; label: string }[] = [
    { spec: new Set<ValueTerm>(['size']), label: '+ size curve, ln TVL' },
    { spec: new Set<ValueTerm>(['quad']), label: '+ quadratic size curve alone' },
    { spec: new Set<ValueTerm>(['size', 'chain']), label: '+ chain count, ln, on linear curve' },
    { spec: new Set<ValueTerm>(['quad', 'chain']), label: '+ quadratic size curve AND chain count' },
    { spec: new Set<ValueTerm>(['quad', 'chain', 'age']), label: '+ age, years listed' },
    { spec: new Set<ValueTerm>(['quad', 'chain', 'absgrowth']), label: '+ |7-day TVL growth|' },
    { spec: new Set<ValueTerm>(['quad', 'chain', 'growth']), label: '+ 7-day TVL growth, signed' },
    { spec: new Set<ValueTerm>(['quad', 'chain', 'cat']), label: '+ category effect, shrunk' },
  ];
  const keptValue = new Set<ValueTerm>();
  const termsValue: TermEvidence[] = [];
  let prevLoo = valueMissLoo(comps, keptValue, asOf);
  let prevWf = valueMissWf(comps, keptValue, asOf);
  const flatMissLoo = prevLoo;
  const flatMissWf = prevWf;
  termsValue.push({ term: 'flat median multiple (baseline)', loo: round2(prevLoo), wf: round2(prevWf), kept: false });
  for (const { spec, label } of valueCandidates) {
    const loo = valueMissLoo(comps, spec, asOf);
    const wf = valueMissWf(comps, spec, asOf);
    const kept = loo < prevLoo && wf < prevWf;
    termsValue.push({ term: label, loo: round2(loo), wf: round2(wf), kept });
    if (kept) {
      keptValue.clear();
      for (const term of spec) keptValue.add(term);
      prevLoo = loo;
      prevWf = wf;
    }
  }
  // Placebo control: the next protocol's growth in slug order, tested against the
  // final standing model. It carries no signal and must fail; it is reported, never kept.
  const placeboSpec = new Set(keptValue);
  placeboSpec.add('placebo');
  const placeboLoo = valueMissLoo(comps, placeboSpec, asOf);
  const placeboWf = valueMissWf(comps, placeboSpec, asOf);
  termsValue.push({
    term: 'placebo control: next protocol’s growth (must fail)',
    loo: round2(placeboLoo),
    wf: round2(placeboWf),
    kept: false,
  });
  const missLoo = prevLoo;
  const missWf = prevWf;
  const value = fitValue(comps, keptValue, asOf);

  // Residual range of the final value model, calibrated on the comparables themselves.
  const residuals = comps
    .map((p) => Math.log(p.mcap_usd!) - Math.log(value.predict(p)))
    .sort((a, b) => a - b);
  const residP10 = round4(residualFactor(residuals, 0.1));
  const residP25 = round4(residualFactor(residuals, 0.25));
  const residP75 = round4(residualFactor(residuals, 0.75));
  const residP90 = round4(residualFactor(residuals, 0.9));
  const within2575 =
    comps.filter((p) => {
      const ratio = p.mcap_usd! / value.predict(p);
      return ratio >= residP25 && ratio <= residP75;
    }).length / comps.length;
  const within1090 =
    comps.filter((p) => {
      const ratio = p.mcap_usd! / value.predict(p);
      return ratio >= residP10 && ratio <= residP90;
    }).length / comps.length;

  // The tested category effects (from the final base curve's residuals on all
  // comparables), reported whether or not the ladder kept them.
  const baseOnly = (p: SnapshotProtocol): number =>
    Math.exp(value.intercept + value.slope * Math.log(p.tvl_usd) + value.quad * Math.log(p.tvl_usd) ** 2);
  const { effects: categoryEffects, counts: categoryEffectN } = categoryEffectsFrom(comps, baseOnly);

  // --- odds ladder: base rate baseline, then age bands, then category token share,
  //     then the logistic model ---
  const oddsLabels: { term: OddsTerm; label: string }[] = [
    { term: 'band', label: '+ age bands' },
    { term: 'cat', label: '+ category token share, shrunk' },
    { term: 'logistic', label: '+ logistic model (ln age, ln TVL, growth, category share)' },
  ];
  const keptOdds = new Set<OddsTerm>();
  const termsOdds: TermEvidence[] = [];
  let prevBrierLoo = oddsBrierLoo(peers, keptOdds, asOf);
  let prevBrierWf = oddsBrierWf(peers, keptOdds, asOf);
  const oddsBrierBase = prevBrierLoo;
  termsOdds.push({ term: 'base rate (baseline)', loo: round4(prevBrierLoo), wf: round4(prevBrierWf), kept: false });
  for (const { term, label } of oddsLabels) {
    const candidate = new Set(keptOdds);
    candidate.add(term);
    const loo = oddsBrierLoo(peers, candidate, asOf);
    const wf = oddsBrierWf(peers, candidate, asOf);
    const kept = loo < prevBrierLoo && wf < prevBrierWf;
    termsOdds.push({ term: label, loo: round4(loo), wf: round4(wf), kept });
    if (kept) {
      keptOdds.add(term);
      prevBrierLoo = loo;
      prevBrierWf = wf;
    }
  }
  const oddsBrier = prevBrierLoo;
  const oddsBrierWfFinal = prevBrierWf;
  const odds = fitOdds(peers, keptOdds, asOf);

  return {
    value,
    keptValue,
    termsValue,
    flatMissLoo,
    flatMissWf,
    missLoo,
    missWf,
    residP10,
    residP25,
    residP75,
    residP90,
    within2575: round4(within2575),
    within1090: round4(within1090),
    categoryEffects,
    categoryEffectN,
    odds,
    termsOdds,
    oddsBrier,
    oddsBrierWf: oddsBrierWfFinal,
    oddsBrierBase,
    oddsN: peers.length,
    sizeN: comps.length,
  };
}

/** The model's constants from a fit: the dashboard's statement of the fitted model.
 *  checksum and the board totals are filled in by buildRadar once the board exists. */
function constantsFrom(fitted: Fitted, verdict: Verdict): ModelConstants {
  const roundedEffects: Record<string, number> = {};
  for (const [category, effect] of Object.entries(fitted.categoryEffects)) {
    roundedEffects[category] = round4(effect);
  }
  return {
    base_multiple: round4(fitted.value.flat),
    size_intercept: round4(fitted.value.intercept),
    size_slope: round4(fitted.value.slope),
    size_quad: round4(fitted.value.quad),
    chain_coef: fitted.keptValue.has('chain') ? round4(fitted.value.chainCoef) : 0,
    size_n: fitted.sizeN,
    size_r2: round4(fitted.value.r2),
    category_effects: roundedEffects,
    category_effect_n: fitted.categoryEffectN,
    odds_model: fitted.odds.model,
    odds_beta: fitted.odds.beta.map((v) => round4(v)),
    odds_base_rate: round4(fitted.odds.baseRate),
    odds_bands: fitted.odds.bands.map((band) => ({
      min_years: band.min_years,
      max_years: band.max_years,
      peers: band.peers,
      record_share: round4(band.record_share),
    })),
    odds_n: fitted.oddsN,
    resid_p25: fitted.residP25,
    resid_p75: fitted.residP75,
    resid_p10: fitted.residP10,
    resid_p90: fitted.residP90,
    value_miss_loo: round2(fitted.missLoo),
    value_miss_wf: round2(fitted.missWf),
    value_miss_flat_loo: round2(fitted.flatMissLoo),
    value_miss_flat_wf: round2(fitted.flatMissWf),
    odds_brier: round4(fitted.oddsBrier),
    odds_brier_wf: round4(fitted.oddsBrierWf),
    odds_brier_base: round4(fitted.oddsBrierBase),
    range_within_p2575: fitted.within2575,
    range_within_p1090: fitted.within1090,
    terms_value: fitted.termsValue,
    terms_odds: fitted.termsOdds,
    checksum: '',
    total_implied_usd: 0,
    total_tvl_usd: 0,
    verdict,
  };
}

/**
 * The FNV-1a 32-bit hash of a string's UTF-8 bytes, as eight lowercase hex digits.
 * The checksum is taken over JSON.stringify of the board's [rank, slug, implied_value_usd]
 * triples in rank order — the same projection the dashboard hashes from the rows in
 * data.js — so the page can recompute it and confirm the board it renders is the board
 * the model wrote.
 */
export function fnv1aHex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let hash = 0x811c9dc5;
  for (const b of bytes) {
    hash ^= b;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** A name ending in a release marker is a pool of another protocol, not a protocol of its own. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** A name carrying a whole word wrapped, staked or staking: a wrapped or staked product. */
const WRAPPED_NAME = /\b(wrapped|staked|staking)\b/i;

/**
 * The custodial categories: their TVL is assets held, custodied or in transit on behalf of
 * users, not value the protocol itself captures, so TVL is not a comparable proxy for a
 * token launch there. Bridges hold the assets they move (and a wrapped asset — a bridged
 * BTC, a bridged USDT, a staked ETH receipt — already IS a token that trades, not a
 * protocol still to launch one); liquid staking, liquid restaking and staking pools hold
 * the staked underlying and issue a receipt for it; a centralised exchange holds its
 * users' funds. The watchlist is the floor and is ranked whatever its category, so this
 * only ever removes early rows, never a watchlist row.
 */
const CUSTODIAL_CATEGORIES = new Set([
  'CEX',
  'Bridge',
  'Canonical Bridge',
  'Cross Chain Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Staking Pool',
]);

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the early radar may add: pre-token, not in a custodial
 * category, and not a versioned pool. Watchlist rows are added by buildBoard regardless.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !CUSTODIAL_CATEGORIES.has(p.category ?? '') && !VERSIONED.test(p.name);
}

/** The multipliers and the implied value one protocol gets under the fitted model. */
function scoreProtocol(
  protocol: SnapshotProtocol,
  asOf: string,
  fitted: Fitted,
): {
  implied: number;
  launchValue: number;
  odds: number;
  p25: number;
  p75: number;
  categoryEffect: number;
  ageYears: number | null;
  ageDaysValue: number | null;
  sizeValue: number;
  sizeQuad: number;
  chainCoef: number;
  chainCount: number;
  oddsLogit: number | null;
  oddsCatShare: number | null;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const ageYearsValue = age === null ? null : age / 365.25;
  const lnT = Math.log(protocol.tvl_usd);
  const sizeRaw = Math.exp(fitted.value.intercept + fitted.value.slope * lnT + fitted.value.quad * lnT * lnT);
  const sizeValue = Math.round(sizeRaw);
  // Only the ladder's kept terms multiply the size curve. On this snapshot those are
  // the quadratic curve and the chain count: the category effect is tested and reported
  // but not kept, so its applied multiplier is 1, and the growth / age terms are likewise 1.
  const categoryEffect = fitted.keptValue.has('cat')
    ? fitted.value.categoryEffects[protocol.category ?? ''] ?? 1
    : 1;
  let launchRaw = sizeRaw * categoryEffect;
  if (fitted.keptValue.has('growth')) launchRaw *= Math.exp(fitted.value.growthCoef * growthTerm(protocol));
  if (fitted.keptValue.has('absgrowth')) launchRaw *= Math.exp(fitted.value.absGrowthCoef * absGrowthTerm(protocol));
  if (fitted.keptValue.has('age')) launchRaw *= Math.exp(fitted.value.ageCoef * ageTerm(asOf, protocol));
  if (fitted.keptValue.has('chain')) launchRaw *= Math.exp(fitted.value.chainCoef * chainTerm(protocol));
  const launchValue = Math.max(1, Math.round(launchRaw));
  const odds = round4(fitted.odds.predict(protocol));
  // The logistic breakdown for the detail view: the linear predictor and the
  // category share that entered it (null when the odds are the band model, or
  // when the protocol's age is unknown and it gets the base rate instead).
  let oddsLogit: number | null = null;
  let oddsCatShare: number | null = null;
  if (fitted.odds.model === 'logistic' && age !== null) {
    const beta = fitted.odds.beta;
    const catShare = fitted.odds.catShare[protocol.category ?? ''] ?? fitted.odds.baseRate;
    const logit =
      beta[0]! +
      beta[1]! * Math.log(1 + age) +
      beta[2]! * Math.log(protocol.tvl_usd) +
      beta[3]! * growthTerm(protocol) +
      beta[4]! * catShare;
    oddsLogit = round4(logit);
    oddsCatShare = round4(catShare);
  }
  const implied = Math.max(1, Math.round(launchValue * odds));
  const p25 = Math.max(1, Math.round(implied * fitted.residP25));
  const p75 = Math.max(1, Math.round(implied * fitted.residP75));
  return {
    implied,
    launchValue,
    odds,
    p25,
    p75,
    categoryEffect: round4(categoryEffect),
    ageYears: ageYearsValue === null ? null : round1(ageYearsValue),
    ageDaysValue: age,
    sizeValue,
    sizeQuad: round4(fitted.value.quad),
    chainCoef: fitted.keptValue.has('chain') ? round4(fitted.value.chainCoef) : 0,
    chainCount: protocol.chains.length,
    oddsLogit,
    oddsCatShare,
  };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
function buildBoardWith(snapshot: Snapshot, fitted: Fitted): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, whatever its category, is ranked.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined && isPreToken(p)) chosen.set(slug, p);
  }
  // The early radar: rankable pre-token protocols the watchlist does not already carry.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }
  const scored = [...chosen.values()].map((p) => ({ p, s: scoreProtocol(p, snapshot.as_of, fitted) }));
  scored.sort((a, b) => b.s.implied - a.s.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map(({ p, s }, i) => ({
    rank: i + 1,
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: 'pre-token',
    age_days: s.ageDaysValue,
    implied_value_usd: s.implied,
    launch_value_usd: s.launchValue,
    launch_odds: s.odds,
    implied_p25_usd: s.p25,
    implied_p75_usd: s.p75,
    model: {
      size_value_usd: s.sizeValue,
      size_quad: s.sizeQuad,
      chain_coef: s.chainCoef,
      chain_count: s.chainCount,
      odds_logit: s.oddsLogit,
      odds_cat_share: s.oddsCatShare,
      category_effect: s.categoryEffect,
      launch_value_usd: s.launchValue,
      launch_odds: s.odds,
      age_years: s.ageYears,
      implied_p25_usd: s.p25,
      implied_p75_usd: s.p75,
    },
    farm_steps: farmSteps(p, ageDays(snapshot.as_of, p.listed_at)).map(stepText),
  }));
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  void model;
  return buildBoardWith(snapshot, fitAll(snapshot));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 597)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/**
 * The category's one core action, in the words a farmer can follow. The checks are ordered so a
 * compound category lands on its specific action: bridges before chains (a cross-chain bridge
 * is a bridge, not a chain), vaults and allocators before chains (an onchain allocator is not a
 * chain either), and staking before anything that merely mentions a staked asset.
 */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open so it counts as an active lender.`;
  }
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm') || c.includes('liquidity manager') || c === 'farm') {
    return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  }
  if (c.includes('bridge')) {
    return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  }
  if (c.includes('restak') || c.includes('staking')) {
    return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and keep the receipt token.`;
  }
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('option') || c.includes('synthetic')) {
    return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge so the account shows real trading activity.`;
  }
  if (c.includes('prediction')) {
    return `Fund $${capital} on ${name} and place one market position on ${chain} so the account is an active trader.`;
  }
  if (c.includes('curator') || c.includes('allocator')) {
    return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares.`;
  }
  if (c.includes('stable')) {
    return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it.`;
  }
  if (c.includes('rwa')) {
    return `Mint $${capital} of the protocol's yield-bearing asset on ${chain} through ${name} and hold it.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  }
  if (c === 'chain') {
    return `Bridge $${capital} of USDC to ${chain} through ${name}'s own bridge, then use two of its apps so the wallet shows real activity.`;
  }
  if (c.includes('payment')) {
    return `Route a $${capital} payment through ${name} on ${chain} so the wallet shows a settled payment.`;
  }
  if (c.includes('governance')) {
    return `Deposit $${capital} into ${name} on ${chain}, then vote on or delegate to one live proposal.`;
  }
  if (c.includes('basis')) {
    return `Deposit $${capital} into the ${name} basis vault on ${chain} and keep the position open.`;
  }
  if (c.includes('cedefi')) {
    return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
  }
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list
 * of names: the capital follows its TVL, the hold follows its age, the core action follows its
 * category, and the chain named is its first chain.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm on ${p.name}, and keep its seed phrase offline on paper, never in a screenshot or a chat.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: `Make one qualifying action each week on ${p.name}, such as a deposit, a swap, a borrow or a vote, so the wallet stays active across weekly snapshots.`,
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot instead of looking like a one-day visit.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes there, and never pay anyone to claim on your behalf.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet address, the dates and every transaction hash in a farm log for ${p.name} so you can repeat the position or unwind it cleanly.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow, watchlist: Set<string> = new Set()): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    launch_value_usd: row.launch_value_usd,
    launch_odds: row.launch_odds,
    implied_p25_usd: row.implied_p25_usd,
    implied_p75_usd: row.implied_p75_usd,
    age_years: row.model.age_years,
    category_effect: row.model.category_effect,
    size_value_usd: row.model.size_value_usd,
    size_quad: row.model.size_quad,
    chain_coef: row.model.chain_coef,
    chain_count: row.model.chain_count,
    odds_logit: row.model.odds_logit,
    odds_cat_share: row.model.odds_cat_share,
    watchlist: watchlist.has(row.slug),
  };
}

/**
 * Partition every protocol of the snapshot into groups that are disjoint and together
 * cover the whole snapshot. Priority, in order: ranked rows (watchlist first, then
 * early), token-bearing protocols at or above the floor (the pricing comparables),
 * token-bearing protocols below the floor, protocols that record a token but no market
 * cap, then the pre-token protocols left out of the board — bridges, centralised
 * exchanges, liquid staking, versioned releases, wrapped or staked by name, and any
 * other pre-token remainder. Throws unless the groups sum to the snapshot's protocol
 * count, so a miscounted partition can never reach the dashboard silently.
 */
export function buildAccounting(snapshot: Snapshot, board: BoardRow[]): AccountingRow[] {
  const boardSlugs = new Set(board.map((r) => r.slug));
  const watchlist = new Set(snapshot.watchlist);
  const counts = new Map<string, number>();
  const add = (key: string): void => counts.set(key, (counts.get(key) ?? 0) + 1);
  for (const p of snapshot.protocols) {
    if (boardSlugs.has(p.slug)) {
      add(watchlist.has(p.slug) ? 'ranked_watchlist' : 'ranked_early');
    } else if (p.mcap_usd !== null && p.tvl_usd >= snapshot.floor_usd) {
      add('token_comp');
    } else if (p.mcap_usd !== null) {
      add('token_other');
    } else if (hasToken(p)) {
      add('token_recorded_nocap');
    } else if (p.category === 'Bridge' || p.category === 'Canonical Bridge' || p.category === 'Cross Chain Bridge') {
      add('out_bridge');
    } else if (p.category === 'CEX') {
      add('out_cex');
    } else if (p.category === 'Liquid Staking' || p.category === 'Liquid Restaking' || p.category === 'Staking Pool') {
      add('out_liquid_staking');
    } else if (VERSIONED.test(p.name)) {
      add('out_versioned');
    } else if (WRAPPED_NAME.test(p.name)) {
      add('out_wrapped');
    } else {
      add('out_other');
    }
  }
  const labels: { key: string; label: string }[] = [
    { key: 'ranked_watchlist', label: 'Watchlist, ranked' },
    { key: 'ranked_early', label: 'Early, ranked' },
    { key: 'token_comp', label: 'Token live, TVL at or above the floor' },
    { key: 'token_other', label: 'Token live, TVL below the floor' },
    { key: 'token_recorded_nocap', label: 'Token recorded, no market cap' },
    { key: 'out_bridge', label: 'Not ranked: bridge' },
    { key: 'out_cex', label: 'Not ranked: centralised exchange' },
    { key: 'out_liquid_staking', label: 'Not ranked: liquid staking' },
    { key: 'out_versioned', label: 'Not ranked: versioned release' },
    { key: 'out_wrapped', label: 'Not ranked: wrapped or staked by name' },
    { key: 'out_other', label: 'Not ranked: other pre-token' },
  ];
  const accounting = labels.map(({ key, label }) => ({ key, label, count: counts.get(key) ?? 0 }));
  const total = accounting.reduce((sum, row) => sum + row.count, 0);
  if (total !== snapshot.protocols.length) {
    throw new Error(`accounting sums to ${total} protocols, not ${snapshot.protocols.length}`);
  }
  return accounting;
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const fitted = fitAll(snapshot);
  const board = buildBoardWith(snapshot, fitted);
  const live = liveRows(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const early = board.filter((r) => !watchlist.has(r.slug)).length;
  const constants = constantsFrom(fitted, model.verdict);
  // The checksum the dashboard recomputes: the same [rank, slug, implied] projection
  // the page hashes from the rows in data.js, so the two agree exactly.
  constants.checksum = fnv1aHex(JSON.stringify(board.map((r) => [r.rank, r.slug, r.implied_value_usd])));
  constants.total_implied_usd = board.reduce((sum, r) => sum + r.implied_value_usd, 0);
  constants.total_tvl_usd = board.reduce((sum, r) => sum + r.tvl_usd, 0);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: constants,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    accounting: buildAccounting(snapshot, board),
    rows: board.map((r) => radarRow(r, watchlist)),
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) {
    throw new SnapshotError('snapshot.json has no floor_usd');
  }
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) {
    throw new SnapshotError('snapshot.json has no watchlist of slugs');
  }
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
