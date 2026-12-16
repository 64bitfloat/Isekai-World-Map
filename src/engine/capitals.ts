// 首都と遺跡: 国ごとの首都の場所・名前・そこにある理由（計算値とモデル・解釈を分ける）、遷都の理由、滅んだ国の首都の遺跡。
//
// 歴史エンジンの首都の決め方（モデルの規則）:
//  - 建国・独立・分立のとき、国が成立した州（国家形成の人口に最初に達した州・独立の核の州・地方政権の拠点）を首都にする
//  - 首都を奪われ、国が残れば、残る州で人口の最も多い州へ移す（遷都）。それ以外の遷都は計算していない
// ここでは、その結果（スナップショットの首都）を読み、立地の性質と国内の順位を計算値として示す。
// 「交易の結節点だから首都になった」のような因果はエンジンでは計算していないので、解釈として分けて書く。
// 首都の名前は地誌（gazetteer）の都市名（最初に住んだ民族の言葉 = 基層地名）。
import { HISTORY_STEP, snapshotAt, tradeAt, type History } from './history';
import { buildGazetteer, cityOf } from './gazetteer';
import { claim, type Claim } from './claims';
import { getGrid } from './sphere';

export interface CapitalMove {
  year: number;
  from: number;
  to: number;
  /** lost = 旧首都を奪われた / reseat = 国の分割・分立で拠点が変わった */
  cause: 'lost' | 'reseat';
  takenBy: number | null;
  reasons: Claim[];
}

export interface CapitalInfo {
  polity: number;
  year: number;
  province: number;
  name: string;
  etymology: string;
  /** この州が首都になった年 */
  since: number;
  /** 建国（成立）の州のままか */
  founding: boolean;
  ranks: { population: number; trade: number; centrality: number; of: number };
  /** 首都の妥当性の検証: 人口・交易・位置のいずれかで国内上位なら strong、どれも上位でなければ inertia（建国の地の慣性） */
  verdict: 'strong' | 'inertia';
  /** 計算値（立地の性質・国内の順位・首都になった経緯） */
  facts: Claim[];
  /** モデルの規則と解釈（なぜここが首都か） */
  chain: Claim[];
  moves: CapitalMove[];
  /** 遺跡の上に建つ首都なら、その遺跡 */
  ruin: Ruin | null;
}

export interface Ruin {
  province: number;
  name: string;
  /** 滅んだ国 */
  polity: number;
  fell: number;
  /** 後の国が首都として再利用した年と国 */
  reused: { polity: number; year: number }[];
  reasons: Claim[];
}

const km = (h: History, a: number, b: number) => {
  const g = getGrid();
  const P = h.map.provinces;
  const ca = P[a].center, cb = P[b].center;
  const dot = g.vx[ca] * g.vx[cb] + g.vy[ca] * g.vy[cb] + g.vz[ca] * g.vz[cb];
  return Math.acos(Math.max(-1, Math.min(1, dot))) * 6371;
};

/** 州の名前（都市名。名前がなければ州の番号） */
export function provinceName(h: History, province: number): { name: string; etymology: string } {
  const f = cityOf(buildGazetteer(h), province);
  return f ? { name: f.name, etymology: f.etymology } : { name: `州 #${province}`, etymology: '最初に住んだ民族の記録がなく、名前がない' };
}

/** 国の首都の変遷（成立から year まで、スナップショットごとの首都の変化） */
export function capitalMoves(h: History, polity: number, year: number): { since: number; moves: CapitalMove[] } {
  const moves: CapitalMove[] = [];
  let prev = -1;
  let since = h.polities[polity]?.founded ?? 0;
  const last = Math.min(year, h.snapshots[h.snapshots.length - 1]?.year ?? 0);
  for (let y = Math.max(0, Math.floor((h.polities[polity]?.founded ?? 0) / HISTORY_STEP) * HISTORY_STEP); y <= last; y += HISTORY_STEP) {
    const s = snapshotAt(h, y);
    const c = polity < s.capital.length ? s.capital[polity] : -1;
    if (c < 0) { prev = -1; continue; }
    if (prev >= 0 && c !== prev) {
      const owner = s.owner[prev];
      const lost = owner !== polity;
      const ref = { id: `capital:${polity}@${y}/move`, target: `polity:${polity},province:${prev},province:${c}`, year: y };
      const oldN = provinceName(h, prev).name, newN = provinceName(h, c).name;
      const rest: number[] = [];
      for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === polity) rest.push(i);
      const popRank = 1 + rest.filter((i) => s.population[i] > s.population[c]).length;
      const reasons: Claim[] = lost
        ? [
            claim('computed', 'earth', `${y} 年、旧首都${oldN}は${owner >= 0 ? `${h.polities[owner].name}の` : '国の'}領土になっていた（首都を失った）`, ref),
            claim('computed', 'earth', `新しい首都${newN}は、その年の国内 ${rest.length} 州のうち人口 ${popRank} 位`, ref),
            claim('model', 'earth', 'モデルの規則: 首都を奪われた国は、残る州で人口の最も多い州へ首都を移す（遷都の時点の人口で選ぶ。この表示は 10 年ごとの記録なので、順位がずれることがある）'),
          ]
        : [
            claim('computed', 'earth', `${y} 年、首都が${oldN}から${newN}へ変わった（旧首都は国内に残る）`, ref),
            claim('model', 'earth', 'モデルの規則: 国が地域ごとに割れた（内戦・中央崩壊）とき、元の国は残る地域の拠点を首都にする'),
          ];
      moves.push({ year: y, from: prev, to: c, cause: lost ? 'lost' : 'reseat', takenBy: lost && owner >= 0 ? owner : null, reasons });
      since = y;
    }
    prev = c;
  }
  return { since, moves };
}

