// 陸の人の移動（州間人口移動。次の作業 22 周目）。
//
// 歴史の 1 ターン（10 年）ごとに、人口の更新（収容力 × 農法の水準へ近づく・干ばつで目標が下がる）の後で、
// 陸で接する州の間で人を移す。乱数は引かない（決定的な関数）。移した 1 件ごとに主因を記録し、
// 説明文は記録だけから組み立てる（記録にない理由は書かない。照合は migrationAudit.ts auditMigrationClaim・auditMigrationRecord）。
//
// 主因（1 件に 1 つ）:
//   pressure   = 人口圧: 充足率（人口 ÷ その年の目標人口）の差が大きい隣へ（空きのある州へ）。移り先が最近農耕の始まった州なら「農耕の開拓地への入植」（sub = frontier）
//   famine     = 飢饉: そのターンに凶作になった州から、凶作でない隣へ（目標を上回った分の一部。飢饉の死亡は人口の更新の減少で、ここでは数えない＝別勘定）
//   war        = 征服・戦乱: 前のターンの戦争で奪われた（講和で人口が減った）州から、奪った国の外の隣へ避難（sub = refuge）、
//                奪った国の古くからの州から、その州へ入植（sub = settle）
//   attraction = 交易・都市の引力: 引力（都市の静的な適合度と交易の通行量の平均）が高い隣へ
//
// 保存則と健全性: 移動では人口を増減しない（出た分 = 入った分。飢饉の死亡・増加は人口の更新の別勘定）。
//   1 州から 1 ターンに出る量は人口の MAX_OUT まで（負にならない）。移り先は目標 × CAP_OVER まで（収容力を大きく超えない）。
//   乾燥気候で水源の根拠がない州（citySuitability.ts aridWithoutWater、11 周目の是正と同じ条件）は移り先にしない（純流入 0）。
//   海を渡る移動は扱わない（陸の隣接 kind !== 'sea' だけ。外洋の植民・漂着は voyage.ts の別の扱い）。
//   魔物の多い（マナの濃い）州へは移りにくくする（減衰に 1 − 0.8 × 魔物の脅威。人の収容力そのものは変えないので、
//   マナ高濃度地の人口は既存の非対称（人の収容力と食材の輸入の条件）のまま）。魔族の人口（demonPopulation.ts）は人の移動と別で、ここでは動かさない。
//
// 係数はすべて仮置き（docs/fix-report.md 次の作業 22 周目）。

export type MigrationCause = 'pressure' | 'famine' | 'war' | 'attraction';
export type MigrationSub = 'frontier' | 'refuge' | 'settle';

export interface MigrationRecord {
  year: number;
  from: number;
  to: number;
  /** 移った人数（記録した移動だけを人口に反映する） */
  amount: number;
  cause: MigrationCause;
  sub?: MigrationSub;
  /** 移動の直前の充足率（人口 ÷ その年の目標人口）。移動の直前の人口はターンの途中の値なので年ごとの記録からは作り直せない（記録の値） */
  fillFrom: number;
  fillTo: number;
  /** attraction: 引力（0〜1） */
  attractFrom?: number;
  attractTo?: number;
  /** war: 州が戦争で奪われた年（refuge は from、settle は to の州） */
  foughtYear?: number;
  /** frontier: 移り先の農耕の始まった年 */
  frontierYear?: number;
}

export interface MigrationTurn {
  year: number;
  /** 移動の総量と主因別の量 */
  moved: number;
  byCause: Record<MigrationCause, number>;
  /** 記録の件数（History.migrations の [first, first + count)） */
  first: number;
  count: number;
  /** 飢饉の死亡（別勘定）: そのターンに凶作になった州で、人口の更新で減った人数 */
  famineDecline: number;
  /**
   * そのターンに凶作になった州（人口の更新で凶作の印が付いた州。移動とは別の記録）。
   * 飢饉の移動の照合（移った元がこの一覧にあり、移り先にない）に使う。古い写しにはない
   */
  faminePlaces?: number[];
  /** 保存則の控え: 移動の直前・直後の全州の人口の和（移動では変わらない。差は浮動小数の丸めだけ） */
  popBefore: number;
  popAfter: number;
  /** 非負の控え: 移動の直後の州の人口の最小値 */
  minAfter: number;
}

