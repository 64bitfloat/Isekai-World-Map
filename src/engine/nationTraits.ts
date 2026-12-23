// 国家の特色の材料（第 3 ラウンド §4）。国ごと・年ごとに、特色を語るための値と分類を計算する。
// 分類はすべて閾値による機械的なもので、判定に使った値と閾値を facts に残す。chain は解釈で、計算以上の因果を断定しない。
import { getGrid } from './sphere';
import { CRYSTAL_DEMAND, KIND_NAME, MIL_BONUS, MIL_DEMAND, RELIGION_KIND, STATE_POP, fact, snapshotAt, tradeAt, type Fact, type History, type PolityKind } from './history';
import { formatValue } from './factFormat';
import { DRINKABLE_WATER_MANA_MAX } from './mana';
import { nationWater, type NationWater } from './water';
import { claim, type Claim, type ClaimNature, type ClaimSubject } from './claims';
import { specialtiesOf, type NationSpecialties } from './specialties';
import { explainWealth } from './wealth';
import { KOPPEN_INFO } from './climate';
import { theocracyWhy } from './faithNotes';
import { TRADE_SHARE, demonOrigin } from './demons';
import { CRYSTAL_TIMING_LABEL, crystalTiming } from './crystalOrigin';
import { URBAN_ASSUMPTIONS, URBAN_CAPITAL_K, URBAN_SHARE_MAX, URBAN_TRADE_K, nationUrbanization, type NationUrban } from './urbanization';

export interface TraitMaterial<K extends string> {
  kind: K;
  /** 表示用の短い名前 */
  label: string;
  facts: Fact[];
  chain: string[];
}

export type IndustryKind = 'magi' | 'trade' | 'mining' | 'farming' | 'herding' | 'fishing';
export type FoodBase = 'farming' | 'herding' | 'fishing';
export type MonsterRelation = 'conflict' | 'wary' | 'coexist' | 'partial' | 'indifferent';
export type MagicUse = 'industry' | 'military' | 'balanced' | 'little' | 'demonic';
export type Outlook = 'innovative' | 'middle' | 'conservative';
export type NeighborTone = 'hostile' | 'tense' | 'friendly' | 'distant';

export interface NeighborRelation {
  id: number;
  tone: NeighborTone;
  wars: number;
  /** 直近の戦争の年（なければ NaN） */
  lastWar: number;
  sameFaith: boolean;
  /** 両国の州を結ぶ交易路の区間数 */
  tradeLinks: number;
  /** 相手の領内に自国の支配民族の州が 2 つ以上ある、またはその逆（領有の名目になる） */
  claim?: boolean;
  /** 国教が違い、どちらかが聖戦を説く */
  holy?: boolean;
}

/** 特色を地理まで遡るための、領内の地理の集計（人口加重） */
export interface NationGeography {
  manaIndex: number;
  ley: number;
  aggression: number;
  npp: number;
  /** 最も人口の多い気候区分 */
  climate: string;
  climateShare: number;
  coastalShare: number;
  riverMouths: number;
  crystalProvinces: number;
  /** 魔石が結晶化した主な場所（湖・内陸の終点・乾燥地の蒸発岩・河口の三角州） */
  crystalCause: string | null;
  /** 飲める水源とマナ水の州の数（水中マナ濃度指数。飲用の上限は仮置きで、歴史の計算には使わない） */
  water: NationWater;
  facts: Fact[];
}

export type { Claim } from './claims';

export type RegimeForm = 'chiefdom' | 'hydraulic' | 'feudal' | 'bureaucratic' | 'petty';
export const REGIME_LABEL: Record<RegimeForm, string> = { chiefdom: '首長国', hydraulic: '灌漑の集権王権', feudal: '封建的な分権', bureaucratic: '官僚による直接統治', petty: '小王国' };
/** 前近代の直接統治の目安の距離（徒歩・騎馬で 2〜3 週間） */
const FAR_KM = 600;
/** 特化係数がこれ以上の部門を主要産業とする */
export const LQ_SPECIAL = 1.5;
const SECTORS = ['magi', 'trade', 'mining', 'farming', 'herding', 'fishing'] as const;
type Sector = (typeof SECTORS)[number];

