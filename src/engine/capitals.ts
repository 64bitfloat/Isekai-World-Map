// 首都と遺跡: 国ごとの首都の場所・名前・そこにある理由（計算値とモデル・解釈を分ける）、遷都の理由、滅んだ国の首都の遺跡。
//
// 歴史エンジンの首都の決め方（モデルの規則。次の作業 8 周目 = 版 22 から首都の適合度 citySuitability.ts を使う）:
//  - 建国・分立のとき、国が成立した州（国家形成の人口に最初に達した州・地方政権の拠点）を首都にする。
//    分立の拠点の点数（人口と距離）には、版 24 から乾燥気候で水源の根拠がない州に ARID_NO_WATER を掛ける（版 23 以前は掛けない）
//  - 独立（版 23 以降）: 独立が成立し領土と新国の政体が決まった後に、独立した州の全体を新国の政体の重みで評価し、首都の適合度の最も高い州を首都にする。
//    独立の核（独立と政体の判定の対象）は、独立の候補の州のうち人口が最大の州の半分以上の州から、分離元の政体の重みで適合度の最も高い州（核と首都は違いうる）。
//    版 22 は核 = 首都、版 21 以前は核 = 首都 = 候補の州で人口の最も多い州
//  - 首都を奪われ、国が残れば、残る州で首都の適合度の最も高い州へ移す（遷都。版 21 以前は人口の最も多い州）
//  - 50 年ごとに、慣性つきの遷都の天秤（据え置きの上乗せ・保有年数の割引・遷都の費用・首都の年数）で自ら遷都する（版 22 以降。版 21 以前は任意の遷都なし）
// 規則の文は、表示している歴史の版（capitalRuleEra: 歴史の engineVersion、なければ記録から推定）に合わせて書き分け、旧版の記録に現行の規則を断定しない。
// ここでは、その結果（スナップショットの首都）を読み、立地の性質・国内の順位・首都の適合度の内訳と遷都の天秤を計算値として示す。
// 適合度の内訳と天秤はこの年の記録（ターンの終わりの人口・交易）から計算し直した値で、遷都の判定（ターンの途中の値）とは時点がずれうる。
// 遷都の判定そのものの値は、年代記の遷都の出来事の計算値にある。
// 首都の名前は地誌（gazetteer）の都市名（最初に住んだ民族の言葉 = 基層地名）。
import { HISTORY_STEP, foundingCapital, snapshotAt, tradeAt, type History } from './history';
import { buildGazetteer, cityOf } from './gazetteer';
import { claim, type Claim } from './claims';
import { getGrid } from './sphere';
import { aridWater } from './water';
import { ARID_NO_WATER, NUCLEUS_POP, RELOCATE_EVERY, STAY_BONUS, STAY_MIN_YEARS, SUIT_PART_NAME, realmSuitability, relocationBalance, staticSuitability, topParts, type RelocationBalance, type SuitScore } from './citySuitability';

export interface CapitalMove {
  year: number;
  from: number;
  to: number;
  /**
   * 記録の前後から推定した遷都の理由（10 年ごとの記録の比較で、その間の経過は記録していない）:
   * lost = 記録の年に旧首都が他国の領土か無主だった（旧首都を失ったと推定）/ reseat = 旧首都は国内に残る（分割・分立で拠点が変わったと推定）。
   * 次の作業 5 周目から、遷都・中央崩壊の出来事の記録（版 19 以降）があれば、推定ではなくその記録を理由の根拠にする。
   * 成立の年の記録で首都が起源の州でなければ、成立の年に起源の州 → 記録の首都の移動を 1 件として出す。
   * chosen = 首都の適合度の天秤による遷都の記録（次の作業 8 周目、版 22 以降）がある移動
   */
  cause: 'lost' | 'reseat' | 'chosen';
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
  /**
   * 首都の適合度（次の作業 8 周目）: この年の記録（人口・交易の通行量・領土）から計算し直した、首都の州の適合度・国内の順位・
   * 遷都の天秤（据え置きの値と最良の候補の値）。遷都の判定そのもの（ターンの途中の値）は年代記の遷都の出来事の計算値
   */
  suitability: { score: SuitScore; rank: number; of: number; balance: RelocationBalance | null };
}

/**
 * 「滅亡の後に首都になった」を確かめた前の根拠（ループ 8 の P1-4）。成立と前の首都の記録を別々の根拠として持つ:
 *  - founded: その国の成立が滅亡より後（根拠 = 国の成立年）
 *  - none: 前の記録（year）でその国の首都の記録がない（国が記録にない・首都 −1。「首都は別の州」とは書かない）
 *  - other: 前の記録（year）でその国の首都は別の州（province）
 */
export type RuinPrior = { kind: 'founded'; year: number } | { kind: 'none'; year: number } | { kind: 'other'; year: number; province: number };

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
  reused: { polity: number; year: number; after: boolean; since: number | null; prior: RuinPrior | null }[];
  reasons: Claim[];
}

const km = (h: History, a: number, b: number) => {
  const g = getGrid();
  const P = h.map.provinces;
  const ca = P[a].center, cb = P[b].center;
  const dot = g.vx[ca] * g.vx[cb] + g.vy[ca] * g.vy[cb] + g.vz[ca] * g.vz[cb];
  return Math.acos(Math.max(-1, Math.min(1, dot))) * 6371;
};