/** 係数（仮置き） */
export const MIGRATION = {
  /** 距離の減衰の長さ [km]（州都間の大圏距離） */
  km: 250,
  /** 人口圧: 充足率の比がこの倍以上で動く。動く量 = 均す量（両州の充足率がそろう移動量）× rate × 減衰 */
  pressRatio: 1.3,
  pressRate: 0.08,
  /** 人口圧の出る側の充足率の下限（狩猟採集の微小な揺れを除く） */
  pressMinFill: 0.5,
  /** 飢饉: 目標を上回った分のうち出る割合 */
  famineOut: 0.3,
  /** 避難: 奪われた州の人口のうち出る割合 / 入植: 奪われた州の空きのうち埋まる割合 */
  refugeFrac: 0.04,
  settleRate: 0.1,
  /** 入植の出る側: 力で奪われてからこの年数以上たった（古くからの）州 */
  settleCoreYears: 200,
  /** 引力: 差がこれ以上で動く。動く量 = 人口 × rate × 差 × 減衰 */
  attractGap: 0.15,
  attractRate: 0.02,
  /** 1 州から 1 ターンに出る量の上限（人口の割合） */
  maxOut: 0.2,
  /** 移り先の上限 = 目標人口 × capOver */
  capOver: 1.1,
  /** これより少ない移動は記録も反映もしない [人] */
  minAmount: 300,
  /** 農耕の開拓地: 移り先の農耕の始まりからこの年数以内 */
  frontierYears: 100,
  /** 同じ流域（川の水系）の隣は移りやすい */
  sameBasin: 1.2,
} as const;

/** 引力 = 0.5 × 都市の静的な適合度（0〜1）+ 0.5 × 交易の通行量（0〜1） */
export const attractionOf = (cityScore: number, traffic: number) => 0.5 * Math.max(0, Math.min(1, cityScore)) + 0.5 * Math.max(0, Math.min(1, traffic));

/** 減衰（0〜1）: (1 − 障壁) × exp(−距離 / km) × (1 − 0.8 × 移り先の魔物の脅威) × 同じ流域なら 1.2（上限 1） */
export const migrationDecay = (barrier: number, km: number, threatTo: number, sameBasin: boolean) =>
  Math.min(1, Math.max(0, 1 - barrier) * Math.exp(-km / MIGRATION.km) * (1 - 0.8 * Math.max(0, Math.min(1, threatTo))) * (sameBasin ? MIGRATION.sameBasin : 1));

export interface MigrationLink { to: number; barrier: number; kind: string }

/** 1 ターンの移動の入力（すべて移動の直前の状態。関数は pop だけを書き換える） */
export interface MigrationInput {
  year: number;
  pop: Float32Array;
  /** その年の目標人口（人口の更新で使ったもの。干ばつを含む） */
  target: ArrayLike<number>;
  links: (i: number) => readonly MigrationLink[];
  km: (a: number, b: number) => number;
  threat: ArrayLike<number>;
  basin: ArrayLike<number>;
  /** 移り先にしない州（乾燥・水源なし・収容力 0） */
  closed: (i: number) => boolean;
  farming: (i: number) => boolean;
  agricultureYear: ArrayLike<number>;
  /** そのターンに凶作になった州 */
  famineNow: (i: number) => boolean;
  /** 州が戦争で奪われた年（なければ −∞） */
  foughtAt: ArrayLike<number>;
  /** その講和で州を奪った国（なければ −1）。今の持ち主が奪った国のときだけ避難・入植を起こす（同じターンの後の戦争で別の国に移った州は除く） */
  foughtBy: ArrayLike<number>;
  conqueredAt: ArrayLike<number>;
  owner: ArrayLike<number>;
  /** 引力（attractionOf） */
  attraction: ArrayLike<number>;
  step: number;
}

interface Flow { rec: MigrationRecord }

/**
 * 1 ターンの移動を計算して pop に反映し、記録を返す。決定的（同じ入力なら同じ結果。州の番号の順に計算する）。
 * 量はすべて移動の直前の人口（pop0）から決め、出る側の上限・移り先の上限で縮めてから、minAmount 未満を落として反映する
 */
