// 次の作業 29 周目（docs/fix-report.md 次の作業 29 周目）: 外洋の接触による病気の流行の起こりやすさと被害の規模の推定（読み取り関数）。
// 表示・試験・監査が同じ関数を使う。歴史の計算・乱数・保存には使わない（記録 OceanRoute・landGroup・agricultureYear・Snapshot・交易網から読むだけ）。
// 係数・閾値はすべて仮置き。歴史で計算済みなのは「初接触の人口減少」（voyage.ts CONTACT_SHOCK、OceanRoute.contacts と年代記の contact の出来事）だけで、
// この推定はそれと別の表示専用の値（人口を減らした出来事ではない）。病気の種類・症状は扱わない。
//
// 単位: 外洋の航路 r の段（発見 r.year・交易の流れ r.tradeYear・最初の植民 r.colonies[0].year）ごとに、両側（到着の側 to・出発の側 from）について、
// そのまとまり G（陸路・近海の海路でつながる州の集まり。History.landGroup）が相手のまとまり H から病気を受け取る側として推定する。
//   (0) 接触の圏: 航路を番号の順（= 発見の年の順）に読み、航路でつながったまとまりを 1 つの圏にまとめる（推移的。間接の接触でも病気の溜まり場を共有したとみなす、仮置き）。
//       r より前の航路で G と H が既に同じ圏なら「接触済み」として起こりやすさ・被害は 0（免疫の代理）。漂着（一方通行）は往来がないので圏に入れない
//   (1) 隔絶の度合い = smoothstep(CONTACT_SHOCK.isoFrom, CONTACT_SHOCK.isoFull, 隔絶年数)。隔絶年数 = 航路の発見の年 − G で最初に農耕が始まった年（なければ 0 年）。
//       初接触の人口減少と同じ定義・同じ係数（計算済みの記録と照合できる）
//   (2) 相手の病気の溜まり場の代理 = 人口の項 × 農耕の古さの項
//       人口の項 = smoothstep(EP_POOL_POP_FROM, EP_POOL_POP_FULL, H の人口)（段の年の前の記録）、農耕の古さの項 = smoothstep(0, EP_POOL_AGE_FULL, 段の年 − H で最初に農耕が始まった年)
//       （H に農耕がなければ 0。多くの人が定住して長く暮らす集団ほど持ち込む病気が多い、の代理）
//   (3) 接触の強さの増分 = 段の強さ（CONTACT_SHOCK.strength: 発見 0.4・交易の流れ 0.7・植民 1.0。初接触の人口減少と同じ値）− 同じ航路・同じ側で既に受けた強さ（0 未満は 0）
//   (4) 起こりやすさ = 隔絶の度合い × 溜まり場の代理 × 接触の強さの増分（0..1）
//   (5) 広がりの代理 = EP_SPREAD_BASE + (1 − EP_SPREAD_BASE) × 交易網で届く人口の割合。届く人口 = G の州のうち、到着の州から交易網の区間（交易量 ≥ EP_TRADE_FLOW、
//       段の年の交易網。交易の段は航路の交易の流れが出た交易網）を G の中だけでたどって届く州の人口（到着の州を含む。人口は段の年の前の記録）。割合の分母は G の人口
//   (6) 被害の推定（G の人口のうち減る割合） = EP_DAMAGE_MAX × 起こりやすさ × 広がりの代理
//   (7) 年 y の時点の残り = 被害の推定 × (1 − smoothstep(0, EP_FADE_YEARS, y − 段の年))（接触が新しいほど大きい。接触から EP_FADE_YEARS 年で 0）
// 戦争・陸の人の移動はまとまりをまたがない（6 シードで 0 件。fix-report 29 周目の測定）ので、まとまりの間の接触は航路の段（発見・交易・植民）だけで数える。
import { HISTORY_STEP, snapshotAt, tradeAt, type ContactRecord, type History, type OceanRoute } from './history';
import { CONTACT_SHOCK, contactIsolation, type ContactStage } from './voyage';
import { smoothstep } from './sphere';