/**
 * 表示している歴史の首都の選び方の版（次の作業 9 周目、Codex P2）。歴史は保存から再生すると今のエンジンで計算し直すが、
 * 歴史の記録そのもの（書き出し・古い計算結果）を表示する場合に、実際の計算と違う規則を現行として断定しないために使う:
 *  - v24: 版 24 以降（次の作業 10 周目）。分立の拠点（= 分立した国の首都）の点数に、乾燥気候で水源の根拠がない州は ARID_NO_WATER を掛ける
 *  - v23: 版 23（歴史に engineVersion = 23）。独立の首都は独立後の領内の最適合地（新国の政体の重み）。分立の拠点は人口と距離だけで選ぶ
 *  - v22: 版 22（engineVersion がなく、適合度で選んだ遷都の記録がある）。独立の核 = 首都（人口の核の近傍から分離元の政体の重み）、任意遷都あり
 *  - v21: 版 21 以前（engineVersion がなく、人口で選んだ遷都の記録がある）。首都陥落時は人口最大州、任意遷都なし、独立の核は人口最大州
 *  - unknown: engineVersion も遷都の記録もなく、版 22 と版 21 以前を区別できない
 */
export type CapitalRuleEra = 'v24' | 'v23' | 'v22' | 'v21' | 'unknown';
export function capitalRuleEra(h: History): CapitalRuleEra {
  if (h.engineVersion !== undefined) return h.engineVersion >= 24 ? 'v24' : h.engineVersion === 23 ? 'v23' : h.engineVersion === 22 ? 'v22' : 'v21';
  const rel = h.events.filter((e) => e.kind === 'relocate');
  if (rel.some((e) => e.relocation === 'chosen' || (e.facts ?? []).some((f) => f.label.startsWith('遷都先の州の首都適合度')))) return 'v22';
  if (rel.some((e) => (e.facts ?? []).some((f) => f.label.startsWith('遷都先の州の人口（')))) return 'v21';
  return 'unknown';
}
/** 版の注記（規則の文の頭に付ける） */
const ERA_TAG: Record<CapitalRuleEra, string> = {
  v24: '',
  v23: '（この歴史は版 23 の計算）',
  v22: '（この歴史は版 22 の計算）',
  v21: '（この歴史は版 21 以前の計算）',
  unknown: '（この歴史の記録には計算の版がなく、版 22 か版 21 以前かを記録から区別できない）',
};

/**
 * 州の名前（都市名。名前がなければ州の番号）。year を渡すと、その年の記録（snapshotAt と同じ丸め）の時点の名前
 * （次の作業 15 周目: 規模で付け直した都市は付け直した年から新しい名）。省くと最初の名（基層地名）
 */
export function provinceName(h: History, province: number, year?: number): { name: string; etymology: string } {
  const f = cityOf(buildGazetteer(h), province, year === undefined ? undefined : snapshotAt(h, year).year);
  return f ? { name: f.name, etymology: f.etymology } : { name: `州 #${province}`, etymology: '最初に住んだ民族の記録がなく、名前がない' };
}