export function migrationStep(inp: MigrationInput): MigrationRecord[] {
  const { year, pop, target } = inp;
  const n = pop.length;
  const M = MIGRATION;
  const pop0 = Float64Array.from(pop);
  const T = (i: number) => Math.max(1, target[i]);
  const fill = (i: number) => pop0[i] / T(i);
  const room = (j: number) => (inp.closed(j) ? 0 : Math.max(0, M.capOver * T(j) - pop0[j]));
  const flows: Flow[] = [];
  const add = (r: Omit<MigrationRecord, 'year' | 'fillFrom' | 'fillTo'>) => {
    if (!(r.amount > 0)) return;
    flows.push({ rec: { year, ...r, fillFrom: fill(r.from), fillTo: fill(r.to) } });
  };
  const fought = (i: number) => inp.foughtAt[i] === year - inp.step;
  // 陸の隣（kind !== 'sea'）と減衰
  const near = (i: number) => inp.links(i).filter((l) => l.kind !== 'sea' && l.to !== i).map((l) => ({ j: l.to, d: migrationDecay(l.barrier, inp.km(i, l.to), inp.threat[l.to], inp.basin[i] === inp.basin[l.to]) }));
  /** total を重み（減衰 × 空き）で隣に配る */
  const spread = (_i: number, total: number, cand: { j: number; d: number }[], mk: (j: number, amount: number) => void) => {
    if (!(total > 0)) return;
    const w = cand.map((c) => c.d * room(c.j));
    const sw = w.reduce((s, x) => s + x, 0);
    if (!(sw > 0)) return;
    cand.forEach((c, k) => { if (w[k] > 0) mk(c.j, (total * w[k]) / sw); });
  };

  for (let i = 0; i < n; i++) {
    if (!(pop0[i] > 0)) continue;
    const nb = near(i);
    if (!nb.length) continue;
    // (b) 飢饉
    const fam = inp.famineNow(i);
    if (fam) {
      const cand = nb.filter((c) => !inp.famineNow(c.j) && fill(c.j) < 1);
      spread(i, M.famineOut * Math.max(0, pop0[i] - T(i)), cand, (j, amount) => add({ from: i, to: j, amount, cause: 'famine' }));
    }
    // (c) 征服・戦乱: 避難（奪った国の外の、同じターンに奪われていない隣へ）と入植（奪った国の古くからの隣の州から）
    if (fought(i) && inp.owner[i] >= 0 && inp.owner[i] === inp.foughtBy[i]) {
      const o = inp.owner[i];
      const cand = nb.filter((c) => inp.owner[c.j] !== o && !fought(c.j));
      spread(i, M.refugeFrac * pop0[i], cand, (j, amount) => add({ from: i, to: j, amount, cause: 'war', sub: 'refuge', foughtYear: year - inp.step }));
      const roomI = room(i);
      const src = nb.filter((c) => inp.owner[c.j] === o && !fought(c.j) && inp.conqueredAt[c.j] <= year - M.settleCoreYears && pop0[c.j] > 0);
      const ws = src.map((c) => c.d * pop0[c.j]);
      const sws = ws.reduce((s, x) => s + x, 0);
      if (roomI > 0 && sws > 0) src.forEach((c, k) => { if (ws[k] > 0) add({ from: c.j, to: i, amount: (M.settleRate * roomI * ws[k]) / sws, cause: 'war', sub: 'settle', foughtYear: year - inp.step }); });
    }
    // (a) 人口圧（飢饉の州は飢饉を主因にする）
    if (!fam && fill(i) >= M.pressMinFill) {
      for (const c of nb) {
        const j = c.j;
        if (inp.closed(j) || !(fill(i) >= M.pressRatio * fill(j))) continue;
        const x = (pop0[i] * T(j) - pop0[j] * T(i)) / (T(i) + T(j));
        const amount = M.pressRate * x * c.d;
        const ay = inp.agricultureYear[j];
        const frontier = inp.farming(j) && Number.isFinite(ay) && ay >= year - M.frontierYears;
        add({ from: i, to: j, amount, cause: 'pressure', ...(frontier ? { sub: 'frontier' as const, frontierYear: ay } : {}) });
      }
    }
    // (d) 交易・都市の引力（農耕の州から。移り先が目標に達していない）
    if (inp.farming(i)) {
      for (const c of nb) {
        const j = c.j;
        const gap = inp.attraction[j] - inp.attraction[i];
        if (inp.closed(j) || gap < M.attractGap || !(fill(j) < 1)) continue;
        add({ from: i, to: j, amount: M.attractRate * pop0[i] * gap * c.d, cause: 'attraction', attractFrom: inp.attraction[i], attractTo: inp.attraction[j] });
      }
    }
  }
  // 出る側の上限 → 移り先の上限（後の縮小は量を減らすだけなので、出る側の上限は保たれる）
  const out = new Float64Array(n), inn = new Float64Array(n);
  for (const f of flows) out[f.rec.from] += f.rec.amount;
  for (const f of flows) { const cap = M.maxOut * pop0[f.rec.from]; if (out[f.rec.from] > cap) f.rec.amount *= cap / out[f.rec.from]; }
  for (const f of flows) inn[f.rec.to] += f.rec.amount;
  for (const f of flows) { const r = room(f.rec.to); if (inn[f.rec.to] > r) f.rec.amount *= r > 0 ? r / inn[f.rec.to] : 0; }
  const recs = flows.map((f) => f.rec).filter((r) => r.amount >= M.minAmount);
  for (const r of recs) { pop[r.from] -= r.amount; pop[r.to] += r.amount; }
  for (const r of recs) { if (pop[r.from] < 0) pop[r.from] = 0; }
  return recs;
}