/** 溜まり場の人口の項が 0 → 1 になる相手のまとまりの人口 [人]。仮置き */
export const EP_POOL_POP_FROM = 1_000_000;
export const EP_POOL_POP_FULL = 100_000_000;
/** 溜まり場の農耕の古さの項が 1 になる年数。仮置き */
export const EP_POOL_AGE_FULL = 1000;
/** 被害の推定の最大（人口の割合）。仮置き */
export const EP_DAMAGE_MAX = 0.5;
/** 交易網で届かなくても残る広がりの代理の下限。仮置き */
export const EP_SPREAD_BASE = 0.3;
/** 広がりに使う交易網の区間の交易量の下限（世界最大の区間 = 1）。仮置き */
export const EP_TRADE_FLOW = 0.07;
/** 接触から被害の推定の残りが 0 になる年数。仮置き */
export const EP_FADE_YEARS = 200;

export interface OutbreakParams { poolPopFrom: number; poolPopFull: number; poolAgeFull: number; damageMax: number; spreadBase: number; tradeFlow: number; fadeYears: number }
export const EP_PARAMS: OutbreakParams = {
  poolPopFrom: EP_POOL_POP_FROM, poolPopFull: EP_POOL_POP_FULL, poolAgeFull: EP_POOL_AGE_FULL, damageMax: EP_DAMAGE_MAX,
  spreadBase: EP_SPREAD_BASE, tradeFlow: EP_TRADE_FLOW, fadeYears: EP_FADE_YEARS,
};

export const STAGE_NAME: Record<ContactStage, string> = { discover: '発見', trade: '交易の流れ', colony: '植民' };

export interface OutbreakEstimate {
  route: number;
  stage: ContactStage;
  /** 段の年 */
  year: number;
  side: 'to' | 'from';
  /** 受け取る側のまとまり G と相手のまとまり H、G の側の到着の州（to: 到着・植民の州、from: 港の州） */
  group: number;
  partner: number;
  province: number;
  /** r より前の航路で G と H が既に同じ接触の圏だったか（そのときは起こりやすさ・被害は 0）と、つないだ航路の番号 */
  shared: boolean;
  sharedVia: number[];
  /** (1) */
  agriStart: number;
  isolationYears: number;
  isolation: number;
  /** (2) 相手の人口（段の年の前の記録）・相手で最初に農耕が始まった年（なければ null）・農耕からの年数・各項・溜まり場の代理 */
  partnerPop: number;
  partnerAgriStart: number | null;
  partnerAge: number;
  poolPop: number;
  poolAge: number;
  pool: number;
  /** 受け取る側の人口（段の年の前の記録） */
  groupPop: number;
  /** (3) */
  strength: number;
  received: number;
  increment: number;
  /** (5) 交易網で届く人口・その割合・届く州の数・広がりの代理 */
  reachPop: number;
  reachShare: number;
  reachProvinces: number;
  spread: number;
  /** (4)(6) */
  likelihood: number;
  damage: number;
  /** 同じ航路・同じ側・同じ段の歴史の計算の初接触の人口減少の記録（なければ null） */
  computed: ContactRecord | null;
}

/** まとまりで最初に農耕が始まった年（year 以前。なければ null）。歴史の計算 groupAgriStart と同じ（なければ 0 年とするのは呼ぶ側） */
export function groupAgriStart(h: History, group: number, year: number): number | null {
  const lg = h.landGroup!;
  let y = Infinity;
  for (let i = 0; i < lg.length; i++) {
    const a = h.agricultureYear[i];
    if (lg[i] === group && !Number.isNaN(a) && a <= year && a < y) y = a;
  }
  return Number.isFinite(y) ? y : null;
}

/** 段の年 → その前の記録の年（接触の前の人口・交易網） */
export const beforeYear = (year: number) => Math.max(0, year - HISTORY_STEP);

/** 航路の段（発生した段だけ。年の順、同じ年は発見 → 交易 → 植民） */
export function routeStages(r: OceanRoute): { stage: ContactStage; year: number; toProvince: number }[] {
  const out: { stage: ContactStage; year: number; toProvince: number }[] = [{ stage: 'discover', year: r.year, toProvince: r.to }];
  if (r.tradeYear !== null) out.push({ stage: 'trade', year: r.tradeYear, toProvince: r.to });
  if (r.colonies.length > 0) out.push({ stage: 'colony', year: r.colonies[0].year, toProvince: r.colonies[0].province });
  const ord: Record<ContactStage, number> = { discover: 0, trade: 1, colony: 2 };
  return out.sort((a, b) => a.year - b.year || ord[a.stage] - ord[b.stage]);
}

