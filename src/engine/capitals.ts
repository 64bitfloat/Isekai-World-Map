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
  /**
   * 記録の前後から推定した遷都の理由（10 年ごとの記録の比較で、その間の経過は記録していない）:
   * lost = 記録の年に旧首都が他国の領土か無主だった（旧首都を失ったと推定）/ reseat = 旧首都は国内に残る（分割・分立で拠点が変わったと推定）
   */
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
  /** 国内の順位（centrality が 0 なら計算していない: 61 州以上の国） */
  ranks: { population: number; trade: number; centrality: number; of: number };
  /**
   * モデル上の評価（独自の基準。首都の妥当性の独立した検証ではない）:
   * meets = 人口か交易（交易量 > 0 のときだけ）の国内 3 位以内、または中心への近さが上位 3 分の 1 /
   * fails = どれも満たさない / trivial = 3 州以下の国（人口の順位だけで必ず満たすので評価しない）
   */
  verdict: 'meets' | 'fails' | 'trivial';
  /** 評価の基準と、そのうち満たした項目・計算していない項目（表示用の文） */
  criterion: { rule: string; met: string[]; notComputed: string[] };
  /** 計算値（立地の性質・国内の順位・首都になった経緯） */
  facts: Claim[];
  /** 実際の首都の選び方（エンジンのモデルの規則） */
  rule: Claim[];
  /** 解釈（交易・水運などの立地の理由。首都の選び方には使っていない） */
  chain: Claim[];
  moves: CapitalMove[];
  /** 遺跡の上に建つ首都なら、その遺跡 */
  ruin: Ruin | null;
}

export interface Ruin {
  /** 滅亡前に最後に記録された首都の州（記録から取れなければ -1 = 不明）。滅亡の時点の首都とは限らない */
  province: number;
  name: string;
  /** 滅亡前に最後に首都を記録した年（観測年。不明なら null） */
  lastSeen: number | null;
  /** 滅んだ国 */
  polity: number;
  fell: number;
  /**
   * 滅亡の後の記録で、同じ州が別の国の首都として記録された年（10 年ごとの記録の年。滅亡と同じ年の記録を含む）と国。
   * after = 前の記録（滅亡より後の記録でその国の首都が別の州・その国の成立が滅亡より後）から、滅亡より後に首都になったと確かめられた。
   * false なら、滅亡より前から別の国の首都だった可能性を記録から除外できない（「後に首都になった」とは書かない）
   */
  reused: { polity: number; year: number; after: boolean; since: number | null }[];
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
      const prevY = y - HISTORY_STEP;
      const reasons: Claim[] = [
        claim('computed', 'earth', `${prevY} 年の記録の首都は${oldN}、${y} 年の記録の首都は${newN}`, ref),
        ...(lost
          ? [
              claim('computed', 'earth', `${y} 年の記録で、旧首都${oldN}は${owner >= 0 ? `${h.polities[owner].name}の領土` : 'どの国の領土でもない（無主）'}`, ref),
              claim('computed', 'earth', `新しい首都${newN}は、${y} 年の記録の国内 ${rest.length} 州のうち人口 ${popRank} 位`, ref),
              claim('inference', 'earth', `→ 記録の前後から、旧首都を失ったための遷都と推定する（${prevY}〜${y} 年の間の経過は記録していないので、失った経緯・時期は特定できない）`),
              claim('model', 'earth', 'モデルの規則: 首都を奪われた国は、残る州で人口の最も多い州へ首都を移す（遷都の時点の人口で選ぶ。この表示は 10 年ごとの記録なので、順位がずれることがある）'),
            ]
          : [
              claim('computed', 'earth', `${y} 年の記録で、旧首都${oldN}は国内に残る`, ref),
              claim('inference', 'earth', `→ 記録の前後から、国の分割・分立（内戦・中央崩壊）で拠点が変わったと推定する（${prevY}〜${y} 年の間の経過は記録していない）`),
              claim('model', 'earth', 'モデルの規則: 国が地域ごとに割れた（内戦・中央崩壊）とき、元の国は残る地域の拠点を首都にする'),
            ]),
      ];
      moves.push({ year: y, from: prev, to: c, cause: lost ? 'lost' : 'reseat', takenBy: lost && owner >= 0 ? owner : null, reasons });
      since = y;
    }
    prev = c;
  }
  return { since, moves };
}

/**
 * 滅んだ国の首都の遺跡（year までに滅んだ国。滅亡前に最後に記録された首都）。
 * 記録は 10 年ごとなので、最後の記録から滅亡までの間に首都が変わったかは分からない: 「最後の首都」と断定せず、
 * 「滅亡前に最後に記録された首都」とし、滅亡（対象・滅亡年）と首都の記録（対象・観測年）を別々の根拠にする（ループ 7 の P0-2）。
 * 同じ州が別の国の首都として記録されても、滅亡より前から首都だった可能性を前の記録で除外できない限り「後に首都になった」とは書かない
 */