export interface NationTraits {
  geography: NationGeography;
  /** 地理から特色までを通して語る説明。各文の根拠は各材料の facts と geography.facts */
  story: string[];
  /** 説明文の各文を、主張の種類ごとに分けたもの（story は claims をつないだ文） */
  claims: Claim[][];
  regime: TraitMaterial<RegimeForm>;
  specialties: NationSpecialties;
  /** category: 集計用の安定した分類 ID（特化部門がなければ 'none'）。topLq: 最大の特化係数（表示の文とは別に持つ） */
  industry: TraitMaterial<IndustryKind> & { specialties: string[]; category: IndustryKind | 'none'; topLq: number };
  food: TraitMaterial<FoodBase> & { staple: string };
  monsters: TraitMaterial<MonsterRelation>;
  magic: TraitMaterial<MagicUse> & { scale: number; dependency: number; sacred: boolean };
  outlook: TraitMaterial<Outlook> & { score: number };
  neighbors: TraitMaterial<NeighborTone> & { list: NeighborRelation[] };
  /** 都市化率（推定。次の作業 26 周目）。値は urbanization.ts の nationUrbanization をそのまま持つ（表示専用の別計算はしない） */
  urban: TraitMaterial<'estimate'> & { estimate: NationUrban };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
/** 近隣関係で「最近」とみなす年数 */
const RECENT_YEARS = 300;

export const INDUSTRY_LABEL: Record<IndustryKind, string> = {
  magi: '魔導産業（魔道具の生産）',
  trade: '交易（通行税・関税）',
  mining: '鉱業',
  farming: '農業',
  herding: '牧畜',
  fishing: '漁業',
};
export const FOOD_LABEL: Record<FoodBase, string> = { farming: '農耕', herding: '牧畜', fishing: '漁業' };
export const MONSTER_LABEL: Record<MonsterRelation, string> = { conflict: '対立', wary: '警戒', coexist: '共存', partial: '一部で共存', indifferent: '無関心' };
/** 魔物の脅威（人口加重）がこれ以上なら「対立」、MONSTER_THREAT_LOW 未満なら魔族の割合で分ける（仮置き） */
export const MONSTER_THREAT_HIGH = 0.3;
export const MONSTER_THREAT_LOW = 0.1;
/** 脅威が低い国で、住民のうち魔族の割合がこれ以上なら「共存」（仮置き。言語接触の「交易で会う」の下限と同じ値） */
export const DEMON_COEXIST_MIN = TRADE_SHARE;
/** 脅威が低い国で、魔族の割合がこれ以上なら「一部で共存」、未満だけを「無関心」にする（仮置き） */
export const DEMON_PRESENT_MIN = 0.01;
/**
 * 魔物・魔族との関係の分類（次の作業 32 周目）。魔物の脅威と、住民のうち魔族の割合の 2 つで決める。
 *  - 魔物の脅威から生まれた辺境伯領、または脅威 ≥ 0.3 → 対立
 *  - 脅威 0.1〜0.3 → マナを崇める・研究する国なら共存、そうでなければ警戒
 *  - 脅威 < 0.1 → 魔族の割合 ≥ 5% なら共存、1〜5% なら一部で共存、1% 未満なら無関心
 * 以前は脅威 < 0.1 をすべて無関心にしていたので、魔族が何百万人も住む国が「ほとんど関わらない」になっていた
 */
export function monsterRelationOf(x: { threat: number; marchMonsters: boolean; spiritual: boolean; demonShare: number }): MonsterRelation {
  if (x.marchMonsters || x.threat >= MONSTER_THREAT_HIGH) return 'conflict';
  if (x.threat >= MONSTER_THREAT_LOW) return x.spiritual ? 'coexist' : 'wary';
  return x.demonShare >= DEMON_COEXIST_MIN ? 'coexist' : x.demonShare >= DEMON_PRESENT_MIN ? 'partial' : 'indifferent';
}
/** 魔法の使われ方: 実際に測った量（魔石の充足率）に合わせた名前 */
/** 魔石の実際の充足率の差がこれ以内なら「ほぼ同じ」。差の向きと分類の不等号が必ず一致する */
export const MAGIC_MARGIN = 0.1;
export const MAGIC_LABEL: Record<MagicUse, string> = {
  industry: '魔石の充足は 産業 > 軍事', military: '魔石の充足は 軍事 > 産業', balanced: '魔石の充足は 軍事と産業がほぼ同じ（差 10 ポイント以内）',
  little: '魔法をほとんど使わない（人は魔石をほとんど使わず、魔族の魔法も少ない）',
  demonic: '魔族の魔法が中心（体内のマナで使い、魔石によらない）',
};
/** 住民 1 人あたりの魔族の魔法がこれ以上なら、魔族の魔法を数える（魔石の充足率の 5% と同じ尺度。仮置き） */
export const DEMON_MAGIC_MIN = 0.05;
/**
 * 魔法の使われ方の分類（二系統）: 人の側は魔石の充足率（産業・軍事）、魔族の側は住民 1 人あたりの魔族の魔法。
 * 魔族の魔法が DEMON_MAGIC_MIN 以上で、人の側（人の割合 × 魔石の充足率の大きい方）以上なら「魔族の魔法が中心」。
 * そうでなければ魔石の充足率で分け、どちらも 5% 未満（魔族の魔法も基準未満）なら「ほとんど使わない」
 */
export function magicKindOf(crystalUse: number, crystalMilUse: number, demonShare: number, demonMagic: number): MagicUse {
  const human = (1 - demonShare) * Math.max(crystalUse, crystalMilUse);
  if (demonMagic >= DEMON_MAGIC_MIN && demonMagic >= human) return 'demonic';
  const d = crystalMilUse - crystalUse;
  return crystalUse < 0.05 && crystalMilUse < 0.05 ? 'little' : d > MAGIC_MARGIN ? 'military' : d < -MAGIC_MARGIN ? 'industry' : 'balanced';
}
export const OUTLOOK_LABEL: Record<Outlook, string> = { innovative: '革新的', middle: '中間', conservative: '保守的' };
export const TONE_LABEL: Record<NeighborTone, string> = { hostile: '敵対', tense: '緊張', friendly: '友好', distant: '疎遠' };

/**
 * 魔導国なのに今は魔法をほとんど使わない国の説明（次の作業 5 周目、監査 C01/C26）。政体名は成立の年の起源の州が満たした根拠
 * （人の魔導国 = 魔導適性と近くの魔石の産地、魔族の魔導国 = 起源の州の魔族の魔法）で付き、成立後に政体は変えない（モデルの規則）。
 * 魔法の分類は今の国全体（人の魔石の配分の充足率・住民 1 人あたりの魔族の魔法）で決まるので、両者がずれる理由を
 * 起源の州が今も領内にあるか・起源の州の今の魔族の魔法と国全体の平均の差から書く。魔導国でないか、分類が「ほとんど使わない」でなければ null
 */
export function arcaneFoundingNote(h: History, id: number, year: number, nationDemonMagic: number): Claim[] | null {
  const pol = h.polities[id];
  if (!pol || pol.kind !== 'arcane') return null;
  const s = snapshotAt(h, year);
  const o = pol.originProvince;
  const basis = pol.basis ?? [];
  const why = basis.length ? basis.map((b) => (b === 'arcane' ? '魔導適性と近くの魔石の産地' : b === 'demonMagic' ? '魔族の魔法' : b)).join('・') : '魔術';
  const ref = { id: `nation:${id}@${year}/arcaneFounding`, target: `polity:${id},province:${o}`, year };
  const out: Claim[] = [
    claim('computed', 'fictional', `→ 魔導国の名は、${pol.founded} 年の成立時に起源の州（州 #${o}）が満たした根拠（${why}）による`, ref),
    claim('model', 'fictional', '→ モデルの規則: 政体は成立の時に決め、後の領土・魔石・魔族の変化では変えない。魔法の分類は今の国全体で決める'),
  ];
  if (o < 0 || s.owner[o] !== id) {
    out.push(claim('computed', 'fictional', `→ 起源の州は ${year} 年の記録で領内にない（${o >= 0 && s.owner[o] >= 0 ? `${h.polities[s.owner[o]].name}の領土` : '無主か不明'}）。成立時の根拠の土地を失っている`, ref));
  } else {
    const om = demonOrigin(h.world, h.map.provinces, o).magic;
    out.push(claim('computed', 'fictional', `→ 起源の州は領内にあり、その州の魔族の魔法は ${om.toFixed(2)}（国全体の住民 1 人あたりは ${nationDemonMagic.toFixed(2)}${om >= DEMON_MAGIC_MIN && nationDemonMagic < DEMON_MAGIC_MIN ? '。現在の国全体の平均は起源の州より低く、分類の基準に届かない' : ''}）`, ref));
  }
  // 次の作業 25 周目: 配分が 5% 未満の形（成立のターン・鉱床を得たターン・鉱床を失い備蓄も空・成立以来鉱床なし）を記録から決められたときは書き分ける。
  // 決められないときは従来どおり区別しない文にする（推測で形を断定しない）
  if (basis.includes('arcane')) {
    const t = crystalTiming(h, id, year);
    if (t && t.confirmed && t.kind !== 'reserveOnly') {
      const tRef = { id: `nation:${id}@${year}/crystalTiming`, target: `polity:${id}`, year };
      out.push(claim('computed', 'fictional', `→ 人の魔導の根拠だった魔石は、${year} 年には産業・軍事とも需要の 5% 未満しか配分されていない。記録の形は「${CRYSTAL_TIMING_LABEL[t.kind]}」`, tRef));
      out.push(claim('model', 'fictional', `→ ${t.text}`, tRef));
    } else if (o >= 0 && s.owner[o] === id) {
      out.push(claim('computed', 'fictional', `→ 人の魔導の根拠だった魔石は、${year} 年には産業・軍事とも需要の 5% 未満しか配分されていない（産地の枯渇・喪失か、配分の不足。どちらかは計算から区別していない）`, ref));
    }
  }
  return out;
}

/** 商業共和国の成立理由の表示名（政体の成立理由 basis） */
const MERCHANT_BASIS_TEXT: Record<string, string> = { riverMouth: '大河の河口の港', port: '交易量の多い港', inlandHub: '内陸の水運の結節点' };
/** 州の移転を記録する出来事の種類の表示名（商業共和国の起源の州の行方の説明に使う） */
const MOVE_EVENT_KIND: Partial<Record<History['events'][number]['kind'], string>> = {
  war: '戦争', annex: '併合・服属', secession: '独立', civilwar: '内戦', collapse: '中央崩壊', fall: '滅亡', relocate: '遷都',
};
/**
 * 州が水辺・灌漑の州か（海に面する・河口・湖に面する・灌漑できるセルのいずれか）。
 * 監査 C08（商業共和国なのに沿岸・河口・湖・灌漑可能セルの州が領内にない）と同じ条件
 */
export function merchantWaterProvince(h: History, i: number): boolean {
  const p = h.map.provinces[i];
  return p.coastal || p.riverMouth || p.lakeCells.length > 0 || p.cells.some((c) => h.world.ecology.irrigable[c] === 1);
}

/**
 * 商業共和国なのに、領内に水辺・灌漑の州（海に面する・河口・湖・灌漑できるセル）が 1 つもない国の説明（次の作業 9 周目、監査 C08）。
 * 形は arcaneFoundingNote に倣う: (a) 成立時の根拠（政体の成立理由・起源の州・成立年）、(b) 表示年の現状（水辺・灌漑の州 0）、
 * (c) 起源の州が自国の領土でなくなった経緯（出来事の州の移転の記録 moves で起源の州が自国から出た最後の記録。辿れなければ「辿れない」と書き、
 * 戦争で失った等の因果を断定しない）、(d) 政体は成立時に決め後の領土の変化で変えないモデルの規則。
 * 表示層だけ（歴史の計算・政体判定は変えない）。商業共和国でないか、領内に水辺・灌漑の州があるか、その年に国がなければ null
 */
export function merchantFoundingNote(h: History, id: number, year: number): Claim[] | null {
  const pol = h.polities[id];
  if (!pol || pol.kind !== 'merchant') return null;
  const s = snapshotAt(h, year);
  if (!(id < s.capital.length && s.capital[id] >= 0)) return null;
  const mine: number[] = [];
  for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) mine.push(i);
  if (!mine.length || mine.some((i) => merchantWaterProvince(h, i))) return null;
  const P = h.map.provinces;
  const o = pol.originProvince;
  const basis = pol.basis ?? [];
  const why = basis.length ? basis.map((b) => MERCHANT_BASIS_TEXT[b] ?? b).join('・') : '港・水運の結節点（成立理由の記録なし）';
  const ref = { id: `nation:${id}@${year}/merchantFounding`, target: `polity:${id},province:${o}`, year };
  const nowRef = { id: `nation:${id}@${year}/merchantNow`, target: `polity:${id}`, year };
  const pname = (x: number) => (x >= 0 && h.polities[x] ? h.polities[x].name : '無主');
  const out: Claim[] = [];
  // (a) 成立時の根拠（政体の成立理由と、起源の州の水辺・灌漑の性質。どちらも記録・地図の値）
  if (o >= 0 && o < P.length) {
    const p = P[o];
    const traits = [p.coastal ? '海に面する' : '', p.riverMouth ? '大河の河口' : '', p.lakeCells.length ? '湖に面する' : '', p.cells.some((c) => h.world.ecology.irrigable[c] === 1) ? '灌漑できるセル（大河の流れる平野）' : ''].filter(Boolean);
    out.push(claim('computed', 'earth', `→ 成立時の根拠: 商業共和国の名は、${pol.founded} 年の成立時に起源の州（州 #${o}）が満たした成立理由（${why}）による。起源の州の水辺・灌漑の性質: ${traits.length ? traits.join('・') : 'なし'}`, ref));
  } else {
    out.push(claim('computed', 'earth', `→ 成立時の根拠: 商業共和国の名は、${pol.founded} 年の成立時の成立理由（${why}）による（起源の州の記録はない）`, ref));
  }
  // (d) モデルの規則（arcaneFoundingNote と同じ形）
  out.push(claim('model', 'earth', '→ モデルの規則: 政体は成立の時に決め、後の領土の変化では変えない。商業共和国の交易の上乗せは、今の領内の港・河口の州（内陸の水運で成立した国は大河・湖の州も）にだけ掛かる'));
  // (b) 現状（表示年の記録）
  out.push(claim('computed', 'earth', `→ 現状: ${s.year} 年の記録で、領内の ${mine.length} 州は${mine.length > 1 ? 'どれも' : ''}海・河口・湖に面さず、灌漑できるセルもない（水辺・灌漑の州 0。交易の上乗せの掛かる州もない）`, nowRef));
  // (c) 起源の州の行方
  if (o < 0 || o >= P.length) {
    out.push(claim('computed', 'earth', '→ 起源の州の記録がないので、成立時の根拠の土地を失った経緯は記録から辿れない', ref));
  } else if (s.owner[o] === id) {
    out.push(claim('computed', 'earth', `→ 起源の州（州 #${o}）は ${s.year} 年の記録でも領内にあるが、水辺・灌漑の条件（海・河口・湖・灌漑できるセル）を満たさない`, ref));
  } else {
    // 起源の州が関わる移転の記録（出来事の moves。年・順番の順）。自国が関わる最後の移転が「自国から出た」なら、それを失った記録とする
    const rows: { e: History['events'][number]; k: number; from: number; to: number; seq: number }[] = [];
    h.events.forEach((e, k) => {
      if (e.year > s.year) return;
      for (const m of e.moves ?? []) if (m.p === o && (m.from === id || m.to === id)) rows.push({ e, k, from: m.from, to: m.to, seq: m.seq });
    });
    rows.sort((a, b) => a.e.year - b.e.year || a.seq - b.seq);
    const last = rows[rows.length - 1];
    const losses = rows.filter((r) => r.from === id);
    const cur = s.owner[o];
    if (last && last.from === id) {
      const kindName = MOVE_EVENT_KIND[last.e.kind] ?? last.e.kind;
      const lossRef = { id: `nation:${id}@${year}/merchantOriginLost`, target: `polity:${id},polity:${last.to},province:${o}`, year: last.e.year };
      out.push(claim('computed', 'earth', `→ 起源の州の行方: ${last.e.year} 年の出来事「${last.e.title}」（${kindName}・年代記 #${last.k}）の州の移転の記録で、起源の州（州 #${o}）は自国から${pname(last.to)}へ移った${losses.length > 1 ? `（成立後に起源の州が自国から出た移転の記録は ${losses.length} 件。これが最後）` : ''}`, lossRef));
      out.push(claim('computed', 'earth', `→ ${s.year} 年の記録で、起源の州は${cur === last.to ? `${pname(cur)}の領土のまま` : `${pname(cur)}${cur >= 0 ? 'の領土' : '（どの国の領土でもない）'}（${pname(last.to)}へ移った後の持ち主の変化は自国の移転の記録の外）`}`, ref));
    } else {
      // 移転の記録から辿れない: 記録（10 年ごと）の所有の変化だけを示し、失った因果は断定しない
      let inY: number | null = null, outY: number | null = null;
      for (const sn of h.snapshots) {
        if (sn.year < pol.founded || sn.year > s.year) continue;
        if (sn.owner[o] === id) { inY = sn.year; outY = null; } else if (inY !== null && outY === null) outY = sn.year;
      }
      out.push(claim('computed', 'earth', `→ 起源の州の行方: 起源の州（州 #${o}）が自国の領土でなくなった経緯は、出来事の州の移転の記録から辿れない${inY !== null && outY !== null ? `（記録では ${inY} 年に領内、${outY} 年に${pname(sn(h, outY).owner[o])}${sn(h, outY).owner[o] >= 0 ? 'の領土' : '（無主）'}。その間の経過は記録していない）` : ''}。${s.year} 年の記録の持ち主は${pname(cur)}`, ref));
      out.push(claim('model', 'earth', '→ 戦争・独立・分立のどれで失ったかは記録から決められないので、断定しない'));
    }
  }
  out.push(claim('inference', 'earth', '→ 港・水運の拠点を失って内陸の州だけが残っても、成立時の制度の名が残っている（商人の自治・交易の制度が今どう続いているかは計算していない: 解釈）'));
  return out;
}
const sn = (h: History, y: number) => snapshotAt(h, y);