/** 交易網で届く州（G の中だけ、year の交易網で交易量 ≥ 下限の区間をたどる。到着の州を含む）と人口（popYear の記録） */
export function tradeReach(h: History, group: number, from: number, year: number, popYear: number, minFlow = EP_TRADE_FLOW): { provinces: number[]; pop: number; groupPop: number } {
  const lg = h.landGroup!;
  const s = snapshotAt(h, popYear);
  const adj = new Map<number, number[]>();
  for (const e of tradeAt(h, year).edges) {
    if (e.flow < minFlow || lg[e.a] !== group || lg[e.b] !== group) continue;
    (adj.get(e.a) ?? adj.set(e.a, []).get(e.a)!).push(e.b);
    (adj.get(e.b) ?? adj.set(e.b, []).get(e.b)!).push(e.a);
  }
  const seen = new Set<number>([from]);
  const q = [from];
  while (q.length) for (const v of adj.get(q.shift()!) ?? []) if (!seen.has(v)) { seen.add(v); q.push(v); }
  let groupPop = 0;
  for (let i = 0; i < lg.length; i++) if (lg[i] === group) groupPop += s.population[i];
  let pop = 0;
  for (const i of seen) pop += s.population[i];
  return { provinces: [...seen].sort((a, b) => a - b), pop, groupPop };
}

const cache = new WeakMap<History, { n: number; r: OutbreakEstimate[] }>();

/** 全航路・全段・両側の推定（航路の番号の順、段の年の順、到着の側 → 出発の側）。外洋の航路の記録のない歴史は空 */
export function contactOutbreaks(h: History, params: OutbreakParams = EP_PARAMS): OutbreakEstimate[] {
  const useCache = params === EP_PARAMS;
  if (useCache) {
    const hit = cache.get(h);
    if (hit && hit.n === h.snapshots.length) return hit.r;
  }
  const routes = [...(h.oceanRoutes ?? [])].sort((a, b) => a.id - b.id);
  const out: OutbreakEstimate[] = [];
  if (!h.landGroup || routes.length === 0) return out;
  // 接触の圏（union-find）と、つないだ航路
  const parent = new Map<number, number>();
  const find = (x: number): number => { let p = parent.get(x) ?? x; if (p !== x) { p = find(p); parent.set(x, p); } return p; };
  const linkRoutes: { id: number; a: number; b: number }[] = [];
  for (const r of routes) {
    const shared = find(r.fromGroup) === find(r.toGroup);
    const via = shared ? sphereVia(linkRoutes, r.fromGroup, r.toGroup) : [];
    const received = { to: 0, from: 0 };
    for (const st of routeStages(r)) {
      const yb = beforeYear(st.year);
      for (const side of ['to', 'from'] as const) {
        const G = side === 'to' ? r.toGroup : r.fromGroup;
        const H = side === 'to' ? r.fromGroup : r.toGroup;
        const province = side === 'to' ? st.toProvince : r.from;
        const agriStart = groupAgriStart(h, G, r.year) ?? 0;
        const isolationYears = Math.max(0, r.year - agriStart);
        const isolation = contactIsolation(isolationYears);
        const pAgri = groupAgriStart(h, H, st.year);
        const partnerAge = pAgri === null ? 0 : Math.max(0, st.year - pAgri);
        const reach = tradeReach(h, G, province, st.year, yb, params.tradeFlow);
        let partnerPop = 0;
        const sb = snapshotAt(h, yb);
        for (let i = 0; i < h.landGroup.length; i++) if (h.landGroup[i] === H) partnerPop += sb.population[i];
        const poolPop = smoothstep(params.poolPopFrom, params.poolPopFull, partnerPop);
        const poolAge = pAgri === null ? 0 : smoothstep(0, params.poolAgeFull, partnerAge);
        const pool = poolPop * poolAge;
        const strength = CONTACT_SHOCK.strength[st.stage];
        const got = received[side];
        const increment = Math.max(0, strength - got);
        received[side] = Math.max(got, strength);
        const reachShare = reach.groupPop > 0 ? reach.pop / reach.groupPop : 0;
        const spread = params.spreadBase + (1 - params.spreadBase) * reachShare;
        const likelihood = shared ? 0 : isolation * pool * increment;
        const damage = shared ? 0 : params.damageMax * likelihood * spread;
        const computed = (r.contacts ?? []).find((c) => c.stage === st.stage && c.side === side) ?? null;
        out.push({
          route: r.id, stage: st.stage, year: st.year, side, group: G, partner: H, province, shared, sharedVia: via,
          agriStart, isolationYears, isolation, partnerPop, partnerAgriStart: pAgri, partnerAge, poolPop, poolAge, pool, groupPop: reach.groupPop,
          strength, received: got, increment, reachPop: reach.pop, reachShare, reachProvinces: reach.provinces.length, spread, likelihood, damage, computed,
        });
      }
    }
    if (!shared) parent.set(find(r.fromGroup), find(r.toGroup));
    linkRoutes.push({ id: r.id, a: r.fromGroup, b: r.toGroup });
  }
  if (useCache) cache.set(h, { n: h.snapshots.length, r: out });
  return out;
}

