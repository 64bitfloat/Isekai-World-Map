/**
 * 政体選択の内訳を集計する（再実行できる計測。歴史の計算には使わない）。
 * 各国の成立時に記録した候補（kindCandidates）から、
 *  - 候補が王国だけだった割合 / 他の候補もあったのに王国が選ばれた割合
 *  - 各政体が候補から落ちた条件（満たさなかった facts の組み合わせ）
 *  - 王国だけが候補だった州の地理（どの条件に近かったか）
 * を数える。再実行: `KIND_STATS=1 npx vitest run polityKindStats`（4 つの世界。KIND_STATS_OUT=ファイル で結果を書き出す）
 */
import type { World } from '../types/world';
import { politiesAt, type History, type KindCandidate, type PolityKind } from './history';
import { nationTraits } from './nationTraits';
import { buildProvinces } from './provinces';

export interface KindStats {
  /** 政体を選んだ回数（建国 + 分離・独立） */
  creations: number;
  founded: number;
  split: number;
  /** 選ばれた政体（灌漑の王国は irrigation） */
  chosen: Record<string, number>;
  /** 王国（灌漑を含む）が選ばれた回数 */
  kingdom: number;
  /** 王国しか条件を満たさなかった回数 */
  onlyKingdom: number;
  /** 他の候補も満たしたのに王国が選ばれた回数 */
  kingdomDespiteAlternatives: number;
  /** 他の候補があった回数と、そのときの王国の確率の平均（実際の重み / 地理の重みだけ） */
  withAlternatives: number;
  meanPKingdom: number;
  meanPKingdomGeoOnly: number;
  /** 分離・独立で王国を継承の重みつきで選んだ回数 */
  inheritedKingdom: number;
  /** 各政体の候補が条件を満たした回数 */
  met: Record<string, number>;
  /** 各政体が候補から落ちた条件（満たさなかった facts のラベルを ' + ' でつないだもの）ごとの回数 */
  failedBy: Record<string, Record<string, number>>;
  /** 王国だけが候補だった州の地理（回数） */
  onlyKingdomProfile: Record<string, number>;
  /** 存続している国（1000・2000・3000 年）の数と王国の数、王国の統治の形 */
  aliveNationYears: number;
  aliveKingdom: number;
  aliveKinds: Record<string, number>;
  kingdomRegime: Record<string, number>;
}

const inc = (m: Record<string, number>, k: string, v = 1) => { m[k] = (m[k] ?? 0) + v; };
const factOf = (c: KindCandidate | undefined, label: string) => c?.facts.find((f) => f.label === label);
const isKingdom = (k: string) => k === 'kingdom' || k === 'irrigation';

/** 重みの内訳（facts の「選ばれる重み」の式）から地理の重みを読む */
function geoWeight(c: KindCandidate): number {
  const t = factOf(c, '選ばれる重み')?.test ?? '';
  const m = /地理 ([\d.]+)/.exec(t);
  return m ? Number(m[1]) * (/草原 0\.15/.test(t) ? 0.15 : 1) : 0;
}

export function emptyKindStats(): KindStats {
  return {
    creations: 0, founded: 0, split: 0, chosen: {}, kingdom: 0, onlyKingdom: 0, kingdomDespiteAlternatives: 0,
    withAlternatives: 0, meanPKingdom: 0, meanPKingdomGeoOnly: 0, inheritedKingdom: 0, met: {}, failedBy: {},
    onlyKingdomProfile: {}, aliveNationYears: 0, aliveKingdom: 0, aliveKinds: {}, kingdomRegime: {},
  };
}