/** 滅んだ国の首都の遺跡（year までに滅んだ国。最後の首都） */
export function ruinsAt(h: History, year: number): Ruin[] {
  const out: Ruin[] = [];
  for (const p of h.polities) {
    if (p.fell === null || p.fell > year) continue;
    // 最後の首都: 滅亡の直前の記録で首都だった州
    let cap = -1;
    for (let y = Math.floor(p.fell / HISTORY_STEP) * HISTORY_STEP; y >= Math.max(0, p.founded - HISTORY_STEP); y -= HISTORY_STEP) {
      const s = snapshotAt(h, y);
      if (p.id < s.capital.length && s.capital[p.id] >= 0) { cap = s.capital[p.id]; break; }
    }
    if (cap < 0) cap = p.originProvince;
    const reused: Ruin['reused'] = [];
    const seen = new Set<number>();
    for (let y = Math.ceil((p.fell + 1) / HISTORY_STEP) * HISTORY_STEP; y <= year; y += HISTORY_STEP) {
      const s = snapshotAt(h, y);
      for (let id = 0; id < s.capital.length; id++) if (id !== p.id && s.capital[id] === cap && !seen.has(id)) { seen.add(id); reused.push({ polity: id, year: y }); }
    }
    const nm = provinceName(h, cap);
    const ref = { id: `ruin:${p.id}`, target: `polity:${p.id},province:${cap}`, year: p.fell };
    const reasons: Claim[] = [
      claim('computed', 'earth', `${p.name}は ${p.fell} 年に滅んだ。最後の首都は${nm.name}`, ref),
      claim('model', 'earth', 'モデル: 滅んだ国の最後の首都を遺跡とする（城壁・建物がどれだけ残ったかは計算していない）'),
      claim('model', 'earth', `地名は最初に住んだ民族の言葉のまま残る（基層地名）: ${nm.etymology}`),
      ...reused.map((r) => claim('computed', 'earth', `${r.year} 年、${h.polities[r.polity].name}の首都になった（遺跡の上に新しい都が建つ）`, { id: `ruin:${p.id}/reuse:${r.polity}`, target: `polity:${r.polity},province:${cap}`, year: r.year })),
      ...(reused.length ? [claim('inference', 'earth', '前の都の城壁・道・人の集まりを引き継げる場所なので再び都になったと考えられる（再利用の利点は計算していない: 解釈）')] : []),
    ];
    out.push({ province: cap, name: nm.name, polity: p.id, fell: p.fell, reused, reasons });
  }
  return out;
}