/** 既に同じ圏の 2 つのまとまりをつないだ航路の列（幅優先で最短の 1 本） */
function sphereVia(links: readonly { id: number; a: number; b: number }[], from: number, to: number): number[] {
  const prev = new Map<number, { g: number; id: number }>();
  const seen = new Set([from]);
  const q = [from];
  while (q.length) {
    const g = q.shift()!;
    if (g === to) break;
    for (const l of links) {
      const n = l.a === g ? l.b : l.b === g ? l.a : -1;
      if (n < 0 || seen.has(n)) continue;
      seen.add(n);
      prev.set(n, { g, id: l.id });
      q.push(n);
    }
  }
  const ids: number[] = [];
  for (let g = to; prev.has(g); g = prev.get(g)!.g) ids.push(prev.get(g)!.id);
  return ids.reverse();
}

/** 年 y の時点の残りの割合（接触が新しいほど 1 に近く、EP_FADE_YEARS 年で 0。段の年より前は 0） */
export const fadeAt = (est: Pick<OutbreakEstimate, 'year'>, year: number, fadeYears = EP_FADE_YEARS) =>
  year < est.year ? 0 : 1 - smoothstep(0, fadeYears, year - est.year);

/** まとまり G の年 y までの推定（G が受け取る側の段だけ）と、その時点の残りの被害の推定の最大 */
export function outbreaksAt(h: History, group: number, year: number): { list: (OutbreakEstimate & { fade: number; now: number })[]; maxNow: number } {
  const list = contactOutbreaks(h).filter((e) => e.group === group && e.year <= year).map((e) => { const fade = fadeAt(e, year); return { ...e, fade, now: e.damage * fade }; });
  return { list, maxNow: list.reduce((a, e) => Math.max(a, e.now), 0) };
}

/** 年代記の外洋の出来事（発見・交易・植民・初接触の人口減少）に対応する推定 */
export function eventOutbreaks(h: History, k: number): OutbreakEstimate[] {
  const e = h.events[k];
  if (!e || e.kind !== 'voyage' || !e.voyage) return [];
  const v = e.voyage;
  const all = contactOutbreaks(h).filter((x) => x.route === v.route && x.year === e.year);
  if (v.stage === 'contact') return all.filter((x) => x.computed !== null && x.computed.year === e.year && x.computed.province === v.to);
  if (v.stage === 'discover' || v.stage === 'trade' || v.stage === 'colony') return all.filter((x) => x.stage === v.stage);
  return [];
}