export function nationTraits(h: History, id: number, year: number): NationTraits | null {
  const s = snapshotAt(h, year);
  if (s.capital[id] === undefined || s.capital[id] < 0) return null;
  const w = explainWealth(h, id, year);
  if (!w) return null;
  const g = getGrid();
  const world = h.world;
  const eco = world.ecology;
  const P = h.map.provinces;
  const tr = tradeAt(h, year);
  const kind: PolityKind = h.polities[id].kind;
  // 成立理由: 魔物の脅威から生まれた辺境伯領だけを「魔物と戦う辺境伯領」とする（遊牧民との境から生まれたものは別）
  const basis = h.polities[id].basis ?? [];
  const marchMonsters = kind === 'march' && (basis.includes('monsters') || !basis.length);
  const marchNomads = kind === 'march' && basis.includes('nomadFrontier');
  const capRel = s.religion[s.capital[id]];
  const relKind = capRel >= 0 ? h.religions[capRel].kind : null;

  // ---- 領内の集計（人口加重）
  const mine: number[] = [];
  let pop = 0, threat = 0, martial = 0, arcane = 0, traffic = 0, temp = 0, precip = 0;
  let agri = 0, herd = 0, fish = 0;
  let demons = 0, demonContactPop = 0;
  let manaIdx = 0, ley = 0, agg = 0, npp = 0, coastalPop = 0, riverMouths = 0, crystalProvinces = 0;
  const climPop = new Map<number, number>();
  const by = world.mana.crystalBy;
  const cause = { lake: 0, terminal: 0, evaporite: 0, delta: 0 };
  const resCount = new Map<string, number>();
  for (let i = 0; i < s.owner.length; i++) {
    if (s.owner[i] !== id) continue;
    mine.push(i);
    const p = s.population[i];
    const pr = P[i];
    pop += p;
    threat += p * pr.threat;
    const od = demonOrigin(world, P, i);
    demons += p * od.perHuman;
    if (od.share >= DEMON_COEXIST_MIN) demonContactPop += p;
    martial += p * pr.martial;
    arcane += p * pr.arcane;
    traffic += p * (tr.traffic[i] ?? 0);
    temp += p * world.climate.temperature[pr.center];
    precip += p * world.climate.precipitation[pr.center];
    for (const c of pr.cells) {
      agri += eco.agriculture[c] * g.area[c];
      herd += eco.pastoral[c] * g.area[c];
      fish += eco.fishing[c] * g.area[c];
    }
    for (const r of pr.resources) resCount.set(r, (resCount.get(r) ?? 0) + 1);
    const c0 = pr.center;
    manaIdx += p * world.mana.index[c0];
    ley += p * world.mana.ley[c0];
    agg += p * world.monsters.aggression[c0];
    npp += p * eco.npp[c0];
    if (pr.coastal) coastalPop += p;
    if (pr.riverMouth) riverMouths++;
    climPop.set(world.climate.koppen[c0], (climPop.get(world.climate.koppen[c0]) ?? 0) + p);
    if (pr.resources.includes('manaCrystal')) {
      crystalProvinces++;
      for (const c of pr.cells) {
        cause.lake += by.lake[c] * g.area[c];
        cause.terminal += by.terminal[c] * g.area[c];
        cause.evaporite += by.evaporite[c] * g.area[c];
        cause.delta += by.delta[c] * g.area[c];
      }
    }
  }
  const pw = (v: number) => (pop > 0 ? v / pop : 0);
  const T = pw(threat), M = pw(martial), A = pw(arcane), tMean = pw(temp), pMean = pw(precip);
  const [climK, climP] = [...climPop.entries()].reduce((a, b) => (b[1] > a[1] ? b : a), [-1, 0]);
  const causeName: Record<keyof typeof cause, string> = { lake: '湖', terminal: '内陸の終点（塩原・内陸湖）', evaporite: '乾燥地の蒸発岩', delta: '河口の三角州' };
  const topCause = (Object.keys(cause) as (keyof typeof cause)[]).reduce((a, b) => (cause[b] > cause[a] ? b : a), 'lake');
  const geo: NationGeography = {
    manaIndex: pw(manaIdx), ley: pw(ley), aggression: pw(agg), npp: pw(npp),
    climate: climK >= 0 ? KOPPEN_INFO[climK].name : '不明', climateShare: pw(climP),
    coastalShare: pw(coastalPop), riverMouths, crystalProvinces,
    crystalCause: crystalProvinces > 0 && cause[topCause] > 0 ? causeName[topCause] : null,
    water: nationWater(world, mine.map((i) => P[i])),
    facts: [],
  };
  geo.facts = [
    fact('マナ指数（人口加重、陸の中央値 = 1）', geo.manaIndex),
    fact('地脈の強さ（人口加重）', geo.ley),
    fact('魔物の攻撃性（人口加重）', geo.aggression),
    fact('一次生産（人口加重）', geo.npp, undefined, undefined, ' g/m²/年'),
    fact(`最も人口の多い気候区分: ${geo.climate}（人口の割合）`, geo.climateShare),
    fact('沿岸の州に住む人口の割合', geo.coastalShare),
    fact('海に注ぐ大河の河口がある州', riverMouths, undefined, undefined, '州'),
    fact(`魔石の鉱床がある州${geo.crystalCause ? `（主な結晶化の場所: ${geo.crystalCause}）` : ''}`, crystalProvinces, undefined, undefined, '州'),
    // 水中マナ濃度指数（陸の中央値 = 1）が上限以下を飲める水とする。上限は仮置き（表示だけで、歴史の計算には使わない）
    fact(`飲める水源（川・湖・雨水の小川や湧き水）を持つ州の割合（水中マナ濃度指数 ${DRINKABLE_WATER_MANA_MAX} 以下、上限は仮置き）`, geo.water.provinces ? geo.water.drinkable / geo.water.provinces : 0),
    fact('マナ水（飲めない）の湖がある州', geo.water.manaLake, undefined, undefined, '州'),
    fact('マナ水（飲めない）の川がある州', geo.water.manaRiver, undefined, undefined, '州'),
  ];

  // ---- 食文化の基盤: 領内の人口収容力の内訳（農耕・牧畜・漁労）
  const foodTotal = agri + herd + fish;
  const shares = { farming: agri / Math.max(1e-9, foodTotal), herding: herd / Math.max(1e-9, foodTotal), fishing: fish / Math.max(1e-9, foodTotal) };
  const foodKind = (Object.keys(shares) as FoodBase[]).reduce((a, b) => (shares[b] > shares[a] ? b : a), 'farming');
  const staple =
    foodKind === 'herding' ? '家畜の乳と肉' : foodKind === 'fishing' ? '魚介'
    : tMean < 8 ? '大麦・ライ麦などの冷涼地の穀物' : pMean < 500 ? '雑穀（乾燥に強い穀物）' : tMean > 20 && pMean > 1500 ? '稲などの湿潤・高温地の穀物' : '小麦などの温帯の穀物';
  const food: NationTraits['food'] = {
    kind: foodKind,
    label: `${FOOD_LABEL[foodKind]}（主食: ${staple}）`,
    staple,
    facts: [
      fact('人口収容力のうち農耕の割合', shares.farming),
      fact('人口収容力のうち牧畜の割合', shares.herding),
      fact('人口収容力のうち漁労の割合', shares.fishing),
      fact('年平均気温（人口加重）', tMean, '< 8 冷涼 / > 20 高温', undefined, '°C'),
      fact('年降水量（人口加重）', pMean, '< 500 乾燥 / > 1500 湿潤', undefined, 'mm'),
    ],
    chain: [
      `領内の人口収容力は 農耕 ${pct(shares.farming)}・牧畜 ${pct(shares.herding)}・漁労 ${pct(shares.fishing)}`,
      `→ 食の基盤は${FOOD_LABEL[foodKind]}`,
      ...(foodKind === 'farming' ? [`→ 気温 ${tMean.toFixed(0)}°C・降水量 ${Math.round(pMean)} mm の閾値による分類で、主食は${staple}（作物の種類は計算していない）`] : []),
    ],
  };

  // ---- 特化部門（以前の「主要産業」）: 世界平均と比べて最も偏った部門。部門ごとの単位が違うので、国内で最大の部門は計算できない。
  // 部門ごとの生産を同じ尺度（特化係数 = 国の部門シェア / 国の人口シェア）で比べる。
  // 鉱床の州数ではなく、採掘量（豊度 × 面積 × 働き手）で測る。単位は部門ごとに違っても、特化係数では打ち消し合う
  const ws = worldSectors(h, year);
  const me = ws.byPolity.get(id)!;
  const popShare = me.pop / Math.max(1, ws.total.pop);
  const lq = (k: Sector) => (ws.total[k] > 0 ? me[k] / ws.total[k] / Math.max(1e-12, popShare) : 0);
  const lqs = (SECTORS as readonly Sector[]).map((k) => ({ k, v: lq(k) }));
  const topLq = lqs.reduce((m, x) => (x.v > m.v ? x : m), lqs[0]);
  const industryKind: IndustryKind = topLq.v >= LQ_SPECIAL ? topLq.k : foodKind;
  const sp = specialtiesOf(h, id, year);
  const specialties = sp.items.slice(0, 3).map((x) => x.name);
  if (w.magiShare >= 0.1) specialties.unshift('魔道具');
  const tradePerCap = pop > 0 ? w.trade / (pop / 1e6) : 0;
  const industry: NationTraits['industry'] = {
    kind: industryKind,
    category: topLq.v >= LQ_SPECIAL ? industryKind : 'none',
    topLq: topLq.v,
    label: industryKind === foodKind && topLq.v < LQ_SPECIAL ? `なし（最大は${INDUSTRY_LABEL[topLq.k].replace(/（.*）/, '')}の特化係数 ${formatValue(topLq.v, [LQ_SPECIAL])}）` : `${INDUSTRY_LABEL[industryKind]}（特化係数 ${formatValue(topLq.v, [LQ_SPECIAL])}）`,
    specialties,
    facts: [
      ...lqs.map((x) => fact(`特化係数: ${INDUSTRY_LABEL[x.k]}`, x.v, `≥ ${LQ_SPECIAL} かつ最大なら特化部門`, x.k === topLq.k && x.v >= LQ_SPECIAL)),
      fact('世界の人口に占める割合', popShare),
      fact('採掘量（金属・塩・石炭の豊度 × 面積 × 働き手）', me.mining, undefined, undefined, ' 相対値'),
      fact('富のうち魔導産業の割合', w.magiShare),
      fact('100 万人あたりの交易の富', tradePerCap),
      fact('州数', mine.length),
    ],
    chain: [
      `部門ごとの生産を世界全体と比べた特化係数（1 = 世界平均）: ${lqs.filter((x) => x.v > 0).sort((x, y) => y.v - x.v).map((x) => `${INDUSTRY_LABEL[x.k].replace(/（.*）/, '')} ${formatValue(x.v, [LQ_SPECIAL])}`).join('・')}`,
      industryKind === foodKind && topLq.v < LQ_SPECIAL
        ? `→ どの部門も ${LQ_SPECIAL} 未満なので、分類の規則で「特に偏った産業はない」とし、主要産業は計算済みの食の基盤（${FOOD_LABEL[foodKind]}）で示す。働き手の就業割合は計算していない（前近代の社会では人口の 7〜9 割が食料生産という地球の経済史の一般的な知見はあるが、この国について計算した値ではない）`
        : `→ ${INDUSTRY_LABEL[industryKind]}の特化係数が最大で ${LQ_SPECIAL} 以上。世界の平均より、この部門に偏っている`,
      specialties.length ? `特産品（特産タブで理由を示す）: ${specialties.join('、')}` : '目立った特産品はない',
    ],
  };

  // ---- 魔物との関係
  const spiritual = relKind === 'spring' || relKind === 'arcane' || kind === 'arcane' || kind === 'theocracy';
  const spiritualWhy = relKind === 'spring' || relKind === 'arcane' ? `国教が${RELIGION_KIND[relKind]}` : kind === 'arcane' ? '魔導国（マナを研究する国）' : kind === 'theocracy' ? theocracyWhy(basis) : '';
  const monsterKind = monsterRelationOf({ threat: T, marchMonsters, spiritual, demonShare: w.demonShare });
  const demonPct = sharePct(w.demonShare, [DEMON_PRESENT_MIN, DEMON_COEXIST_MIN]);
  const demonLine = demons >= 1 ? `魔族は住民の ${demonPct}（${popText(demons)}、概算）` : '領内に魔族はいない（概算で 1 人未満）';
  const demonContactShare = pw(demonContactPop);
  const lowThreat = T < MONSTER_THREAT_LOW;
  const monsters: NationTraits['monsters'] = {
    kind: monsterKind,
    label: MONSTER_LABEL[monsterKind],
    facts: [
      fact('魔物の脅威（人口加重）', T, `≥ ${MONSTER_THREAT_HIGH} 対立 / < ${MONSTER_THREAT_LOW} は魔族の割合で分ける`, T >= MONSTER_THREAT_HIGH || lowThreat),
      fact('住民のうち魔族の割合', w.demonShare, `脅威 < ${MONSTER_THREAT_LOW} のとき ≥ ${DEMON_COEXIST_MIN} 共存 / ≥ ${DEMON_PRESENT_MIN} 一部で共存 / 未満 無関心（仮置き）`, lowThreat ? w.demonShare >= DEMON_PRESENT_MIN : undefined),
      fact('領内の魔族の人口（概算）', demons, undefined, undefined, '人'),
      fact(`魔族が住民の ${DEMON_COEXIST_MIN * 100}% 以上の州に住む人の割合（分類には使わない）`, demonContactShare),
      fact('政体が魔物の脅威から生まれた辺境伯領（成立理由に「魔物の脅威」）', marchMonsters ? 1 : 0, '= 1 なら対立'),
      fact('政体が遊牧民との境から生まれた辺境伯領（魔物との関係の分類には使わない）', marchNomads ? 1 : 0),
      fact('マナを崇める・研究する国（泉の信仰・魔導の学派・魔導国・教国）', spiritual ? 1 : 0, '脅威が中程度のとき = 1 なら共存、0 なら警戒'),
      fact('尚武（人口加重）', M),
    ],
    chain: [
      `領内の魔物の脅威は ${pct(T)}${marchMonsters ? '。国は魔物と戦う辺境伯領として生まれた' : marchNomads ? '。国は遊牧民との境を守る辺境伯領として生まれた（魔物とは関係しない）' : ''}`,
      `${demonLine}${demonContactShare >= 0.005 ? `。人の ${pct(demonContactShare)} は、魔族が住民の ${DEMON_COEXIST_MIN * 100}% 以上の州に住む` : ''}`,
      monsterKind === 'conflict' ? '→ 分類は「対立」: 魔物は日常の脅威で、戦う相手とみなされやすい（解釈）。これは魔物の脅威による分類で、領内の魔族との仲は計算していない'
      : monsterKind === 'indifferent' ? `→ 分類は「無関心」: 脅威が低く、魔族も住民の ${DEMON_PRESENT_MIN * 100}% 未満なので、国全体の暮らしにはほとんど関わらない（解釈）`
      : monsterKind === 'partial' ? `→ 分類は「一部で共存」: 脅威が低く、魔族は住民の ${DEMON_PRESENT_MIN * 100}% 以上 ${DEMON_COEXIST_MIN * 100}% 未満。国全体では少ないが、同じ国の住民として暮らす（解釈）`
      : monsterKind === 'coexist' && lowThreat ? `→ 分類は「共存」: 脅威が低く、魔族が住民の ${DEMON_COEXIST_MIN * 100}% 以上。関わらないのではなく、同じ国の住民として日常に関わる（解釈）`
      : monsterKind === 'coexist' ? `→ 分類は「共存」: 脅威は中程度で、${spiritualWhy}。魔物を排除せずに折り合う余地がある（解釈）`
      : '→ 分類は「警戒」: 脅威は中程度で、国教・政体ともマナを崇める・研究するものではない（解釈）',
      `→ 境目（脅威 ${MONSTER_THREAT_HIGH}・${MONSTER_THREAT_LOW}、魔族の割合 ${DEMON_COEXIST_MIN * 100}%・${DEMON_PRESENT_MIN * 100}%）は仮置き。関係が歴史の中でどう変わったかは計算していない`,
    ],
  };

  // ---- 魔法の使われ方: 実際に消費した魔石の量で判定する（不足時の配分方針ではない）
  const indUsed = w.crystalUse * CRYSTAL_DEMAND * pop;
  const milUsed = w.crystalMilUse * MIL_DEMAND * pop;
  const milFrac = indUsed + milUsed > 0 ? milUsed / (indUsed + milUsed) : 0;
  const magicDiff = w.crystalMilUse - w.crystalUse;
  const magicKind: MagicUse = magicKindOf(w.crystalUse, w.crystalMilUse, w.demonShare, w.demonMagic);
  const humanMagic = (1 - w.demonShare) * Math.max(w.crystalUse, w.crystalMilUse);
  const demonAlso = magicKind !== 'demonic' && w.demonMagic >= DEMON_MAGIC_MIN;
  const sacred = relKind === 'spring' || relKind === 'arcane';
  const magic: NationTraits['magic'] = {
    kind: magicKind,
    label: `${MAGIC_LABEL[magicKind]}${demonAlso ? '・魔族の魔法も使う' : ''}${sacred ? '・信仰と結びつく' : ''}`,
    scale: w.magi,
    dependency: w.magiShare,
    sacred,
    facts: [
      fact('住民 1 人あたりの魔族の魔法（体内のマナ。魔石によらない）', w.demonMagic, `≥ ${DEMON_MAGIC_MIN} かつ人の側以上なら「魔族の魔法が中心」`, w.demonMagic >= DEMON_MAGIC_MIN && w.demonMagic >= humanMagic),
      fact('人の側の魔法（人の割合 × 魔石の充足率の大きい方）', humanMagic),
      fact('住民のうち魔族の割合', w.demonShare),
      fact('産業への魔石の配分の充足率', w.crystalUse, '< 0.05（軍事も）で魔族の魔法も基準未満ならほとんど使わない', w.crystalUse < 0.05 && w.crystalMilUse < 0.05),
      fact('軍事への魔石の配分の充足率', w.crystalMilUse, '< 0.05'),
      fact('実際の充足率の差（軍事 − 産業）', magicDiff, `> ${MAGIC_MARGIN} なら「軍事 > 産業」、< −${MAGIC_MARGIN} なら「産業 > 軍事」、その間は「ほぼ同じ」`, magicKind === 'little' || magicKind === 'demonic' ? undefined : magicKind !== 'balanced'),
      fact('実際に消費した魔石のうち軍事の割合', milFrac),
      fact('魔石が足りないときに軍事へ回す割合（配分の方針。分類には使わない）', w.crystalMilShare),
      fact('魔導産業の規模（魔導産業の富）', w.magi),
      fact('依存度（富のうち魔導産業の割合）', w.magiShare),
      fact('魔石による戦力の上乗せ率（魔石なしの基礎戦力に対する増加率）', MIL_BONUS * w.crystalMilUse),
      fact('国教がマナを崇める・研究する（泉の信仰・魔導の学派）', sacred ? 1 : 0),
    ],
    chain: [
      ...w.chain.slice(1, 3),
      ...(w.demonMagic > 0 ? [`魔族（住民の ${pct(w.demonShare)}）は体内のマナで魔法を使う（住民 1 人あたり ${w.demonMagic.toFixed(2)}。人の側は ${humanMagic.toFixed(2)}）`] : []),
      magicKind === 'demonic'
        ? `→ 分類は「${MAGIC_LABEL.demonic}」（魔族の魔法が ${DEMON_MAGIC_MIN} 以上で、人の側以上）`
        : magicKind === 'little'
        ? `→ 分類は「ほとんど使わない」（産業・軍事への配分がどちらも需要の 5% 未満で、魔族の魔法も ${DEMON_MAGIC_MIN} 未満）`
        : `→ 実際の充足率は軍事 ${pct(w.crystalMilUse)}・産業 ${pct(w.crystalUse)}（使った魔石の ${pct(milFrac)} が軍事）。分類は「${MAGIC_LABEL[magicKind]}」${sacred ? `。国教は${RELIGION_KIND[relKind!]}` : ''}`,
    ],
  };

  // 次の作業 5 周目（監査 C01/C26）: 魔導国なのに今は魔法をほとんど使わない国は、政体名の根拠（成立の年の起源の州）と現状を分けて書く
  // 次の作業 9 周目（監査 C08）: 水辺・灌漑の州を持たない商業共和国の、成立時の根拠と現状の区別（特化部門の説明に足す。表示だけ）
  const merchantNote = merchantFoundingNote(h, id, year);
  if (merchantNote) industry.chain.push(...merchantNote.map((c) => c.text));
  const arcaneNote = kind === 'arcane' && magicKind === 'little' ? arcaneFoundingNote(h, id, year, w.demonMagic) : null;
  if (arcaneNote) magic.chain.push(...arcaneNote.map((c) => c.text));

  // ---- 保守的か革新的か: 同時代の諸国と比べる（上位 4 分の 1 を革新的、下位 4 分の 1 を保守的）
  const oc = me.outlook;
  const score = oc.total;
  const outlookKind: Outlook = score >= ws.outlookHi ? 'innovative' : score <= ws.outlookLo ? 'conservative' : 'middle';
  const outlook: NationTraits['outlook'] = {
    kind: outlookKind,
    label: OUTLOOK_LABEL[outlookKind],
    score,
    facts: [
      fact('交易の通行量（人口加重、世界最大 = 1）', oc.traffic),
      fact('政体の項（商業共和国・魔導国 +0.3 / 教国 −0.3）', oc.kindTerm),
      fact('宗教の項（魔導の学派 +0.2 / 泉の信仰・武神 −0.1）', oc.relTerm),
      fact('領内の信仰の多様さ × 0.3（1 − 信仰ごとの人口割合の二乗和）', oc.diversity),
      fact('王朝の古さの項（−0.2 × 建国からの年数 / 1000、上限 −0.2）', oc.age),
      fact('同時代の諸国の上位 25% の値', ws.outlookHi),
      fact('同時代の諸国の下位 25% の値', ws.outlookLo),
      fact('合計', score, `≥ ${ws.outlookHi.toFixed(3)} 革新的 / ≤ ${ws.outlookLo.toFixed(3)} 保守的（同時代の諸国の上位・下位 25%）`, outlookKind !== 'middle'),
    ],
    chain: [
      `交易 ${oc.traffic.toFixed(2)}、政体 ${oc.kindTerm >= 0 ? '+' : ''}${oc.kindTerm}、宗教 ${oc.relTerm >= 0 ? '+' : ''}${oc.relTerm}、信仰の多様さ +${oc.diversity.toFixed(2)}、王朝の古さ ${oc.age.toFixed(2)} の合計 ${formatValue(score, [ws.outlookHi, ws.outlookLo])}`,
      `→ 同時代の ${ws.byPolity.size} か国のうち${outlookKind === 'innovative' ? '上位 25%' : outlookKind === 'conservative' ? '下位 25%' : '中ほど'}で、分類は「${OUTLOOK_LABEL[outlookKind]}」。外の人や考えに触れる機会が多く、制度が若いほど新しいものを受け入れやすい、という仮定による（重みは仮置き）`,
    ],
  };

  // ---- 近隣との関係
  const nb = new Set<number>();
  for (const i of mine) for (const l of P[i].links) if (s.owner[l.to] >= 0 && s.owner[l.to] !== id) nb.add(s.owner[l.to]);
  const list: NeighborRelation[] = [...nb].map((o) => {
    const wars = h.events.filter((e) => e.kind === 'war' && e.year <= year && e.polities.slice(0, 2).includes(id) && e.polities.slice(0, 2).includes(o));
    const lastWar = wars.length ? wars[wars.length - 1].year : NaN;
    const oRel = s.capital[o] >= 0 ? s.religion[s.capital[o]] : -1;
    const sameFaith = capRel >= 0 && capRel === oRel;
    const tradeLinks = tr.edges.filter((e) => (s.owner[e.a] === id && s.owner[e.b] === o) || (s.owner[e.a] === o && s.owner[e.b] === id)).length;
    const since = Number.isFinite(lastWar) ? year - lastWar : Infinity;
    const recentWars = wars.filter((e) => year - e.year <= RECENT_YEARS).length;
    // 領有の名目: 相手の領内に自国の支配民族の州がある、またはその逆
    const myCul = s.culture[s.capital[id]], oCul = s.capital[o] >= 0 ? s.culture[s.capital[o]] : -1;
    let claimN = 0;
    for (let i = 0; i < s.owner.length; i++) {
      if (s.owner[i] === o && myCul >= 0 && s.culture[i] === myCul && oCul !== myCul) claimN++;
      if (s.owner[i] === id && oCul >= 0 && s.culture[i] === oCul && oCul !== myCul) claimN++;
    }
    const claim = claimN >= 2;
    const oRelMil = oRel >= 0 && h.religions[oRel].militant != null;
    const myRelMil = capRel >= 0 && h.religions[capRel].militant != null;
    const holy = !sameFaith && (oRelMil || myRelMil);
    const tone: NeighborTone =
      since <= 100 || recentWars >= 2 ? 'hostile'
      : since <= RECENT_YEARS || claim || holy ? 'tense'
      : (sameFaith && tradeLinks >= 1) || tradeLinks >= 2 ? 'friendly'
      : 'distant';
    return { id: o, tone, wars: wars.length, lastWar, sameFaith, tradeLinks, claim, holy };
  });
  const counts: Record<NeighborTone, number> = { hostile: 0, tense: 0, friendly: 0, distant: 0 };
  for (const x of list) counts[x.tone]++;
  const toneKind = (Object.keys(counts) as NeighborTone[]).reduce((a, b) => (counts[b] > counts[a] ? b : a), 'hostile');
  const neighbors: NationTraits['neighbors'] = {
    kind: list.length ? toneKind : 'distant',
    label: list.length ? `${TONE_LABEL[toneKind]}が多い（隣国 ${list.length}）` : '陸と近海で隣り合う国はない',
    list,
    facts: [
      fact('隣国の数', list.length),
      fact('敵対（100 年以内に戦争、または直近 300 年に 2 回以上）', counts.hostile),
      fact('緊張（300 年以内に戦争、民族の領有の名目（相手の支配民族の州 2 つ以上）、または聖戦を説く異教の国）', counts.tense),
      fact('友好（300 年以上戦争がなく、同じ国教で交易路がある、または交易路 2 区間以上）', counts.friendly),
      fact('疎遠（そのどれでもない）', counts.distant),
    ],
    chain: list.length
      ? [`隣国 ${list.length} か国のうち 敵対 ${counts.hostile}・緊張 ${counts.tense}・友好 ${counts.friendly}・疎遠 ${counts.distant}（戦争の履歴・同じ国教・交易路の数による分類）`]
      : ['陸と近海で隣り合う国はない'],
  };

  // ---- 地理まで遡る: 各材料の chain の先頭に、その材料を決めた地理の値を置く（値は geography.facts）
  const f2 = (v: number) => v.toFixed(2);
  const climateLine = `気候は主に${geo.climate}（人口の ${pct(geo.climateShare)}）、気温 ${tMean.toFixed(0)}°C・降水量 ${Math.round(pMean)} mm`;
  const crystalLine = geo.crystalProvinces > 0
    ? `魔石の鉱床 ${geo.crystalProvinces} 州（雨で落ちたマナが川に運ばれ、主に${geo.crystalCause ?? '水辺'}で結晶化）`
    : '領内に魔石の鉱床はない';
  const tradeLine = `沿岸に人口の ${pct(geo.coastalShare)}、海に注ぐ大河の河口 ${geo.riverMouths} 州（交易の通行量は、これと交易路網での位置で決まる）`;
  food.chain.unshift(climateLine);
  const topSp = sp.items.find((x) => x.category === 'mineral');
  const industryRoot =
    industryKind === 'magi' ? `マナ指数 ${f2(geo.manaIndex)}、${crystalLine}、魔導適性 ${f2(A)}（人口加重）`
    : industryKind === 'trade' ? tradeLine
    : industryKind === 'mining' && topSp ? `${topSp.name}: ${topSp.reasons[0]?.text ?? ''}`
    : climateLine;
  industry.chain.unshift(industryRoot);
  monsters.chain.unshift(
    `マナ指数 ${f2(geo.manaIndex)}・一次生産 ${Math.round(geo.npp)} g/m²/年 → 魔物の攻撃性 ${pct(geo.aggression)}（マナが濃いのに餌が乏しいほど狂暴化する、という計算）`,
  );
  magic.chain.unshift(`マナ指数 ${f2(geo.manaIndex)}（地脈 ${pct(geo.ley)}）、${crystalLine}`);
  outlook.chain.unshift(tradeLine);

  // ---- 統治の形: 政体（王国など）の中身を、地球の政治人類学の区分で見る（首長国・灌漑の集権王国・封建王国・官僚王国）
  const capC = P[s.capital[id]].center;
  let irrPop = 0, farPop = 0;
  for (const i of mine) {
    const c = P[i].center;
    if (P[i].cells.some((x) => eco.irrigable[x] === 1)) irrPop += s.population[i];
    const dot = g.vx[c] * g.vx[capC] + g.vy[c] * g.vy[capC] + g.vz[c] * g.vz[capC];
    if (6371 * Math.acos(Math.max(-1, Math.min(1, dot))) > FAR_KM) farPop += s.population[i];
  }
  const irrShare = pw(irrPop), farShare = pw(farPop);
  const form: RegimeForm =
    mine.length <= 2 ? 'chiefdom'
    : irrShare >= 0.4 ? 'hydraulic'
    : mine.length >= 6 && farShare >= 0.3 ? 'feudal'
    : mine.length >= 6 ? 'bureaucratic'
    : 'petty';
  const regime: NationTraits['regime'] = {
    kind: form,
    label: `${REGIME_LABEL[form]}（${KIND_NAME[kind]}）`,
    facts: [
      fact('州数', mine.length, '≤ 2 首長国 / ≥ 6 で封建・官僚の区別'),
      fact('灌漑できる州に住む人口の割合', irrShare, '≥ 0.4 なら灌漑の集権王国', irrShare >= 0.4),
      fact(`首都から ${FAR_KM} km 以上の州に住む人口の割合`, farShare, '≥ 0.3 なら封建王国（地方に統治を委ねる）', mine.length >= 6 ? farShare >= 0.3 : undefined),
    ],
    chain: [
      form === 'chiefdom' ? `州は ${mine.length} つだけ。首長と親族が直接治める規模（首長制: 政治人類学の区分）`
      : form === 'hydraulic' ? `人口の ${pct(irrShare)} が灌漑に頼る。用水の管理を握る王権に力が集まりやすい（ウィットフォーゲルの水力社会論。地球でも議論がある仮説）`
      : form === 'feudal' ? `人口の ${pct(farShare)} が首都から ${FAR_KM} km 以上離れて住む。前近代の交通では、地方の有力者に統治を委ねる形になりやすい（封建制: 解釈）`
      : form === 'bureaucratic' ? `${mine.length} 州の大半が首都から ${FAR_KM} km 以内にある。役人を派遣して直接治めやすい（官僚制: 解釈）`
      : `${mine.length} 州の小さな国。王と貴族の合議で治める規模（解釈）`,
    ],
  };

  // ---- 説明文: 文ごとに、主張の性質（計算値・モデル・解釈・設定）と対象の由来（地球・架空）を分けて持つ。
  // 根拠 ID は `trait:国@年/材料`（材料の facts に判定式と閾値がある）
  const C = (nature: ClaimNature, subject: ClaimSubject, text: string, part?: string, formula?: string): Claim =>
    claim(nature, subject, text, part ? { id: `trait:${id}@${year}/${part}`, target: `polity:${id}`, year, formula } : undefined);
  // 次の作業 25 周目（監査 C03 の形）: 魔導産業に特化しているのに人の魔石の配分が 5% 未満の国は、配分の時期の形を記録から決められたときだけ書き分ける
  const magiTiming = industryKind === 'magi' && w.crystalUse < 0.05 ? crystalTiming(h, id, year) : null;
  const magiTimingClaims: Claim[] = magiTiming && magiTiming.confirmed && magiTiming.kind !== 'reserveOnly'
    ? [C('computed', 'fictional', `。魔石の記録の形は「${CRYSTAL_TIMING_LABEL[magiTiming.kind]}」`), C('model', 'fictional', `（${magiTiming.text}）`)]
    : [];
  const fm = (v: number, th: number[] = []) => formatValue(v, th);
  const claims: Claim[][] = [
    [
      C('computed', 'earth', `${geo.climate}の土地に人口の ${pct(geo.climateShare)} が住む。人口収容力の ${pct(Math.max(shares.farming, shares.herding, shares.fishing))} が${FOOD_LABEL[foodKind]}による`, 'food'),
      C('model', 'earth', `ので、食の基盤は${FOOD_LABEL[foodKind]}${foodKind === 'farming' ? `（気温と降水量の分類では、主食は${staple}）` : ''}`),
    ],
    industryKind === foodKind && topLq.v < LQ_SPECIAL
      ? [C('computed', 'earth', `特化係数はどの部門も ${LQ_SPECIAL} 未満（最大は${INDUSTRY_LABEL[topLq.k].replace(/（.*）/, '')} ${fm(topLq.v, [LQ_SPECIAL])}）`, 'industry', `特化係数 ≥ ${LQ_SPECIAL}`), C('model', 'earth', `。分類の規則で「特に偏った産業はない」国とし、主要産業は食の基盤（${FOOD_LABEL[foodKind]}。上の段の人口収容力の割合による）で示す。働き手の就業割合は計算していない`)]
      : [
          C('computed', 'earth', `${INDUSTRY_LABEL[industryKind]}の特化係数は ${fm(topLq.v, [LQ_SPECIAL])}（${LQ_SPECIAL} 以上で最大の部門を特化部門に分類。世界平均と比べた偏りで、国内で最大の部門という意味ではない）`, 'industry', `特化係数 ≥ ${LQ_SPECIAL} かつ最大`),
          ...(industryKind === 'magi' ? [C('computed', 'fictional', `。富の ${pct(w.magiShare)} を魔導産業が生み、領内のマナ指数は ${f2(geo.manaIndex)}、${geo.crystalProvinces > 0 ? `魔石の鉱床は ${geo.crystalProvinces} 州` : '領内に魔石の鉱床はない'}`), ...(w.crystalUse < 0.05 && w.demonMagic > 0 ? [C('computed', 'fictional', `。人の魔石の配分は需要の 5% 未満で、魔導産業の富には魔族の魔法（住民 1 人あたり ${f2(w.demonMagic)}${w.demonMagic < DEMON_MAGIC_MIN ? `。魔法の分類「${MAGIC_LABEL.demonic}」の基準 ${DEMON_MAGIC_MIN} には届かない` : ''}）が入る（魔導産業の稼働度 = 人の割合 × 魔導適性 × 魔石の充足率 + 魔族の魔法）`)] : []), ...magiTimingClaims] : []),
          ...(industryKind === 'trade' ? [C('computed', 'earth', `。100 万人あたりの交易の富は ${tradePerCap.toFixed(2)}、人口の ${pct(geo.coastalShare)} が沿岸に住む`)] : []),
          ...(industryKind === 'mining' && topSp ? [C('model', 'earth', `。生産代理指数で特化している鉱物は${topSp.name}（${topSp.reasons[0]?.text ?? ''}）`)] : []),
        ],
    monsterKind === 'conflict'
      ? [C('computed', 'fictional', `魔物の脅威は ${pct(T)}${marchMonsters ? '。国は魔物と戦う辺境伯領として生まれた' : ''}${demons >= 1 ? `。${demonLine}` : ''}`), C('inference', 'fictional', '。魔物とは対立していると考えられる')]
      : monsterKind === 'indifferent'
        ? [C('computed', 'fictional', `魔物の脅威は ${pct(T)} と小さく、${demonLine}`, 'monsters'), C('inference', 'fictional', '。国全体の暮らしにはほとんど関わらないと考えられる')]
      : lowThreat
        ? [C('computed', 'fictional', `魔物の脅威は ${pct(T)} と小さく、${demonLine}`, 'monsters'), C('inference', 'fictional', monsterKind === 'coexist' ? '。魔族は同じ国の住民として日常に関わり、共存していると考えられる' : '。国全体では少ないが、一部の土地で魔族と共に暮らしていると考えられる')]
        : [C('computed', 'fictional', `魔物の脅威は ${pct(T)} と中程度${demons >= 1 ? `で、${demonLine}` : ''}`, 'monsters'), C('inference', 'fictional', monsterKind === 'coexist' ? `。${spiritualWhy}なので、魔物と折り合う余地があると考えられる` : '。マナを崇める・研究する国ではなく、魔物を警戒していると考えられる')],
    magicKind === 'demonic'
      ? [C('computed', 'fictional', `魔族（住民の ${pct(w.demonShare)}）が体内のマナで魔法を使い、住民 1 人あたりの魔族の魔法は ${f2(w.demonMagic)}（人の魔石による側は ${f2(humanMagic)}）。分類は「${MAGIC_LABEL.demonic}」`), C('model', 'fictional', '（魔族の数と魔法の上限は仮置きの係数）')]
      : magicKind === 'little'
      ? [C('computed', 'fictional', `魔法をほとんど使っていない（人の魔石の配分は産業・軍事とも需要の 5% 未満、魔族の魔法も ${DEMON_MAGIC_MIN} 未満）`), ...(arcaneNote ?? []).map((c) => ({ ...c, text: `。${c.text.replace(/^→ /, '')}` }))]
      : [C('computed', 'fictional', `${demonAlso ? `魔族（住民の ${pct(w.demonShare)}）も体内のマナで魔法を使う（住民 1 人あたり ${f2(w.demonMagic)}）。` : ''}魔石の実際の充足率は軍事 ${pct(w.crystalMilUse)}・産業 ${pct(w.crystalUse)}（どちらかが 10 ポイントを超えて上回ればその側が上、その間は「ほぼ同じ」に分類）。分類は「${MAGIC_LABEL[magicKind]}」${sacred ? `。国教の${RELIGION_KIND[relKind!]}は、マナを信仰や研究の対象にする` : ''}`)],
    [
      C('computed', 'earth', `気風の合計点 ${fm(score, [ws.outlookHi, ws.outlookLo])} は同時代の${outlookKind === 'innovative' ? '上位' : outlookKind === 'conservative' ? '下位' : '中ほどの'}${outlookKind === 'middle' ? '' : ' 25%'}で、気風は「${OUTLOOK_LABEL[outlookKind]}」`),
      C('model', 'earth', '（交易・政体・宗教・信仰の多様さ・王朝の古さの重みは仮置き）'),
      C('computed', 'earth', list.length ? `。隣国 ${list.length} か国のうち、敵対 ${counts.hostile}・緊張 ${counts.tense}・友好 ${counts.friendly}・疎遠 ${counts.distant}` : '。隣国はない'),
    ],
  ];
  const story = claims.map((cs) => `${cs.map((c) => c.text).join('')}。`);

  const urban = urbanMaterial(h, id, year);
  return { geography: geo, story, claims, industry, food, monsters, magic, outlook, neighbors, regime, specialties: sp, urban };
}