/** 1 つの世界の歴史を集計に加える（平均は finalizeKindStats で割る） */
export function addKindStats(s: KindStats, world: World, h: History, years = [1000, 2000, 3000], regime = true) {
  const P = buildProvinces(world).provinces;
  const eco = world.ecology;
  for (const pol of h.polities) {
    const c = pol.kindCandidates;
    if (!c?.length) continue;
    s.creations++;
    if (pol.parent >= 0) s.split++; else s.founded++;
    const ch = c.find((x) => x.chosen);
    if (ch) inc(s.chosen, ch.kind);
    for (const x of c) if (x.met) inc(s.met, x.kind);
    for (const x of c) {
      if (x.met || x.kind === 'kingdom') continue;
      const failed = x.facts.filter((f) => f.met === false).map((f) => f.label);
      inc((s.failedBy[x.kind] ??= {}), failed.length ? failed.join(' + ') : '（記録なし）');
    }
    const alts = c.filter((x) => x.met && !isKingdom(x.kind));
    const king = pol.kind === 'kingdom';
    if (king) {
      s.kingdom++;
      if (!alts.length) s.onlyKingdom++; else s.kingdomDespiteAlternatives++;
      if (pol.parent >= 0 && /分離元の継承 1/.test(factOf(c.find((x) => x.kind === 'kingdom'), '選ばれる重み')?.test ?? '')) s.inheritedKingdom++;
    }
    if (alts.length) {
      s.withAlternatives++;
      const kk = c.filter((x) => isKingdom(x.kind) && x.met);
      s.meanPKingdom += kk.reduce((a, x) => a + (x.p ?? 0), 0);
      const tg = c.filter((x) => x.met).reduce((a, x) => a + geoWeight(x), 0);
      s.meanPKingdomGeoOnly += kk.reduce((a, x) => a + geoWeight(x), 0) / Math.max(1e-9, tg);
    }
    // 王国だけが候補だった州の地理: どの政体の条件に近かったか
    if (!alts.length) {
      const pr = P[pol.originProvince];
      const prof = s.onlyKingdomProfile;
      inc(prof, '合計');
      const merchant = c.find((x) => x.kind === 'merchant');
      const traffic = factOf(merchant, '交易量（世界最大 = 1）')?.value ?? 0;
      if (pr.coastal) {
        inc(prof, '海に面する（河口なし）');
        if (traffic > 0.05) inc(prof, '海に面し交易量 0.05〜0.15');
        else inc(prof, '海に面し交易量 0.05 以下');
      } else {
        inc(prof, '内陸');
        const waterway = (factOf(merchant, '大河が流れるか湖に面する（内陸の水運）')?.value ?? 0) > 0;
        if (waterway && traffic > 0.15) inc(prof, '内陸の水運で交易量 0.15〜0.3（商業共和国の閾値に届かない）');
      }
      const irr = c.find((x) => x.kind === 'irrigation');
      const irrigable = (factOf(irr, '灌漑可能（大河が流れる）')?.value ?? 0) > 0;
      const arid = factOf(irr, '乾燥度')?.value ?? 0;
      if (irrigable && arid < 0.5) inc(prof, `灌漑可能で乾燥度 < 0.5（${arid >= 0.25 ? '0.25〜0.5' : '0.25 未満'}）`);
      if (!irrigable && arid >= 0.5) inc(prof, '乾燥度 ≥ 0.5 で灌漑できない');
      const ratio = eco.pastoral[pr.center] / Math.max(1e-9, eco.agriculture[pr.center]);
      if (ratio > 1) inc(prof, '牧畜 > 農耕（遊牧の閾値 1.5 に届かない）');
      else if (ratio > 0.7) inc(prof, '牧畜が農耕の 0.7〜1 倍');
      if (pr.sanctuary > 0.3) inc(prof, '聖地度 0.3〜0.5');
    }
  }
  for (const y of years) for (const p of politiesAt(h, y)) {
    s.aliveNationYears++;
    const k = h.polities[p.id].kind as PolityKind;
    inc(s.aliveKinds, k);
    if (k !== 'kingdom') continue;
    s.aliveKingdom++;
    if (regime) { const t = nationTraits(h, p.id, y); if (t) inc(s.kingdomRegime, t.regime.kind); }
  }
}

export function finalizeKindStats(s: KindStats): KindStats {
  return { ...s, meanPKingdom: s.meanPKingdom / Math.max(1, s.withAlternatives), meanPKingdomGeoOnly: s.meanPKingdomGeoOnly / Math.max(1, s.withAlternatives) };
}

const pct = (v: number, d: number) => `${((100 * v) / Math.max(1, d)).toFixed(1)}%`;
const list = (m: Record<string, number>, d: number) => Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${pct(v, d)}`).join('、');

/** 集計を読める文章にする（fix-report に貼る形） */
export function formatKindStats(s: KindStats): string {
  const N = s.creations;
  const lines = [
    `政体を選んだ回数 ${N}（建国 ${s.founded}・分離と独立 ${s.split}）。王国 ${s.kingdom}（${pct(s.kingdom, N)}）`,
    `王国しか条件を満たさなかった: ${s.onlyKingdom}（全体の ${pct(s.onlyKingdom, N)}）`,
    `他の候補も満たしたのに王国が選ばれた: ${s.kingdomDespiteAlternatives}（${pct(s.kingdomDespiteAlternatives, N)}）`,
    `他の候補があった ${s.withAlternatives}（${pct(s.withAlternatives, N)}）: 王国の確率の平均 ${s.meanPKingdom.toFixed(3)}、地理の重みだけなら ${s.meanPKingdomGeoOnly.toFixed(3)}`,
    `分離・独立で継承の重みつきの王国 ${s.inheritedKingdom}`,
    `条件を満たした割合: ${list(Object.fromEntries(Object.entries(s.met).filter(([k]) => k !== 'kingdom')), N)}`,
    `選ばれた政体: ${list(s.chosen, N)}`,
    '候補から落ちた条件:',
    ...Object.entries(s.failedBy).map(([k, m]) => `  ${k}: ${list(m, N)}`),
    `王国だけが候補だった州（${s.onlyKingdomProfile['合計'] ?? 0}）の地理: ${list(Object.fromEntries(Object.entries(s.onlyKingdomProfile).filter(([k]) => k !== '合計')), s.onlyKingdomProfile['合計'] ?? 1)}`,
    `存続している国（年ごと）${s.aliveNationYears}: ${list(s.aliveKinds, s.aliveNationYears)}`,
    s.aliveKingdom && Object.keys(s.kingdomRegime).length ? `王国の統治の形: ${list(s.kingdomRegime, s.aliveKingdom)}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}