/** 仮置きの係数の一覧（表示・fix-report・試験で同じ値を出す） */
export const EP_ASSUMPTIONS = `隔絶の度合いは初接触の人口減少と同じ smoothstep(${CONTACT_SHOCK.isoFrom}, ${CONTACT_SHOCK.isoFull}, 隔絶年数)、相手の溜まり場の代理 = smoothstep(${EP_POOL_POP_FROM / 10_000} 万人, ${EP_POOL_POP_FULL / 10_000} 万人, 相手のまとまりの人口) × smoothstep(0, ${EP_POOL_AGE_FULL} 年, 相手の農耕からの年数)、接触の強さは発見 ${CONTACT_SHOCK.strength.discover}・交易の流れ ${CONTACT_SHOCK.strength.trade}・植民 ${CONTACT_SHOCK.strength.colony}（同じ航路で受けた分を差し引く）、広がりの代理 = ${EP_SPREAD_BASE} + ${1 - EP_SPREAD_BASE} × 交易網（交易量 ≥ ${EP_TRADE_FLOW}）で届く人口の割合、被害の推定 = ${EP_DAMAGE_MAX} × 起こりやすさ × 広がりの代理、接触から ${EP_FADE_YEARS} 年で残りは 0`;

export const EP_NOTE = '病気の流行の起こりやすさと被害の規模は、記録（外洋の航路・まとまりの人口・農耕の始まり・交易網）から仮置きの係数で推定した表示専用の値で、歴史の計算には使っていない（人口を減らした出来事ではない）。歴史で人口を減らしたのは「初接触の人口減少」の記録だけ。病気の種類・症状は扱わない';

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const popText = (v: number) => (v >= 1e8 ? `${(v / 1e8).toFixed(2)} 億人` : `${Math.round(v / 10_000)} 万人`);

/** 推定の本文の文と小窓の文 */
export function outbreakText(est: OutbreakEstimate): { text: string; computedText: string; notes: string[] } {
  const who = `まとまり #${est.group}（州 #${est.province} を含む）が${STAGE_NAME[est.stage]}の段（${est.year} 年）にまとまり #${est.partner} から受け取る側`;
  const text = est.shared
    ? `${who}: 既に航路 ${est.sharedVia.map((i) => `#${i}`).join('・')} で同じ接触の圏にあるので、病気の流行の起こりやすさ・被害の推定は 0（推定。免疫の代理）`
    : `${who}: 病気の流行の起こりやすさ ${pct(est.likelihood)}・人口の被害の推定 ${pct(est.damage)}（推定）`;
  const computedText = est.computed
    ? `歴史の計算（計算済み）: 初接触の人口減少 ${pct(est.computed.rate)}（${popText(est.computed.before)} → ${popText(est.computed.after)}。隔絶年数 ${est.computed.isolationYears} 年・側の倍率 ${est.computed.sideMult}）`
    : '歴史の計算（計算済み）: この段でこのまとまりの人口は減らしていない（初接触の人口減少は、まとまりにとって最初の外洋の航路の段で、接触の強さの増分があるときだけ）';
  const notes = [
    `隔絶年数 ${est.isolationYears} 年（まとまりで最初に農耕が始まった ${est.agriStart} 年から航路の発見まで）→ 隔絶の度合い ${est.isolation.toFixed(2)}`,
    `相手のまとまりの人口 ${popText(est.partnerPop)}（${beforeYear(est.year)} 年の記録）→ 人口の項 ${est.poolPop.toFixed(2)}、${est.partnerAgriStart === null ? '相手に農耕がない → 農耕の古さの項 0' : `相手の農耕から ${est.partnerAge} 年 → 農耕の古さの項 ${est.poolAge.toFixed(2)}`}、溜まり場の代理 ${est.pool.toFixed(2)}`,
    `接触の強さ ${est.strength}（同じ航路で既に受けた ${est.received} を差し引いた増分 ${est.increment.toFixed(1)}）`,
    `${est.year} 年の交易網で届く人口 ${popText(est.reachPop)}（${est.reachProvinces} 州）／まとまりの人口 ${popText(est.groupPop)} = ${pct(est.reachShare)} → 広がりの代理 ${est.spread.toFixed(2)}`,
    est.shared ? '接触済みのまとまりどうしは起こりやすさ 0 とした（間接の接触も含む）' : `起こりやすさ = 隔絶の度合い × 溜まり場の代理 × 増分 = ${est.likelihood.toFixed(3)}、被害の推定 = ${EP_DAMAGE_MAX} × 起こりやすさ × 広がりの代理 = ${est.damage.toFixed(3)}`,
    `係数（仮置き）: ${EP_ASSUMPTIONS}`,
    EP_NOTE,
  ];
  return { text, computedText, notes };
}