/** 割合を % で書く。丸めた表示が閾値の反対側（またはちょうど）に見えない桁まで出す */
export function sharePct(v: number, thresholds: number[]): string {
  for (let d = v < 0.1 ? 1 : 0; d <= 6; d++) {
    const t = (v * 100).toFixed(d);
    if (thresholds.every((x) => Math.sign(Number(t) - x * 100) === Math.sign(v - x))) return `${t}%`;
  }
  return `${v * 100}%`;
}
const pct1 = (v: number) => `${(v * 100).toFixed(1)}%`;
const popText = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}百万人` : v >= 1e4 ? `${Math.round(v / 1e4)}万人` : `${Math.round(v)}人`);
/**
 * 都市化率（推定）の材料（次の作業 26 周目）。数値はすべて nationUrbanization の値で、文はその値を並べるだけ。
 * 推定であること・根拠（余剰の食糧・交易・首都）・係数が仮置きであることを文に出し、計算済みの歴史的事実のようには書かない
 */
export function urbanMaterial(h: History, id: number, year: number): NationTraits['urban'] {
  const u = nationUrbanization(h, id, year)!;
  const per = (v: number) => (u.population > 0 ? v / u.population : 0);
  const coefW = u.population > 0 ? u.provinces.reduce((a, p) => a + p.surplusCoef * p.population, 0) / u.population : 0;
  const mobW = u.surplusPop > 0 ? u.provinces.reduce((a, p) => a + p.mobilization * p.surplusPop, 0) / u.surplusPop : 0;
  const r = u.provinces[0]?.surplusRate ?? 0;
  const chain = [
    `推定の都市人口 ${popText(u.urbanPop)} / 国の人口 ${popText(u.population)} = ${pct1(u.rate)}（推定。記録の人口を都市と農村に分けた値ではなく、余剰の食糧・交易・首都から見積もった値）`,
    `→ 内訳（国の人口に対する割合）: 余剰の食糧だけで ${pct1(per(u.parts.base))}、交易の項で +${pct1(per(u.parts.trade))}、首都の項で +${pct1(per(u.parts.capital))}`,
    `→ 州ごとの見積もり: 都市人口 = 時代の基準 ${r.toFixed(3)}（穀物の生産のうち農民自身が食べる分を超える割合）× 余剰の係数（穀作の割合 × 今の人口を養えている割合）× 人口 × 動員率（(1 + 交易の通行量 × ${URBAN_TRADE_K} + 首都なら ${URBAN_CAPITAL_K}) / ${1 + URBAN_TRADE_K + URBAN_CAPITAL_K}）。州の人口の ${Math.round(URBAN_SHARE_MAX * 100)}% で切る`,
    `→ 都市人口は余剰で養える人口（${popText(u.surplusPop)}）を超えない。交易・首都は余剰のうち都市へ回る割合を上げるだけで、他所の余剰を運び込む食糧の輸入は数えない`,
    ...(u.noSurplusPopShare > 0 ? [`→ 余剰のない州（農耕が始まっていない、または穀作のない牧畜・漁労の州）に人口の ${pct1(u.noSurplusPopShare)} が住み、その州の推定の都市人口は 0`] : []),
    `→ 首都州が国の人口に占める割合 ${pct1(u.capitalPopShare)} は首都への集中の指標で、都市化率ではない`,
    `→ 係数（${URBAN_ASSUMPTIONS}）はすべて仮置きで、出典と照合していない。この推定は歴史の計算（交易・宗教の成立など）には使っていない`,
  ];
  return {
    kind: 'estimate',
    label: `約 ${Math.round(u.rate * 100)}%（推定）`,
    estimate: u,
    facts: [
      fact('都市化率（推定）= 推定の都市人口 / 国の人口', u.rate),
      fact('推定の都市人口', u.urbanPop, undefined, undefined, '人'),
      fact('余剰で養える人口の和（推定の都市人口の上限）', u.surplusPop, undefined, undefined, '人'),
      fact('時代の基準（穀物の生産のうち農民自身が食べる分を超える割合、仮置き）', r),
      fact('余剰の係数（穀作の割合 × 今の人口を養えている割合、人口加重）', coefW),
      fact('動員率（余剰のうち都市へ回る割合、余剰加重）', mobW),
      fact('内訳: 余剰の食糧だけの都市人口の割合', per(u.parts.base)),
      fact('内訳: 交易の項による都市人口の割合', per(u.parts.trade)),
      fact('内訳: 首都の項による都市人口の割合', per(u.parts.capital)),
      fact('余剰のない州に住む人口の割合', u.noSurplusPopShare),
      fact('首都州が国の人口に占める割合（都市化率ではない）', u.capitalPopShare),
    ],
    chain,
  };
}

export const TONE_NAME = TONE_LABEL;

// ---- 同時代の世界全体の集計（特化係数・気風の比較の基準）
interface PolitySectors extends Record<Sector, number> {
  pop: number;
  outlook: { traffic: number; kindTerm: number; relTerm: number; diversity: number; age: number; total: number };
}
interface WorldSectors {
  byPolity: Map<number, PolitySectors>;
  total: Record<Sector | 'pop', number>;
  outlookHi: number;
  outlookLo: number;
}
const MINING_RES = ['copper', 'tin', 'iron', 'gold', 'coal', 'salt'] as const;
const miningCache = new WeakMap<History, { mining: Float64Array; food: [number, number, number][] }>();
/** 州の採掘の潜在量（豊度 − 0.3 の正の部分 × 面積）と、収容力の農耕・牧畜・漁労の割合 */
function provinceStatics(h: History) {
  let st = miningCache.get(h);
  if (st) return st;
  const g = getGrid();
  const w = h.world;
  const P = h.map.provinces;
  const mining = new Float64Array(P.length);
  const food: [number, number, number][] = [];
  P.forEach((p, i) => {
    let m = 0, a = 0, he = 0, f = 0;
    for (const c of p.cells) {
      for (const r of MINING_RES) m += Math.max(0, w.resources[r][c] - 0.3) * g.area[c];
      a += w.ecology.agriculture[c] * g.area[c]; he += w.ecology.pastoral[c] * g.area[c]; f += w.ecology.fishing[c] * g.area[c];
    }
    mining[i] = m;
    const t = Math.max(1e-9, a + he + f);
    food.push([a / t, he / t, f / t]);
  });
  st = { mining, food };
  miningCache.set(h, st);
  return st;
}
const sectorCache = new WeakMap<History, Map<number, WorldSectors>>();
function worldSectors(h: History, year: number): WorldSectors {
  let m = sectorCache.get(h);
  if (!m) { m = new Map(); sectorCache.set(h, m); }
  const hit = m.get(year);
  if (hit) return hit;
  const s = snapshotAt(h, year);
  const tr = tradeAt(h, year);
  const st = provinceStatics(h);
  const byPolity = new Map<number, PolitySectors>();
  const relPop = new Map<number, Map<number, number>>();
  const trafficPop = new Map<number, number>();
  for (let i = 0; i < s.owner.length; i++) {
    const o = s.owner[i];
    if (o < 0 || s.capital[o] < 0) continue;
    let x = byPolity.get(o);
    if (!x) {
      x = { pop: 0, magi: 0, trade: 0, mining: 0, farming: 0, herding: 0, fishing: 0, outlook: { traffic: 0, kindTerm: 0, relTerm: 0, diversity: 0, age: 0, total: 0 } };
      byPolity.set(o, x);
      relPop.set(o, new Map());
    }
    const p = s.population[i];
    x.pop += p;
    // 採掘には働き手が要る（州の人口が国家形成の規模に満たなければ、その割合だけ掘る）
    x.mining += st.mining[i] * Math.min(1, p / STATE_POP);
    const [fa, fh, ff] = st.food[i];
    x.farming += p * fa; x.herding += p * fh; x.fishing += p * ff;
    trafficPop.set(o, (trafficPop.get(o) ?? 0) + p * (tr.traffic[i] ?? 0));
    const rm = relPop.get(o)!;
    rm.set(s.religion[i], (rm.get(s.religion[i]) ?? 0) + p);
  }
  const scores: number[] = [];
  for (const [o, x] of byPolity) {
    x.trade = s.tradeWealth[o] ?? 0;
    x.magi = s.magiWealth[o] ?? 0;
    const k = h.polities[o].kind;
    const capRel = s.religion[s.capital[o]];
    const rk = capRel >= 0 ? h.religions[capRel].kind : null;
    let hhi = 0;
    for (const v of relPop.get(o)!.values()) hhi += (v / Math.max(1, x.pop)) ** 2;
    const oc = x.outlook;
    oc.traffic = (trafficPop.get(o) ?? 0) / Math.max(1, x.pop);
    oc.kindTerm = k === 'merchant' || k === 'arcane' ? 0.3 : k === 'theocracy' ? -0.3 : 0;
    oc.relTerm = rk === 'arcane' ? 0.2 : rk === 'spring' || rk === 'war' ? -0.1 : 0;
    oc.diversity = 0.3 * (1 - hhi);
    oc.age = -0.2 * Math.min(1, Math.max(0, year - h.polities[o].founded) / 1000);
    oc.total = oc.traffic + oc.kindTerm + oc.relTerm + oc.diversity + oc.age;
    scores.push(oc.total);
  }
  scores.sort((a, b) => a - b);
  const q = (f: number) => (scores.length ? scores[Math.min(scores.length - 1, Math.floor(f * (scores.length - 1)))] : 0);
  const total = { pop: 0, magi: 0, trade: 0, mining: 0, farming: 0, herding: 0, fishing: 0 };
  for (const x of byPolity.values()) for (const k of Object.keys(total) as (keyof typeof total)[]) total[k] += x[k];
  const ws: WorldSectors = { byPolity, total, outlookHi: q(0.75), outlookLo: q(0.25) };
  m.set(year, ws);
  return ws;
}