/** 主因の呼び名 */
export const MIGRATION_CAUSE_NAME: Record<MigrationCause, string> = {
  pressure: '人口圧', famine: '飢饉', war: '征服・戦乱', attraction: '交易・都市の引力',
};

const f2 = (x: number) => x.toFixed(2);
const people = (x: number) => (x >= 10_000 ? `約${Math.round(x / 1000).toLocaleString('en-US')}千人` : `約${Math.round(x / 100) * 100}人`);

/**
 * 移動の説明文（記録だけから組み立てる。照合は記録から作り直した文との完全一致）。label は州の呼び名
 */
export function migrationText(r: MigrationRecord, label: (i: number) => string): string {
  const head = `${r.year}年: ${label(r.from)}から${label(r.to)}へ${people(r.amount)}が移った（主因: ${MIGRATION_CAUSE_NAME[r.cause]}`;
  const fills = `充足率 ${f2(r.fillFrom)} → ${f2(r.fillTo)}`;
  switch (r.cause) {
    case 'pressure':
      return r.sub === 'frontier'
        ? `${head}・農耕の開拓地への入植。移り先は${r.frontierYear}年に農耕が始まり目標人口が上がった。${fills}）`
        : `${head}。${fills}、比 ${MIGRATION.pressRatio} 倍以上の差で空きのある州へ）`;
    case 'famine':
      return `${head}。移った元はそのターンに凶作になった州で、凶作でない隣へ。${fills}。飢饉の死亡はこの移動に含めない）`;
    case 'war':
      return r.sub === 'settle'
        ? `${head}・征服後の入植。移り先は${r.foughtYear}年の戦争で奪われた州で、奪った国の古くからの州から入植。${fills}）`
        : `${head}・避難。移った元は${r.foughtYear}年の戦争で奪われた州で、奪った国の外の隣へ。${fills}）`;
    case 'attraction':
      return `${head}。引力（都市の適合度と交易の通行量）${f2(r.attractFrom ?? 0)} → ${f2(r.attractTo ?? 0)}。${fills}）`;
  }
}

/** 主因別の集計（測定・表示用） */
export function migrationSummary(recs: readonly MigrationRecord[]): { count: number; moved: number; byCause: Record<MigrationCause, number>; countByCause: Record<MigrationCause, number>; frontier: number; refuge: number; settle: number } {
  const byCause: Record<MigrationCause, number> = { pressure: 0, famine: 0, war: 0, attraction: 0 };
  const countByCause: Record<MigrationCause, number> = { pressure: 0, famine: 0, war: 0, attraction: 0 };
  let moved = 0, frontier = 0, refuge = 0, settle = 0;
  for (const r of recs) {
    moved += r.amount; byCause[r.cause] += r.amount; countByCause[r.cause]++;
    if (r.sub === 'frontier') frontier += r.amount;
    if (r.sub === 'refuge') refuge += r.amount;
    if (r.sub === 'settle') settle += r.amount;
  }
  return { count: recs.length, moved, byCause, countByCause, frontier, refuge, settle };
}