export function ruinsAt(h: History, year: number): Ruin[] {
  const out: Ruin[] = [];
  for (const p of h.polities) {
    if (p.fell === null || p.fell > year) continue;
    // 滅亡前に最後に記録された首都: 滅亡より前の記録で首都だった州（滅亡の年の記録では首都は −1）
    let cap = -1;
    let seen: number | null = null;
    for (let y = Math.floor(p.fell / HISTORY_STEP) * HISTORY_STEP; y >= Math.max(0, p.founded - HISTORY_STEP); y -= HISTORY_STEP) {
      const s = snapshotAt(h, y);
      if (s.year !== y) continue;
      if (p.id < s.capital.length && s.capital[p.id] >= 0) { cap = s.capital[p.id]; seen = y; break; }
    }
    // 滅亡の根拠（対象 = 国・時点 = 滅亡年）と、首都の記録の根拠（対象 = 国と州・時点 = 観測年）を分ける
    const fellRef = { id: `ruin:${p.id}/fell`, target: `polity:${p.id}`, year: p.fell };
    const fellClaim = claim('computed', 'earth', `${p.name}は ${p.fell} 年に滅んだ`, fellRef);
    if (cap < 0 || seen === null) {
      // 記録の首都がない（成立と滅亡が同じ記録の間など）: 建国の地で代用せず、不明と表示する
      out.push({ province: -1, name: '不明', lastSeen: null, polity: p.id, fell: p.fell, reused: [], reasons: [
        fellClaim,
        claim('computed', 'earth', `滅亡前の首都は記録（10 年ごと）から取れない（不明）`, { id: `ruin:${p.id}/seen`, target: `polity:${p.id}`, year: p.fell }),
        claim('model', 'earth', 'モデル: 滅んだ国の、滅亡前に最後に記録された首都の州を遺跡の州とする。記録がないので遺跡の場所も不明'),
      ] });
      continue;
    }
    const reused: Ruin['reused'] = [];
    const used = new Set<number>();
    // 滅亡と同じ年の記録から探す（同じ年に別の国の首都になった場合も拾う）
    for (let y = Math.ceil(p.fell / HISTORY_STEP) * HISTORY_STEP; y <= year; y += HISTORY_STEP) {
      const s = snapshotAt(h, y);
      if (s.year !== y) break;
      for (let id = 0; id < s.capital.length; id++) {
        if (id === p.id || s.capital[id] !== cap || used.has(id)) continue;
        used.add(id);
        // 滅亡より後に首都になったかの確認: その国の成立が滅亡より後か、滅亡以降・この記録より前の記録で首都が別の州（または国がない）
        const q = h.polities[id];
        let since: number | null = null;
        if (q && q.founded > p.fell) since = q.founded;
        else {
          for (let r = y - HISTORY_STEP; r >= p.fell; r -= HISTORY_STEP) {
            const sr = snapshotAt(h, r);
            if (sr.year !== r) break;
            if (id >= sr.capital.length || sr.capital[id] !== cap) { since = r; break; }
          }
        }
        reused.push({ polity: id, year: y, after: since !== null, since });
      }
    }
    const nm = provinceName(h, cap);
    const reasons: Claim[] = [
      fellClaim,
      claim('computed', 'earth', `滅亡前に最後に記録された首都は${nm.name}（州 #${cap}。${seen} 年の記録）`, { id: `ruin:${p.id}/seen`, target: `polity:${p.id},province:${cap}`, year: seen }),
      claim('model', 'earth', `記録は 10 年ごと: ${seen} 年の記録から ${p.fell} 年の滅亡までの間に首都が移ったかは記録していないので、滅亡の時点の首都（最後の首都）とは断定しない`),
      claim('model', 'earth', 'モデル: 滅んだ国の、滅亡前に最後に記録された首都の州を遺跡の州とする（城壁・建物が残ったか、どこにあったかは計算していない）'),
      claim('model', 'earth', `地名は最初に住んだ民族の言葉のまま残る（基層地名）: ${nm.etymology}`),
      ...reused.map((r) => claim('computed', 'earth', r.after
        ? `${r.year} 年の記録で、同じ州（州 #${cap}）が${h.polities[r.polity].name}の首都。${h.polities[r.polity].founded > p.fell! ? `この国の成立（${h.polities[r.polity].founded} 年）は滅亡より後` : `${r.since} 年の記録ではこの国の首都は別の州`}なので、滅亡の後に首都になった（州単位の一致。正確な年は ${r.since}〜${r.year} 年の間）`
        : `${r.year} 年の記録で、同じ州（州 #${cap}）が${h.polities[r.polity].name}の首都（州単位の一致）。滅亡より前からこの国の首都だった可能性を前の記録で除外できないので、首都になった時期は決めない`,
      { id: `ruin:${p.id}/reuse:${r.polity}`, target: `polity:${r.polity},province:${cap}`, year: r.year })),
      ...(reused.length ? [
        claim('model', 'earth', '州の一致は、同じ地点に都を建てた・遺跡の建物を再利用したことを意味しない（都の地点・建物の残存は計算していない）'),
        ...(reused.some((r) => r.after) ? [claim('inference', 'earth', '前の都の城壁・道・人の集まりを引き継げる州なので再び都になったと考えることもできる（再利用は計算していない: 解釈）')] : []),
      ] : []),
    ];
    out.push({ province: cap, name: nm.name, lastSeen: seen, polity: p.id, fell: p.fell, reused, reasons });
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
  // 実際の首都の選び方（エンジンのモデルの規則）。順位・評価の基準・解釈とは別に示す
  const rule: Claim[] = [
    claim('model', 'earth', founding
      ? `モデルの規則（実際の選び方）: 国は成立した州（${pol.parent >= 0 ? '独立・分立の核の州' : '国家形成の人口に最初に達した州'}）を首都にし、奪われない限り移さない`
      : 'モデルの規則（実際の選び方）: 首都を奪われた国は、残る州で人口の最も多い州へ移す。分立のときは元の国が残る地域の拠点を首都にする（ほかの理由の遷都は計算していない）'),
    claim('model', 'earth', '交易・水運・灌漑・地形は、首都の選び方に使っていない（下の解釈は結果の説明で、選んだ理由ではない）'),
  ];
  const chain: Claim[] = [];
  const top = (r: number) => r > 0 && r <= Math.max(1, Math.ceil(n / 10));
  if (top(ranks.trade) && (traffic[cap] ?? 0) > 0.05) chain.push(claim('inference', 'earth', '交易路の結節点にあり、通行税と市が都の富を支えたと考えられる（解釈。首都の選び方には交易を使っていない）'));
  if (p.riverMouth || p.coastal) chain.push(claim('inference', 'earth', '港・河口の水運で物資と兵を集めやすいと考えられる（解釈）'));
  if (irrigated && top(ranks.population)) chain.push(claim('inference', 'earth', '灌漑農耕の余剰が人口を養い、国家の中心になったと考えられる（解釈）'));
  if (p.fortress >= 0.4) chain.push(claim('inference', 'earth', '守りやすい地形が都を外敵から守ったと考えられる（解釈。戦争の防衛力には州の地形を使っている）'));
  // モデル上の評価（独自の基準）。交易量が 0 なら交易の順位は使わない（全州 0 で同順位 1 位になるため）。中心の順位は 60 州以下だけ
  const centralTop = Math.max(1, Math.ceil(n / 3));
  const tradeOk = (traffic[cap] ?? 0) > 0 && ranks.trade <= 3;
  const met = [
    ...(ranks.population <= 3 ? [`人口 ${ranks.population} 位（3 位以内）`] : []),
    ...(tradeOk ? [`交易 ${ranks.trade} 位（3 位以内）`] : []),
    ...(ranks.centrality > 0 && ranks.centrality <= centralTop ? [`中心への近さ ${ranks.centrality} 位（上位 ${centralTop} 位以内）`] : []),
  ];
  const notComputed = [
    ...(ranks.centrality === 0 ? ['中心への近さの順位（61 州以上の国は計算していない）'] : []),
    ...((traffic[cap] ?? 0) > 0 ? [] : ['交易の順位（首都の州の交易量が 0 なので評価に使わない）']),
  ];
  const verdict: CapitalInfo['verdict'] = n <= 3 ? 'trivial' : met.length ? 'meets' : 'fails';
  const criterion = {
    rule: 'モデル上の評価の基準（独自の基準。首都の妥当性の独立した検証ではない）: 人口か交易の国内 3 位以内、または国土の中心への近さが上位 3 分の 1',
    met, notComputed,
  };
  if (verdict === 'fails') {
    chain.push(claim('inference', 'earth', `首都は評価の基準（人口・交易・位置）のどれも満たさない。${founding ? '建国の地' : '遷都先'}にとどまっているのは、モデルが首都を奪われたとき以外の遷都を計算していないため（現実なら遷都が検討されうる: 推測）`));
  }
  const moveNotes = moves.flatMap((m) => m.reasons.filter((c) => c.nature !== 'model'));
  chain.push(...moveNotes);
  const ruin = ruinsAt(h, year).find((r) => r.province === cap && r.polity !== polity && r.reused.some((u) => u.polity === polity)) ?? null;
  if (ruin) {
    const u = ruin.reused.find((x) => x.polity === polity)!;
    facts.push(claim('computed', 'earth', `首都の州は、${h.polities[ruin.polity].name}（${ruin.fell} 年に滅亡）の滅亡前に最後に記録された首都（${ruin.lastSeen} 年の記録）と同じ州（${u.year} 年の記録で一致。州単位の一致${u.after ? '' : '。滅亡より前からこの国の首都だった可能性は除外できない'}）`, { id: `ruin:${ruin.polity}/reuse:${polity}`, target: `polity:${ruin.polity},polity:${polity},province:${cap}`, year: u.year }));
    rule.push(claim('model', 'earth', '州が同じでも、前の都の遺跡の上に建つか・建物を再利用したかは計算していない'));
  }
  return { polity, year, province: cap, name: nm.name, etymology: nm.etymology, since, founding, ranks, verdict, criterion, facts, rule, chain, moves, ruin };
}