/** 国の首都と、そこにある理由（year の時点）。国がなければ null */
export function capitalInfo(h: History, polity: number, year: number): CapitalInfo | null {
  const s = snapshotAt(h, year);
  if (polity >= s.capital.length) return null;
  const cap = s.capital[polity];
  if (cap < 0) return null;
  const P = h.map.provinces;
  const realm: number[] = [];
  for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === polity) realm.push(i);
  const n = realm.length;
  const traffic: ArrayLike<number> = h.trade.length ? tradeAt(h, year).traffic : new Float32Array(P.length);
  const rank = (score: (i: number) => number, better: 'high' | 'low') =>
    1 + realm.filter((i) => (better === 'high' ? score(i) > score(cap) : score(i) < score(cap))).length;
  const meanKm = (i: number) => (n ? realm.reduce((a, j) => a + km(h, i, j), 0) / n : 0);
  const kmCache = new Map<number, number>();
  const meanKmC = (i: number) => { let v = kmCache.get(i); if (v === undefined) { v = meanKm(i); kmCache.set(i, v); } return v; };
  const ranks = {
    population: rank((i) => s.population[i], 'high'),
    trade: rank((i) => traffic[i] ?? 0, 'high'),
    centrality: n > 60 ? 0 : rank(meanKmC, 'low'),
    of: n,
  };
  const p = P[cap];
  const pol = h.polities[polity];
  const { since, moves } = capitalMoves(h, polity, year);
  const founding = moves.length === 0 && cap === pol.originProvince;
  const nm = provinceName(h, cap);
  const irrigated = p.cells.some((c) => h.world.ecology.irrigable[c] === 1);
  const ref = (k: string) => ({ id: `capital:${polity}@${year}/${k}`, target: `polity:${polity},province:${cap}`, year });
  const facts: Claim[] = [
    claim('computed', 'earth', `首都は${nm.name}（州 #${cap}）。${since} 年から首都${founding ? `（${pol.parent >= 0 ? '独立・分立の拠点' : '建国の地'}）` : ''}`, ref('site')),
    claim('computed', 'earth', `国内 ${n} 州のうち人口 ${ranks.population} 位（約 ${Math.round(s.population[cap] / 1e4)} 万人）`, ref('population')),
    claim('computed', 'earth', `交易の通行量は国内 ${ranks.trade} 位（${(traffic[cap] ?? 0).toFixed(2)}、世界最大 = 1）`, ref('trade')),
    ...(ranks.centrality > 0 ? [claim('computed', 'earth', `国土の中心への近さは国内 ${ranks.centrality} 位（国内の州までの平均 ${Math.round(meanKmC(cap) / 10) * 10} km）`, ref('centrality'))] : []),
  ];
  const site: string[] = [];
  if (p.riverMouth) site.push('大河の河口');
  else if (p.coastal) site.push('海に面する');
  if (irrigated) site.push('灌漑できる河川沿いの平野');
  if (p.lakeCells.length) site.push('湖に面する');
  if (p.fortress >= 0.4) site.push(`守りやすい地形（城塞の適性 ${p.fortress.toFixed(2)}）`);
  if (p.sanctuary > 0.5) site.push(`マナの泉の聖地（聖地の度合い ${p.sanctuary.toFixed(2)}）`);
  if (site.length) facts.push(claim('computed', 'earth', `立地: ${site.join('・')}`, ref('features')));
  const chain: Claim[] = [
    claim('model', 'earth', founding
      ? `モデルの規則: 国は成立した州（${pol.parent >= 0 ? '独立・分立の核の州' : '国家形成の人口に最初に達した州'}）を首都にし、奪われない限り移さない`
      : 'モデルの規則: 首都を奪われた国は、残る州で人口の最も多い州へ移す（ほかの理由の遷都は計算していない）'),
  ];
  const top = (r: number) => r > 0 && r <= Math.max(1, Math.ceil(n / 10));
  if (top(ranks.trade) && (traffic[cap] ?? 0) > 0.05) chain.push(claim('inference', 'earth', '交易路の結節点にあり、通行税と市が都の富を支えたと考えられる（解釈。首都の選び方には交易を使っていない）'));
  if (p.riverMouth || p.coastal) chain.push(claim('inference', 'earth', '港・河口の水運で物資と兵を集めやすいと考えられる（解釈）'));
  if (irrigated && top(ranks.population)) chain.push(claim('inference', 'earth', '灌漑農耕の余剰が人口を養い、国家の中心になったと考えられる（解釈）'));
  if (p.fortress >= 0.4) chain.push(claim('inference', 'earth', '守りやすい地形が都を外敵から守ったと考えられる（解釈。戦争の防衛力には州の地形を使っている）'));
  const strong = ranks.population <= 3 || ranks.trade <= 3 || (ranks.centrality > 0 && ranks.centrality <= Math.max(1, Math.ceil(n / 3)));
  if (!strong) {
    chain.push(claim('inference', 'earth', `首都は人口・交易・位置のどれでも国内上位でない。${founding ? '建国の地' : '遷都先'}にとどまっているのは、モデルが首都を奪われたとき以外の遷都を計算していないため（現実なら遷都が検討されうる: 推測）`));
  }
  moves.forEach((m) => chain.push(...m.reasons.filter((c) => c.nature !== 'model')));
  const ruin = ruinsAt(h, year).find((r) => r.province === cap && r.polity !== polity && r.reused.some((u) => u.polity === polity)) ?? null;
  if (ruin) chain.push(claim('computed', 'earth', `${h.polities[ruin.polity].name}（${ruin.fell} 年に滅亡）の都の遺跡の上に建つ`, { id: `ruin:${ruin.polity}`, target: `polity:${ruin.polity},province:${cap}`, year: ruin.fell }));
  return { polity, year, province: cap, name: nm.name, etymology: nm.etymology, since, founding, ranks, verdict: strong ? 'strong' : 'inertia', facts, chain, moves, ruin };
}