/** 国の首都の変遷（成立から year まで、スナップショットごとの首都の変化） */
export function capitalMoves(h: History, polity: number, year: number): { since: number; moves: CapitalMove[] } {
  const moves: CapitalMove[] = [];
  let prev = -1;
  let since = h.polities[polity]?.founded ?? 0;
  const last = Math.min(year, h.snapshots[h.snapshots.length - 1]?.year ?? 0);
  const pol = h.polities[polity];
  /**
   * 次の作業 5 周目: 首都が動いた年代記の記録（遷都・中央崩壊。国が首都を失い、残る州へ首都を移した記録）。
   * (from, to] の年にあって、最後の記録の首都が to の州なら、その記録を遷都の根拠にする（記録の前後からの推定にしない）
   */
  const recorded = (from: number, to: number, cap: number, chosen = false) => {
    let hit: { e: History['events'][number]; k: number } | null = null;
    h.events.forEach((e, k) => {
      if (e.year <= from || e.year > to || e.polities[0] !== polity) return;
      if (chosen ? e.kind === 'relocate' && e.relocation === 'chosen' : (e.kind === 'relocate' && e.relocation !== 'chosen') || (e.kind === 'collapse' && e.split?.from === polity)) hit = { e, k };
    });
    const r = hit as { e: History['events'][number]; k: number } | null;
    return r && r.e.province === cap ? r : null;
  };
  const recordedClaim = (r: { e: History['events'][number]; k: number }, ref: { id: string; target: string; year: number }) => {
    const deps = (r.e.facts ?? []).filter((f) => f.label.startsWith('首都（') || f.label.startsWith('遷都先の州')).flatMap((f) => (f.id ? [f.id] : []));
    // 版 21 以前の遷都の記録（遷都先の計算値が人口）は人口の最も多い州、版 22 以降は首都の適合度の最も高い州
    const byPop = (r.e.facts ?? []).some((f) => f.label.startsWith('遷都先の州の人口（'));
    return { ...claim('computed', 'earth', `${r.e.year} 年の出来事「${r.e.title}」（年代記 #${r.k}）: 首都を失い、${r.e.kind === 'collapse' ? '中央崩壊で残った地域の拠点' : byPop ? '残る州で人口の最も多い州' : '残る州で首都の適合度の最も高い州'}へ首都を移した`, ref), ...(deps.length ? { deps } : {}) };
  };
  /** 首都の適合度の天秤による遷都の記録の根拠（次の作業 8 周目） */
  const chosenClaim = (r: { e: History['events'][number]; k: number }, ref: { id: string; target: string; year: number }) => {
    const fv = (p: string) => (r.e.facts ?? []).find((f) => f.label.startsWith(p));
    const val = fv('遷都先の値'), stay = fv('据え置きの値');
    const deps = [val, stay, fv('今の首都を首都にしてからの年数')].flatMap((f) => (f?.id ? [f.id] : []));
    return { ...claim('computed', 'earth', `${r.e.year} 年の出来事「${r.e.title}」（年代記 #${r.k}）: 遷都先の値 ${val ? val.value.toFixed(3) : '?'}（適合度 × 保有年数の割引 − 遷都の費用）が今の首都の据え置きの値 ${stay ? stay.value.toFixed(3) : '?'} を上回り、首都を移した`, ref), ...(deps.length ? { deps } : {}) };
  };
  let first = true;
  for (let y = Math.max(0, Math.floor((pol?.founded ?? 0) / HISTORY_STEP) * HISTORY_STEP); y <= last; y += HISTORY_STEP) {
    const s = snapshotAt(h, y);
    const c = polity < s.capital.length ? s.capital[polity] : -1;
    if (c < 0) { prev = -1; continue; }
    // 次の作業 5 周目: 成立の年の記録で、首都がすでに起源の州（成立した州）でない（成立と同じターンに起源の州を失った）。
    // 以前は最初の記録の首都から変遷を始めたので、起源の州からの遷都が表示に出なかった
    // 次の作業 9 周目: 版 23 以降の独立は、成立時の首都（独立した州の最適合地）が独立の核（起源の州）と違うことがある。それは移動ではない
    const seat = pol ? foundingCapital(h, polity) : -1;
    if (first && pol && y === pol.founded && seat >= 0 && c !== seat) {
      const o = seat;
      const owner = s.owner[o];
      const lost = owner !== polity;
      const ref = { id: `capital:${polity}@${y}/founding-move`, target: `polity:${polity},province:${o},province:${c}`, year: y };
      const oN = provinceName(h, o, y).name, cN = provinceName(h, c, y).name;
      const r = recorded(y - 1, y, c);
      const reasons: Claim[] = [
        claim('computed', 'earth', `${y} 年に${oN}を拠点に成立（国の記録の起源の州）。同じ ${y} 年の記録の首都は${cN}`, ref),
        claim('computed', 'earth', `${y} 年の記録で、起源の州${oN}は${lost ? (owner >= 0 ? `${h.polities[owner].name}の領土` : 'どの国の領土でもない（無主）') : '国内に残る'}`, ref),
        ...(r
          ? [recordedClaim(r, ref)]
          : [claim('inference', 'earth', `→ 記録の前後から、成立と同じターンに起源の州から首都が移ったと推定する（同じ年の首都の移転の出来事の記録はない）`)]),
        claim('model', 'earth', lost
          ? 'モデルの規則: 首都を奪われた国は、残る州で首都の適合度の最も高い州（版 21 までの歴史は人口の最も多い州）へ首都を移す。成立と同じターンの戦争でも同じ'
          : 'モデルの規則: 国が地域ごとに割れた（中央崩壊）とき、元の国は残る地域の拠点を首都にする'),
      ];
      moves.push({ year: y, from: o, to: c, cause: lost ? 'lost' : 'reseat', takenBy: lost && owner >= 0 ? owner : null, reasons });
      since = y;
    }
    first = false;
    if (prev >= 0 && c !== prev) {
      const owner = s.owner[prev];
      const lost = owner !== polity;
      const ref = { id: `capital:${polity}@${y}/move`, target: `polity:${polity},province:${prev},province:${c}`, year: y };
      const oldN = provinceName(h, prev, y).name, newN = provinceName(h, c, y).name;
      const rest: number[] = [];
      for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === polity) rest.push(i);
      const popRank = 1 + rest.filter((i) => s.population[i] > s.population[c]).length;
      const prevY = y - HISTORY_STEP;
      const r = lost ? recorded(prevY, y, c) : null;
      // 次の作業 12 周目: 天秤による遷都の後、同じターンの別の出来事（独立・内戦など）で旧首都を失った場合も、記録の首都の移動は天秤による遷都。
      // 旧首都を失ったことが、遷都の出来事より後の出来事の移転（moves）に記録されているときだけ（記録がなければ従来どおり首都を失った遷都と推定する）
      const rcAny = recorded(prevY, y, c, true);
      const lostAfter = lost && rcAny ? h.events.find((e, k) => k > rcAny.k && e.year === rcAny.e.year && (e.moves ?? []).some((m) => m.p === prev && m.from === polity)) ?? null : null;
      const rc = !lost || lostAfter ? rcAny : null;
      if (rc) {
        // 次の作業 8 周目: 首都の適合度の天秤による遷都（旧首都は国内に残る。同じターンの後の出来事で失ったときはその記録を示す）
        moves.push({ year: y, from: prev, to: c, cause: 'chosen', takenBy: null, reasons: [
          claim('computed', 'earth', `${prevY} 年の記録の首都は${oldN}、${y} 年の記録の首都は${newN}`, ref),
          lostAfter
            ? claim('computed', 'earth', `${y} 年の記録で、旧首都${oldN}は${owner >= 0 ? `${h.polities[owner].name}の領土` : 'どの国の領土でもない（無主）'}（遷都の後、同じ年の出来事「${lostAfter.title}」の移転で国を離れた）`, ref)
            : claim('computed', 'earth', `${y} 年の記録で、旧首都${oldN}は国内に残る`, ref),
          chosenClaim(rc, ref),
          claim('model', 'earth', `モデルの規則: ${RELOCATE_EVERY} 年ごとに、国内で最も値の高い州（首都の適合度 × 保有年数の割引 − 遷都の費用）が今の首都の据え置きの値（適合度 × ${1 + STAY_BONUS}）を上回り、今の首都を ${STAY_MIN_YEARS} 年以上保っていれば遷都する（係数は仮置き）`),
        ] });
        since = y;
        prev = c;
        continue;
      }
      const reasons: Claim[] = [
        claim('computed', 'earth', `${prevY} 年の記録の首都は${oldN}、${y} 年の記録の首都は${newN}`, ref),
        ...(lost
          ? [
              claim('computed', 'earth', `${y} 年の記録で、旧首都${oldN}は${owner >= 0 ? `${h.polities[owner].name}の領土` : 'どの国の領土でもない（無主）'}`, ref),
              claim('computed', 'earth', `新しい首都${newN}は、${y} 年の記録の国内 ${rest.length} 州のうち人口 ${popRank} 位`, ref),
              // 次の作業 5 周目: 遷都・中央崩壊の出来事の記録があれば、それを根拠にする（版 19 より前の保存・記録のない移り方は従来どおり推定）
              r
                ? recordedClaim(r, ref)
                : claim('inference', 'earth', `→ 記録の前後から、旧首都を失ったための遷都と推定する（${prevY}〜${y} 年の間の経過は記録していないので、失った経緯・時期は特定できない）`),
              claim('model', 'earth', 'モデルの規則: 首都を奪われた国は、残る州で首都の適合度の最も高い州へ首都を移す（版 21 までの歴史は人口の最も多い州。遷都の時点の値で選ぶので、10 年ごとの記録の人口の順位とはずれることがある）'),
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
        let prior: RuinPrior | null = null;
        if (q && q.founded > p.fell) { since = q.founded; prior = { kind: 'founded', year: q.founded }; }
        else {
          for (let r = y - HISTORY_STEP; r >= p.fell; r -= HISTORY_STEP) {
            const sr = snapshotAt(h, r);
            if (sr.year !== r) break;
            if (id >= sr.capital.length || sr.capital[id] < 0) { since = r; prior = { kind: 'none', year: r }; break; }
            if (sr.capital[id] !== cap) { since = r; prior = { kind: 'other', year: r, province: sr.capital[id] }; break; }
          }
        }
        reused.push({ polity: id, year: y, after: since !== null, since, prior });
      }
    }
    const nm = provinceName(h, cap, seen);
    const reasons: Claim[] = [
      fellClaim,
      claim('computed', 'earth', `滅亡前に最後に記録された首都は${nm.name}（州 #${cap}。${seen} 年の記録）`, { id: `ruin:${p.id}/seen`, target: `polity:${p.id},province:${cap}`, year: seen }),
      claim('model', 'earth', `記録は 10 年ごと: ${seen} 年の記録から ${p.fell} 年の滅亡までの間に首都が移ったかは記録していないので、滅亡の時点の首都（最後の首都）とは断定しない`),
      claim('model', 'earth', 'モデル: 滅んだ国の、滅亡前に最後に記録された首都の州を遺跡の州とする（城壁・建物が残ったか、どこにあったかは計算していない）'),
      claim('model', 'earth', `地名は最初に住んだ民族の言葉で付き、支配者が変わっても残る（基層地名。ただし小さいうちに別の言葉の国に移り大きく育った町は付け直す）。${seen} 年の記録の名の語源: ${nm.etymology}`),
      // 後の首都化（ループ 8 の P1-4）: 後の首都の記録・前の根拠（成立か前の首都の記録）・結論を別々の根拠にする。
      // 結論は、滅亡・前の根拠・後の記録の 3 つに依存する（1 つの参照にまとめない）
      ...reused.flatMap((r) => reuseClaims(h, p.id, p.fell!, cap, r)),
      ...(reused.length ? [
        claim('model', 'earth', '州の一致は、同じ地点に都を建てた・遺跡の建物を再利用したことを意味しない（都の地点・建物の残存は計算していない）'),
        ...(reused.some((r) => r.after) ? [claim('inference', 'earth', '同じ州が別の国の首都の州になったのは、水・交易・守りなど州の立地が続けて有利だったためと考えることもできる（同じ都市が続いたか、道や建物を引き継いだかは計算していない: 解釈）')] : []),
      ] : []),
    ];
    out.push({ province: cap, name: nm.name, lastSeen: seen, polity: p.id, fell: p.fell, reused, reasons });
  }
  return out;
}

/** 後の首都化の根拠の ID（遺跡の国 x・後の国 q） */
export const reuseRefId = (x: number, q: number, part?: 'prior' | 'after') => `ruin:${x}/reuse:${q}${part ? `/${part}` : ''}`;

/** 遺跡の州が後に別の国の首都になったことの根拠（後の記録・前の根拠・結論を別々の主張にする） */
function reuseClaims(h: History, x: number, fell: number, cap: number, r: Ruin['reused'][number]): Claim[] {
  const qn = h.polities[r.polity].name;
  const late = claim('computed', 'earth', r.after
    ? `${r.year} 年の記録で、同じ州（州 #${cap}）が${qn}の首都（州単位の一致）`
    : `${r.year} 年の記録で、同じ州（州 #${cap}）が${qn}の首都（州単位の一致）。滅亡より前からこの国の首都だった可能性を前の記録で除外できないので、首都になった時期は決めない`,
  { id: reuseRefId(x, r.polity), target: `polity:${r.polity},province:${cap}`, year: r.year });
  if (!r.after || !r.prior) return [late];
  const pr = r.prior;
  // 成立が滅亡より後という比較の主張は、成立年だけでなく滅亡年にも依存する（ループ 9 の P1-4）
  const priorClaim = pr.kind === 'founded'
    ? { ...claim('computed', 'earth', `${qn}の成立は ${pr.year} 年（${h.polities[x].name}の滅亡 ${fell} 年より後）`, { id: reuseRefId(x, r.polity, 'prior'), target: `polity:${r.polity},polity:${x}`, year: pr.year }), deps: [`ruin:${x}/fell`] }
    : pr.kind === 'none'
      ? claim('computed', 'earth', `${pr.year} 年の記録では、${qn}の首都の記録がない（首都なし: その国が記録にないか、首都を持たない）`, { id: reuseRefId(x, r.polity, 'prior'), target: `polity:${r.polity}`, year: pr.year })
      : claim('computed', 'earth', `${pr.year} 年の記録では、${qn}の首都は別の州（${provinceName(h, pr.province, pr.year).name}、州 #${pr.province}）`, { id: reuseRefId(x, r.polity, 'prior'), target: `polity:${r.polity},province:${pr.province}`, year: pr.year });
  const deps = [`ruin:${x}/fell`, reuseRefId(x, r.polity, 'prior'), reuseRefId(x, r.polity)];
  // 時期は記録の間で確定できる範囲だけ（ループ 9 の P1-4）: 区間内に少なくとも一度首都になった。最初の首都化の年・その後ずっと首都だったかは決めない
  const after = { ...claim('computed', 'earth', `→ 滅亡（${fell} 年）・${pr.kind === 'founded' ? `成立（${pr.year} 年）` : `${pr.year} 年の記録（${pr.kind === 'none' ? '首都なし' : '首都は別の州'}）`}・${r.year} 年の記録から、滅亡の後、${r.since}〜${r.year} 年の間に少なくとも一度この州が首都になった（記録は 10 年ごとなので、その間の最初の首都化の年や、首都であり続けたかは決めない）`,
    { id: reuseRefId(x, r.polity, 'after'), target: `polity:${x},polity:${r.polity},province:${cap}`, year: r.year }), deps };
  return [late, priorClaim, after];
}

/**
 * 首都の選び方の規則の文（次の作業 9 周目、Codex P2）: 表示している歴史の版（capitalRuleEra）ごとに、実際の計算の規則を書く。
 * how は国の成り立ち（建国・独立・分立）。版が分からなければ、版 22 と版 21 以前の両方の規則を並べ、どちらかを断定しない
 */
export function capitalRule(era: CapitalRuleEra, how: 'found' | 'secession' | 'split'): Claim[] {
  const tag = ERA_TAG[era];
  const found = '国は国家形成の人口に最初に達した州を首都にする（成立時の領土はその 1 州なので、領内の最適合地と同じ）';
  const secV23 =  `独立した国の首都は、独立が成立し領土（移った州）と新国の政体が決まった後に、独立した州の全体を新国の政体の重みで評価し、首都の適合度の最も高い州に置く（独立の核 = 独立と政体の判定の対象の州は、候補の州のうち人口が最大の州の ${NUCLEUS_POP} 倍以上の州から分離元の政体の重みで適合度の最も高い州。核と首都は違う州になりうる）`;
  const sec: Record<'v24' | 'v23' | 'v22' | 'v21', string> = {
    v24: secV23,
    v23: secV23,
    v22: `独立の核（首都）は、独立の候補の州のうち人口が最大の州の ${NUCLEUS_POP} 倍以上の州から、分離元の政体の重みで首都の適合度の最も高い州を選ぶ（独立後の領内全体・新国の政体の重みでは評価し直さない）`,
    v21: '独立の核（首都）は、独立の候補の州のうち人口の最も多い州を選ぶ（首都の適合度は使わない）',
  };
  const split: Record<'v24' | 'v22' | 'v21', string> = {
    v24: `分立した地方政権は拠点の州を首都にする（元の首都・中央崩壊では残る州で適合度の最も高い州。ほかの拠点は、内戦の最初の拠点 = 首都から遠い有力な州のうち人口 × 首都からの距離、2 つ目以降 = 既存の拠点からの距離 × √人口の最も大きい州で、乾燥気候で水源の根拠がない州はこの点数に × ${ARID_NO_WATER}（首都の適合度と同じ倍率・仮置き）。拠点の候補は内戦では首都から統治の到達範囲の半分より遠く人口が国家形成の半分以上の州、中央崩壊では残る州。候補でない州も最も近い拠点の国に入るので、領内に拠点より首都に向く州がありうる）`,
    v22: '分立した地方政権は拠点の州（元の首都・中央崩壊では残る州で適合度の最も高い州・ほかは人口と距離で選んだ州）を首都にする',
    v21: '分立した地方政権は拠点の州（元の首都・中央崩壊では残る州で人口の最も多い州・ほかは人口と距離で選んだ州）を首都にする',
  };
  const after: Record<'v22' | 'v21', string> = {
    v22: `その後は ${RELOCATE_EVERY} 年ごとに遷都の天秤（国内で最も値の高い州の「適合度 × 保有年数の割引 − 遷都の費用」が、今の首都の「適合度 × ${1 + STAY_BONUS}」を上回り、今の首都を ${STAY_MIN_YEARS} 年以上保っていれば遷都）で首都を移し、首都を奪われれば残る州で適合度の最も高い州へ移す`,
    v21: 'その後に自ら遷都することはなく（任意の遷都なし）、首都を奪われれば残る州で人口の最も多い州へ移す',
  };
  const howText = (e: 'v24' | 'v23' | 'v22' | 'v21') => (how === 'found' ? found : how === 'secession' ? sec[e] : split[e === 'v21' ? 'v21' : e === 'v24' ? 'v24' : 'v22']);
  const afterOf = (e: 'v24' | 'v23' | 'v22' | 'v21') => after[e === 'v21' ? 'v21' : 'v22'];
  const main = era === 'unknown'
    ? `モデルの規則（実際の選び方）${tag}: 版 22 なら「${howText('v22')}。${afterOf('v22')}」、版 21 以前なら「${howText('v21')}。${afterOf('v21')}」`
    : `モデルの規則（実際の選び方）${tag}: ${howText(era)}。${afterOf(era)}`;
  const suitDef = `首都の適合度 = 水源・気候・港・守りやすい地形・聖地・魔導適性と魔石（静的な要素、世界だけで決まる）と、国内の人口の比・交易の通行量・国土の中心への近さ（動的な要素）の重み付き和。重みは政体で変わり（教国は聖地、魔導国は魔導適性・魔石、商業共和国は港・交易、辺境伯領は守り、王国は人口・中心）、乾燥気候で水源の根拠がなければ合計 × ${ARID_NO_WATER}。重み・係数は仮置き`;
  return [
    claim('model', 'earth', main),
    claim('model', 'earth', era === 'v21'
      ? `${suitDef}。版 21 以前の歴史の首都の選択には適合度を使っていない（上の適合度・遷都の天秤は、この年の記録から現行モデルで計算し直した参考値）`
      : era === 'unknown' ? `${suitDef}。この歴史が適合度で首都を選んだか（版 22）は記録から決められない（上の値は現行モデルで計算し直した値）` : suitDef),
    claim('model', 'earth', `下の立地の解釈（交易・水運・灌漑・地形が都を支えたという因果の文）は結果の説明で、計算した因果ではない。首都の選び方に使ったのは${era === 'v21' ? '人口（と建国・分立の拠点）だけ' : era === 'unknown' ? '、版 22 なら上の適合度の数値、版 21 以前なら人口' : '上の適合度の数値だけ'}`),
  ];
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
  const seat = foundingCapital(h, polity);
  const founding = moves.length === 0 && cap === seat;
  const era = capitalRuleEra(h);
  const nm = provinceName(h, cap, year);
  const irrigated = p.cells.some((c) => h.world.ecology.irrigable[c] === 1);
  const ref = (k: string) => ({ id: `capital:${polity}@${year}/${k}`, target: `polity:${polity},province:${cap}`, year });
  const facts: Claim[] = [
    claim('computed', 'earth', `首都は${nm.name}（州 #${cap}）。${since} 年から首都${founding ? `（${seat !== pol.originProvince ? '独立の成立時に置いた首都' : pol.parent >= 0 ? '独立・分立の拠点' : '建国の地'}）` : ''}`, ref('site')),
    claim('computed', 'earth', `国内 ${n} 州のうち人口 ${ranks.population} 位（約 ${Math.round(s.population[cap] / 1e4)} 万人）`, ref('population')),
    claim('computed', 'earth', `交易の通行量は国内 ${ranks.trade} 位（${(traffic[cap] ?? 0).toFixed(2)}、世界最大 = 1）`, ref('trade')),
    ...(ranks.centrality > 0 ? [claim('computed', 'earth', `国土の中心への近さは国内 ${ranks.centrality} 位（国内の州までの平均 ${Math.round(meanKmC(cap) / 10) * 10} km）`, ref('centrality'))] : []),
  ];
  // 次の作業 9 周目: 独立の核と成立時の首都が違う国（版 23 以降の独立）は、独立の出来事の計算値（首都と核の適合度・独立した州の数）を示す
  const secK = h.events.findIndex((e) => e.kind === 'secession' && e.year === pol.founded && e.polities[0] === polity);
  const secEv = secK >= 0 ? h.events[secK] : null;
  if (secEv && secEv.capital !== undefined && secEv.capital !== pol.originProvince) {
    const fv = (pre: string) => (secEv.facts ?? []).find((f) => f.label.startsWith(pre));
    const fc = fv('独立後の首都の州の首都適合度'), fo = fv('独立の核の州の首都適合度'), fm = fv('独立した州');
    const deps = [fc, fo, fm].flatMap((f) => (f?.id ? [f.id] : []));
    facts.push({ ...claim('computed', 'earth', `${pol.founded} 年の出来事「${secEv.title}」（年代記 #${secK}）: 独立した ${fm ? fm.value : '?'} 州のうち、新国の政体の重みで首都の適合度の最も高い${provinceName(h, secEv.capital, pol.founded).name}（州 #${secEv.capital}、${fc ? fc.value.toFixed(3) : '?'}）を首都に置いた。独立の核（建国の州）は${provinceName(h, pol.originProvince, pol.founded).name}（州 #${pol.originProvince}、${fo ? fo.value.toFixed(3) : '?'}）`, { id: `capital:${polity}@${year}/seat`, target: `polity:${polity},province:${secEv.capital},province:${pol.originProvince}`, year: pol.founded }), ...(deps.length ? { deps } : {}) });
  }
  const site: string[] = [];
  if (p.riverMouth) site.push('大河の河口');
  else if (p.coastal) site.push('海に面する');
  if (irrigated) site.push('灌漑できる河川沿いの平野');
  if (p.lakeCells.length) site.push('湖に面する');
  if (p.fortress >= 0.4) site.push(`守りやすい地形（城塞の適性 ${p.fortress.toFixed(2)}）`);
  if (p.sanctuary > 0.5) site.push(`マナの泉の聖地（聖地の度合い ${p.sanctuary.toFixed(2)}）`);
  if (site.length) facts.push(claim('computed', 'earth', `立地: ${site.join('・')}`, ref('features')));
  // 次の作業 8 周目: 首都の適合度（この年の記録から計算し直した値）と、乾燥気候の水源の根拠、遷都の天秤
  const st = staticSuitability(h.world, h.map)[cap];
  const scores = realmSuitability(h.world, h.map, pol.kind, realm, s.population, traffic);
  const score = scores.find((x) => x.province === cap)!;
  const srank = 1 + scores.filter((x) => x.total > score.total).length;
  const snapIdx = h.snapshots.indexOf(s);
  const heldYears = (i: number) => {
    let y0: number | null = null;
    for (let k = snapIdx; k >= 0; k--) { if (h.snapshots[k].owner[i] !== polity) break; y0 = h.snapshots[k].year; }
    return y0 === null ? 0 : s.year - y0;
  };
  const balance = relocationBalance(scores, cap, heldYears, (i) => km(h, cap, i), s.year - since);
  const partsText = topParts(score, 4).map((x) => `${SUIT_PART_NAME[x.part]} ${x.contrib.toFixed(2)}`).join('・');
  facts.push(claim('computed', 'earth', `首都の適合度 ${score.total.toFixed(3)}（国内 ${n} 州のうち ${srank} 位。この年の記録の人口・交易から現行モデルで計算し直した値${era === 'v21' ? '。版 21 以前の歴史の首都の選択には使っていない参考値' : era === 'unknown' ? '。この歴史の首都の選択に使ったかは版が分からないので決めない' : ''}）。寄与の大きい要素: ${partsText || 'なし'}${score.aridFactor < 1 ? `。乾燥気候で水源の根拠がないので合計 × ${ARID_NO_WATER}` : ''}`, ref('suitability')));
  if (st.arid) {
    const ws = [st.water.irrigable ? '灌漑できるセル' : '', st.water.lake ? '湖岸' : '', st.water.mouth ? '大河の河口' : '', st.water.bigRiver ? '大河級の流量' : ''].filter(Boolean);
    const k = h.world.climate.koppen[p.center] === 3 ? '砂漠気候 BW' : 'ステップ気候 BS';
    facts.push(claim('computed', 'earth', `州都は乾燥気候（${k}）。水源の根拠: ${ws.length ? ws.join('・') : `なし（海岸だけは数えない。適合度 × ${ARID_NO_WATER}）`}`, ref('water')));
    // 次の作業 10 周目: 水源の根拠のない乾燥気候の首都は、領内にほかの選択肢（水源の根拠のある州・乾燥・水源なしでない州）があるかを計算値で示す。
    // 据え置きの理由は下の遷都の天秤の行（据え置きの値・候補の値・首都の年数）で辿る
    if (!st.water.any) {
      const stAll = staticSuitability(h.world, h.map);
      const others = scores.filter((x) => x.province !== cap).sort((a, b) => b.total - a.total || a.province - b.province);
      const wet = others.filter((x) => stAll[x.province].water.any);
      const ok = others.filter((x) => !(stAll[x.province].arid && !stAll[x.province].water.any));
      const best = (xs: SuitScore[]) => (xs.length ? `。最も適合度の高い${provinceName(h, xs[0].province, year).name}（州 #${xs[0].province}、${xs[0].total.toFixed(3)}）` : '');
      // 次の作業 11 周目: 水源の根拠のない乾燥気候の州は、水で人口収容力の上限が決まる（ecology.ts）。首都の人口が小さい理由を計算値で示す
      const aw = aridWater(h.world, p);
      if (aw.limited) {
        const man = (v: number) => `${(v / 1e4).toFixed(1)} 万人`;
        const kinds = [aw.cells.wadi ? `ワジ・小河川 ${aw.cells.wadi}` : '', aw.cells.oasis ? `地下水のオアシス ${aw.cells.oasis}` : '', aw.cells.dry ? `水源なし ${aw.cells.dry}` : ''].filter(Boolean).join('・');
        facts.push(claim('computed', 'earth', `水の制約: この州の人口収容力は ${man(aw.capacity)}（乾燥地の水の上限がなければ ${man(aw.uncapped)}）。常時の水源のない乾燥気候のマス（${kinds}）は、水源なしの上限・ワジ・河道から浸み込む地下水（涵養 ${aw.recharge.toFixed(1)} m³/s）の分しか人を養えない（係数は仮置き）。人口は収容力 × 農法の水準に向かうので、首都の人口も水で抑えられる`, ref('waterLimit')));
      }
      facts.push(claim('computed', 'earth', ok.length === 0
        ? `領内 ${n} 州のすべてが乾燥気候で水源の根拠がない州なので、領内のどこに首都を置いても水源の根拠はない（この年の記録の領土）`
        : `領内のほかの州のうち、水源の根拠のある州 ${wet.length} 州${best(wet)}、乾燥気候で水源の根拠がない州でない州 ${ok.length} 州${best(ok)}（この年の記録の領土。首都がここにとどまる理由は遷都の天秤の行と規則の文）`, ref('waterAlt')));
    }
  }
  if (balance?.candidate) {
    const c = balance.candidate;
    const cn = provinceName(h, c.score.province, year).name;
    const noChosen = era === 'v21' || era === 'unknown';
    const verdictText = balance.move
      ? `この年の値では遷都の条件を満たす（判定は 50 年ごとで、判定の時点の値で決まる${noChosen ? '。現行モデルならの値' : ''}）`
      : c.value > balance.stay
        ? `候補の値は据え置きの値を上回るが、今の首都になって ${balance.capitalYears} 年（${STAY_MIN_YEARS} 年未満）なので${noChosen ? '現行モデルなら' : ''}据え置く`
        : `候補の値が据え置きの値以下なので${noChosen ? '現行モデルなら' : ''}据え置く`;
    facts.push(claim('computed', 'earth', `遷都の天秤（この年の記録から現行モデルで計算し直した値${era === 'v21' ? '。版 21 以前の歴史には任意の遷都がないので参考値' : era === 'unknown' ? '。この歴史に任意の遷都があったかは版が分からないので決めない' : ''}）: 据え置きの値 ${balance.stay.toFixed(3)}（適合度 × ${1 + STAY_BONUS}）、最良の候補${cn}の値 ${c.value.toFixed(3)}（適合度 ${c.score.total.toFixed(3)} × 保有 ${c.held} 年の割引 ${c.hold.toFixed(2)} − 遷都の費用 ${c.cost.toFixed(3)}）→ ${verdictText}`, ref('balance')));
  }
  // 実際の首都の選び方（エンジンのモデルの規則）。順位・評価の基準・解釈とは別に示す
  const foundEv = h.events.find((e) => e.year === pol.founded && e.polities[0] === polity && (e.kind === 'found' || e.kind === 'secession'));
  const rule: Claim[] = capitalRule(era, foundEv?.kind === 'secession' ? 'secession' : foundEv?.kind === 'found' ? 'found' : 'split');
  const chain: Claim[] = [];
  const top = (r: number) => r > 0 && r <= Math.max(1, Math.ceil(n / 10));
  if (top(ranks.trade) && (traffic[cap] ?? 0) > 0.05) chain.push(claim('inference', 'earth', '交易路の結節点にあり、通行税と市が都の富を支えたと考えられる（解釈。交易の通行量は首都の適合度の一要素だが、通行税・市の富は計算していない）'));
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
    const where = founding ? (seat !== pol.originProvince ? '成立時の首都' : '建国の地') : '遷都先';
    chain.push(claim('inference', 'earth', era === 'v21'
      ? `首都は評価の基準（人口・交易・位置）のどれも満たさない。版 21 以前の歴史には任意の遷都がなく、首都は奪われない限り動かないので、${where}にとどまっている（評価の基準は首都の選び方とは別の基準: 解釈）`
      : `首都は評価の基準（人口・交易・位置）のどれも満たさない。${where}にとどまっているのは、遷都の天秤（据え置きの上乗せ・保有年数の割引・遷都の費用）で据え置かれた可能性がある（直近の任意遷都の判定で据え置かれたかどうかは記録しておらず、首都になってからの年数が判定の条件に満たない場合もある${era === 'unknown' ? '。この歴史の版が分からず、任意の遷都がない版 21 以前の計算の可能性もある' : ''}。評価の基準と首都の適合度は別の基準: 解釈）`));
  }
  const moveNotes = moves.flatMap((m) => m.reasons.filter((c) => c.nature !== 'model'));
  chain.push(...moveNotes);
  // 同じ州に複数の国の遺跡があるとき（次の作業 8 周目の歴史で現れた）: 滅亡の後に首都になったと確かめられた遺跡を優先し、その中で滅亡の新しい遺跡を出す
  // （以前は一覧の最初の遺跡で、後の首都化を確かめられない古い遺跡が出ることがあった）
  const ruinCands = ruinsAt(h, year).filter((r) => r.province === cap && r.polity !== polity && r.reused.some((u) => u.polity === polity));
  const confirmed = (r: Ruin) => (r.reused.some((u) => u.polity === polity && u.after) ? 1 : 0);
  const ruin = ruinCands.sort((a, b) => confirmed(b) - confirmed(a) || b.fell - a.fell)[0] ?? null;
  if (ruin) {
    // 遺跡の根拠は、滅亡（国・滅亡年）・滅亡前の首都の記録（国と州・観測年）・後の首都の記録・前の根拠・結論を別々に引く（ループ 8 の P1-4）
    const own = (c: Claim) => {
      const id = c.ref?.id ?? '';
      return id === `ruin:${ruin.polity}/fell` || id === `ruin:${ruin.polity}/seen` || id === reuseRefId(ruin.polity, polity) || id.startsWith(`${reuseRefId(ruin.polity, polity)}/`);
    };
    // 「遺跡の州と同じ」は、旧首都の記録（滅亡前に最後に記録された首都）と現在の首都の記録の 2 つに依存する（ループ 9 の P1-4）
    facts.push({ ...claim('computed', 'earth', `首都の州は、${h.polities[ruin.polity].name}の遺跡の州（滅亡前に最後に記録された首都）と同じ州（州単位の一致。根拠は旧首都の記録と現在の首都の記録）`, { id: `capital:${polity}@${year}/ruin`, target: `polity:${polity},polity:${ruin.polity},province:${cap}`, year }), deps: [`ruin:${ruin.polity}/seen`, `capital:${polity}@${year}/site`] });
    facts.push(...ruin.reasons.filter((c) => c.nature === 'computed' && own(c)));
    rule.push(claim('model', 'earth', '州が同じでも、前の都の遺跡の上に建つか・建物を再利用したかは計算していない'));
  }
  return { polity, year, province: cap, name: nm.name, etymology: nm.etymology, since, founding, ranks, verdict, criterion, facts, rule, chain, moves, ruin, suitability: { score, rank: srank, of: n, balance } };
}
