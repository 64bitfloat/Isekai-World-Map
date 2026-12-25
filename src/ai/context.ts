// AI 対話に渡す「地点の環境データ」。すべてシミュレーション値から組み立て、項目ごとに根拠 ID（E1, E2, …）を振る。
// AI の提案はこの ID を引用しなければならない（引用のない提案・存在しない ID を引用した提案は採用しない）。
// 根拠には型（分野）・対象範囲（地点・州・国・民族・宗教と年）・主張の性質（計算値・モデル・解釈）・対象の由来（地球・架空）を付け、
// 提案の項目に関係しない根拠だけを引いた提案、解釈だけを根拠にした提案も採用しない（common.ts の checkProposals）。
import { provinceEpidemic, provinceEpidemicText } from '../engine/epidemicView';
import { provinceEruption, provinceEruptionText, provinceManaText } from '../engine/eruptionView';
import { provinceSalt, provinceSaltText } from '../engine/salinityView';
import { amountText, explainWealth, minusTerms } from '../engine/wealth';
import { nationTraits } from '../engine/nationTraits';
import { familyName, languageName, lineageOf } from '../engine/language';
import type { World } from '../types/world';
import { getGrid } from '../engine/sphere';
import { KOPPEN_INFO } from '../engine/climate';
import { manaLevel } from '../engine/mana';
import { RESOURCE_INFO, RESOURCE_TYPES, DEPOSIT_THRESHOLD } from '../engine/resources';
import { regionalTraits } from '../engine/character';
import { explainCell, nearestOceanKm } from '../engine/explain';
import { worldKey } from './records';
import { RELIGION_KIND, polityTitle, regionLabelOf, snapshotAt, tradeAt, type History } from '../engine/history';
import { auditMigrationClaim, migrationClaims } from '../engine/migrationAudit';
import { NATURE_LABEL, type ClaimNature, type ClaimSubject } from '../engine/claims';
import { auditCapitalConvertChain, capitalConvertChainGradeLabel, originEvidence, verifyEventRecord, type VerifiedEventRecord } from '../engine/claimAudit';
import { chainConflict, eventOriginClaims, faithOriginClaim, farmingOriginClaim, type OriginClaim } from '../engine/originClaims';

export type EvidenceGroup = '位置' | '地形' | '気候' | '水' | 'マナ・魔物' | '資源' | '人の営み' | '交易' | '国の特色' | '因果';

const GROUP_ORDER: EvidenceGroup[] = ['位置', '地形', '気候', '水', 'マナ・魔物', '資源', '人の営み', '交易', '国の特色', '因果'];

/** 根拠の対象範囲: どの単位（地点・州・国・民族・宗教）の、いつの値か */
export interface EvidenceScope {
  level: 'cell' | 'province' | 'polity' | 'culture' | 'religion';
  /** 対象の id（地点はセル、州は州、国は国 …） */
  target: number;
  /** 値の年（地形・気候など年に依らない値は null） */
  year: number | null;
  /**
   * 対象とこの地点の関係（過去の年の根拠で使う）。
   *  - 省略（stateAtYear）: その年にこの地点を含んでいた対象の状態。その年のスナップショットの対象と一致するときだけ使える
   *  - currentEntityHistory: 今（参照年）この地点を含む対象の成り立ち（建国・民族・宗教の起こり）。
   *    当時この地点を含んでいたとは限らないので、当時の所属・領有の根拠にはならない
   */
  relation?: 'stateAtYear' | 'currentEntityHistory';
}

/**
 * 根拠の数量（値・単位・意味・役割）。AI の説明の数値は、同じ単位で、役割が値（実測値・計算値・確率・年）の数量とだけ照合する。
 *  - measured: その対象の計算値・実測値
 *  - threshold: 判定の閾値（条件）。その地点の値ではないので、説明の数値の根拠にならない
 *  - probability: 確率（% にした値も持つ）
 *  - year: 年（「1200年」など）
 *  - id: 番号（水系 #12 など）。数量ではない
 *  - unverified: 根拠の文字列から取り出しただけで、役割を確かめていない量（生成時に数量を設定していない根拠）。
 *    文字列に閾値・条件の印（> < ≥ ≤ 以上 以下 未満 超 条件 基準 〜）があれば根拠にしない
 */
export type QuantityRole = 'measured' | 'threshold' | 'probability' | 'year' | 'id' | 'unverified';
export interface Quantity {
  value: number;
  /** 正規化した単位（°C・mm・km・m・km²・m³/s・人/km²・t/年・%・人・年・日・州・倍・か月・か国。単位のない数は ''） */
  unit: string;
  /** 何の量か（根拠のラベルなど） */
  meaning: string;
  /** 意味の ID（MEANING_TERMS のキー。例: precip.annual = 年降水量）。あれば、説明の数値の前に書かれた量の名前と照合する */
  meaningId?: string;
  role: QuantityRole;
  /** 表示の丸めの幅（生成時に表示の桁から渡す。例: 小数 1 桁 → 0.1、整数 → 1、万人の整数 → 10,000）。
   *  末尾の 0 から推測しない（1,200 は 1 の幅。丸めた表示なら生成側が 100 を渡す） */
  precision: number;
}

/**
 * 量の意味の語彙: 意味の ID → 説明文に書かれる量の名前。説明の数値の直前（QUANTITY_NAME_WINDOW 字以内）で最も近い名前を、
 * その数値の意味とする（同じ位置なら長い名前。「夏半年降水量」は「年降水量」より優先）。
 * 根拠の数量に meaningId があり、説明の数値の意味が別の ID なら、その数量は根拠にしない
 */
export const MEANING_TERMS: Record<string, readonly string[]> = {
  'temp.annual': ['年平均気温', '平均気温'],
  'temp.warmest': ['最暖月'],
  'temp.coldest': ['最寒月'],
  'precip.annual': ['年降水量'],
  'precip.summer': ['夏半年の降水量', '夏半年降水量', '夏の降水量', '夏季の降水量'],
  'precip.winter': ['冬半年の降水量', '冬半年降水量', '冬の降水量', '冬季の降水量'],
  'elevation': ['標高'],
  'slope': ['勾配'],
  'ice': ['氷床'],
  'flux': ['流量'],
  'dist.sea': ['海までの距離', '海まで'],
  'dist.lake': ['湖までの距離', '湖まで'],
  'pop.province': ['州の人口'],
  'capacity': ['人口収容力'],
};
export const QUANTITY_NAME_WINDOW = 16;
/** 説明の index の位置の数値の直前に書かれた量の名前の意味 ID（なければ null） */
export function meaningBefore(text: string, index: number): string | null {
  const w = text.slice(Math.max(0, index - QUANTITY_NAME_WINDOW), index);
  let best: { id: string; end: number; len: number } | null = null;
  for (const [id, terms] of Object.entries(MEANING_TERMS)) {
    for (const t of terms) {
      const at = w.lastIndexOf(t);
      if (at < 0) continue;
      const end = at + t.length;
      if (!best || end > best.end || (end === best.end && t.length > best.len)) best = { id, end, len: t.length };
    }
  }
  return best?.id ?? null;
}
/** 生成側で数量を直接設定する（値・単位・意味 ID・役割・表示の丸めの幅） */
export const qty = (value: number, unit: string, meaning: string, meaningId: string | undefined, precision: number, role: QuantityRole = 'measured'): Quantity =>
  ({ value, unit, meaning, role, precision, ...(meaningId ? { meaningId } : {}) });
/** 閾値・条件を含みうる文字列の印 */
export const THRESHOLD_MARK = /[<>≤≥〜]|以上|以下|未満|超|条件|基準/;

/** 数 + 単位（長い単位から先に照合する）。先頭の # は番号 */
const QUANTITY_RE = /(#\s*)?(-?\d[\d,]*(?:\.\d+)?)\s*(百万人|万人|億人|人\/km²|m³\/s|km²|km|mm|m(?![a-zA-Z³²/])|°C|℃|t\/年|%|％|か月|か国|州|倍|年|人|日)?/g;
const UNIT_SCALE: Record<string, [string, number]> = { 百万人: ['人', 1e6], 万人: ['人', 1e4], 億人: ['人', 1e8], '℃': ['°C', 1], '％': ['%', 1] };
/** 書かれた数の丸めの幅。小数の桁だけから決める（12.3 → 0.1、47 → 1、1200 → 1）。
 *  approx（説明に「約」「およそ」と書いた数）のときだけ、末尾の 0 を丸めとして読む（約 1,200 → 100） */
export function precisionOf(s: string, approx = false): number {
  const t = s.replace(/[,-]/g, '');
  if (t.includes('.')) return 10 ** -t.split('.')[1].length;
  if (!approx) return 1;
  const z = t.match(/0+$/);
  return z && z[0].length < t.length ? 10 ** z[0].length : 1;
}
/** 有効数字 sig 桁で表示した値の丸めの幅（toPrecision の表示側の桁） */
export const sigPrecision = (v: number, sig: number) => (v === 0 ? 10 ** -(sig - 1) : 10 ** (Math.floor(Math.log10(Math.abs(v))) - (sig - 1)));
/** 文字列から数量を取り出す（単位を正規化する）。役割は、# の付いた番号は id、年は year、ほかは role。
 *  丸めの幅は小数の桁と単位の倍率から（「約」の直後の数だけ末尾の 0 を丸めとして読む） */
export function parseQuantities(text: string, meaning: string, role: QuantityRole = 'measured'): Quantity[] {
  const out: Quantity[] = [];
  for (const m of text.matchAll(QUANTITY_RE)) {
    const raw = m[2];
    const v = Number(raw.replace(/,/g, ''));
    if (!Number.isFinite(v)) continue;
    const [unit, scale] = m[3] ? UNIT_SCALE[m[3]] ?? [m[3], 1] : ['', 1];
    const approx = /(約|およそ|ほぼ)\s*$/.test(text.slice(0, m.index));
    out.push({ value: v * scale, unit, meaning, role: m[1] ? 'id' : unit === '年' && (role === 'measured' || role === 'unverified') ? 'year' : role, precision: precisionOf(raw, approx) * scale });
  }
  return out;
}
const normUnit = (u: string | undefined) => {
  const t = (u ?? '').trim();
  return UNIT_SCALE[t]?.[0] ?? t;
};

export interface Evidence {
  id: string;
  /** 型（分野） */
  group: EvidenceGroup;
  label: string;
  value: string;
  scope: EvidenceScope;
  /** 主張の性質（計算値・モデル・解釈） */
  nature: ClaimNature;
  /** 対象の由来（地球・架空） */
  subject: ClaimSubject;
  /** 年代記などの根拠 ID（例: ev:812 = 812 番目の出来事） */
  ref?: string;
  /** 値に含まれる数量（値・単位・意味・役割）。説明の数値はこれと照合する。
   *  計算値（年代記の facts）は値と閾値を分けて持つ。省いた根拠は、値の文字列から同じ規則で取り出す（quantitiesOf） */
  quantities?: Quantity[];
  /**
   * 年代記の出来事の根拠なら、その構造化した記録（ループ 7 の P1-4）: 出来事の番号・年・題と、生成時に計算値と型を決めた段の文。
   * 物語の「計算済みの歴史」の欄は、AI の文ではなくこの記録から組み立てる
   */
  event?: EventRecord;
  /**
   * 初接触の人口減少の出来事（年代記の外洋の contact の段。次の作業 17 周目）か、その計算値の根拠。
   * AI の物語で「病気」「流行」の語を許すのは、これが true の根拠を引いた文だけ（ai/common.ts checkNarrative・CONTACT_DISEASE_TERMS）
   */
  contactShock?: true;
  /** 大噴火の出来事か、その計算値の根拠（次の作業 52 周目）。「噴火」の語を許すのは、これが true の根拠を引いた文だけ（ai/common.ts checkNarrative） */
  eruption?: true;
  /** 疫病の大流行の出来事か、州での疫病の流行の根拠（次の作業 53 周目）。「疫病」の語を許すのは、これが true の根拠を引いた文だけ */
  epidemic?: true;
  /**
   * 宗教・農耕の起点の主張（次の作業 20 周目。engine/originClaims.ts）。照合（claimAudit.ts auditOriginClaim）を通ったものだけ nature = computed、
   * 通らなかったもの・記録がない歴史の従来の扱いは inference（verified = false と理由）
   */
  origin?: { claim: OriginClaim; verified: boolean; reason: string | null };
}
/**
 * 年代記の出来事の構造化した記録（AI の文を含まない）。ループ 8 の P1-2 から、計算値の段は照合したものだけを computed に入れ、
 * 照合できなかった段（unverified）とモデル・解釈の段（interpretive）を分け、題を照合できなければ titleProblem に理由を持つ
 */
export type EventRecord = VerifiedEventRecord;
/** 根拠の数量（生成時に設定したものがなければ、値の文字列から単位つきで取り出し、役割は「未確認」にする） */
export const quantitiesOf = (e: Evidence): Quantity[] => e.quantities ?? parseQuantities(e.value, e.label, 'unverified');

/** 年代記の計算値の数量: 値は measured（確率は probability。0〜1 の確率・割合は % の値も持つ）、比較の条件の数は threshold */
export function factQuantities(f: { label: string; value: number; unit?: string; test?: string; infinite?: 1 | -1 }): Quantity[] {
  const unit = normUnit(f.unit);
  const out: Quantity[] = [];
  if (!f.infinite && Number.isFinite(f.value)) {
    const role: QuantityRole = /確率/.test(f.label) ? 'probability' : unit === '年' ? 'year' : 'measured';
    // 丸めの幅は表示の桁から渡す（fmtFact: 100 以上は整数、それ未満は有効数字 3 桁）
    out.push({ value: f.value, unit, meaning: f.label, role, precision: fmtFactPrecision(f.value) });
    if (!unit && Math.abs(f.value) <= 1 && /確率|割合|充足率|上乗せ率|シェア/.test(f.label)) out.push({ value: f.value * 100, unit: '%', meaning: f.label, role, precision: 1 });
  }
  if (f.test) for (const q of parseQuantities(f.test, `${f.label} の条件`, 'threshold')) out.push({ ...q, unit: q.unit || unit, role: q.role === 'id' ? 'id' : 'threshold' });
  return out;
}

export const SCOPE_LABEL: Record<EvidenceScope['level'], string> = { cell: '地点', province: '州', polity: '国', culture: '民族', religion: '宗教' };

export interface PointContext {
  /** worldKey */
  world: string;
  cell: number;
  gx: number;
  gy: number;
  /** 歴史の参照年（歴史が未計算なら null） */
  year: number | null;
  ocean: boolean;
  /** この地点を含む州・国・民族・宗教（参照年の時点。歴史が未計算・海なら null）。根拠の対象範囲の照合に使う */
  anchor: Anchor;
  /** 過去の年ごとの、この地点を含んでいた州・国・民族・宗教（その年のスナップショット）。過去の根拠の対象の照合に使う */
  anchorAt: Record<number, Anchor>;
  evidence: Evidence[];
  /** anchor・anchorAt に出る国・民族・宗教の名前（構造化した所属の主張を、照合した後に文章にするため。古い文脈にはない） */
  names?: Partial<Record<'polity' | 'culture' | 'religion', Record<number, string>>>;
}
export interface Anchor { province: number | null; polity: number | null; culture: number | null; religion: number | null }

/** 渡す出来事の数（新しい順）、出来事ごとの計算値の数、過去の支配国の数 */
const EVENTS_PER_POINT = 5;
const FACTS_PER_EVENT = 8;
const PAST_OWNERS = 3;
/** 地点の州に出入りした陸の人の移動として渡す記録の数（新しい順。次の作業 22 周目追補） */
const MIGRATIONS_PER_POINT = 3;
/** 国の年代記として渡す出来事の数（新しい順）と、出来事ごとの計算値の数 */
const CHRONICLE_EVENTS = 10;
const CHRONICLE_FACTS = 4;
const fmtFact = (v: number) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString('ja-JP') : Number(v.toPrecision(3)).toString());
/** fmtFact の表示の丸めの幅 */
const fmtFactPrecision = (v: number) => (Math.abs(v) >= 100 ? 1 : sigPrecision(v, 3));
/** 連鎖の各段をつなぐ（段の先頭に付いた → は取る） */
const chainText = (chain: string[]) => chain.map((x) => x.replace(/^\s*→\s*/, '')).join(' → ');
const f0 = (v: number) => Math.round(v).toLocaleString('ja-JP');
const f1 = (v: number) => v.toFixed(1);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const pop = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}百万人` : v >= 1e4 ? `${Math.round(v / 1e4)}万人` : `${Math.round(v)}人`);
/** pop の表示の値と丸めの幅（百万人の小数 1 桁 → 10 万人、万人の整数 → 1 万人） */
const popQty = (v: number): Quantity => (v >= 1e6 ? qty(Number((v / 1e6).toFixed(1)) * 1e6, '人', '州の人口', 'pop.province', 1e5)
  : v >= 1e4 ? qty(Math.round(v / 1e4) * 1e4, '人', '州の人口', 'pop.province', 1e4) : qty(Math.round(v), '人', '州の人口', 'pop.province', 1));

/** 最寄りの条件を満たすセルまでの距離 [km]（maxCells 以内になければ null） */
function nearestKm(i: number, pred: (j: number) => boolean, maxCells: number): number | null {
  const g = getGrid();
  const x0 = i % g.W, y0 = Math.floor(i / g.W);
  const cellKm = (Math.PI * 6371) / g.H;
  let best: number | null = null;
  for (let dy = -maxCells; dy <= maxCells; dy++) {
    const y = y0 + dy;
    if (y < 0 || y >= g.H) continue;
    const kx = cellKm * Math.cos(g.rowLat[y]);
    for (let dx = -maxCells; dx <= maxCells; dx++) {
      const j = y * g.W + ((((x0 + dx) % g.W) + g.W) % g.W);
      if (!pred(j)) continue;
      const d = Math.hypot(dx * kx, dy * cellKm);
      if (best === null || d < best) best = d;
    }
  }
  return best;
}

export function buildPointContext(world: World, history: History | null, gx: number, gy: number, year: number): PointContext {
  const g = getGrid();
  const i = gy * g.W + gx;
  const ev: Evidence[] = [];
  let scopeNow: EvidenceScope = { level: 'cell', target: i, year: null };
  const anchor: PointContext['anchor'] = { province: null, polity: null, culture: null, religion: null };
  // 対象の由来は根拠を作る箇所で決める（マナ・魔物の分野は架空、ほかは地球。架空の対象を含む根拠は subject で指定）
  // 数量は、指定がなければ照合時に値の文字列から単位つきで取り出す（役割は値。番号・年は区別する）
  const add = (group: EvidenceGroup, label: string, value: string, opts: { nature?: ClaimNature; ref?: string; scope?: EvidenceScope; subject?: ClaimSubject; quantities?: Quantity[]; event?: EventRecord; contactShock?: true; eruption?: true; epidemic?: true; origin?: Evidence['origin'] } = {}) =>
    ev.push({
      id: `E${ev.length + 1}`, group, label, value, scope: opts.scope ?? scopeNow,
      nature: opts.nature ?? 'computed',
      subject: opts.subject ?? (group === 'マナ・魔物' ? 'fictional' : 'earth'),
      ...(opts.ref ? { ref: opts.ref } : {}),
      ...(opts.quantities ? { quantities: opts.quantities } : {}),
      ...(opts.event ? { event: opts.event } : {}),
      ...(opts.contactShock ? { contactShock: true as const } : {}),
      ...(opts.eruption ? { eruption: true as const } : {}),
      ...(opts.epidemic ? { epidemic: true as const } : {}),
      ...(opts.origin ? { origin: opts.origin } : {}),
    });
  /**
   * 宗教・農耕の起点の主張を根拠にする（次の作業 20 周目）。性質は照合の結果（通れば計算値、通らなければ・記録がなければ解釈）。
   * 数量は記録の年だけ（州の番号・緯度は数量にしない）。ラベルに格付け（記録どおり / 照合できない / 記録なし・従来の扱い）を書く
   */
  const addOrigin = (group: EvidenceGroup, label: string, c: OriginClaim, scope: EvidenceScope, event?: number) => {
    const v = originEvidence(history!, c);
    const grade = v.verified ? `起点の記録どおり・${c.id}` : c.grade === 'legacy' ? '起点の記録なし・従来の扱い（起点を主張しない）' : `照合できない: ${v.reason}`;
    // 連鎖の推測の文と記録が食い違う出来事は、そのことをラベルに書く（値は記録から作った文のまま）
    const cf = v.verified && event !== undefined ? chainConflict(history!, event, c) : null;
    add(group, `${label}（${grade}${cf ? `。${cf}` : ''}）`, c.text, {
      nature: v.nature, ref: c.id, scope,
      quantities: c.year !== null ? [qty(c.year, '年', `${label}の年`, undefined, 1, 'year')] : [],
      origin: { claim: c, verified: v.verified, reason: v.reason },
    });
  };
  /** 出来事が指す起点の記録の主張（年代記の段とは別の根拠） */
  const addEventOrigins = (k: number, title: string, scope: EvidenceScope) => {
    for (const c of eventOriginClaims(history!, k)) addOrigin('因果', `出来事の起点: ${history!.events[k].year}年 ${title}`, c, scope, k);
  };
  /**
   * 首都の改宗の連鎖の最初の段の格付け（次の作業 21 周目。claimAudit.ts auditCapitalConvertChain）。連鎖の根拠の性質は解釈のまま、
   * ラベルに「起点の記録どおり・fo:N」「起点の記録がない写し・照合できない（推測として扱う）」などを添える（ほかの出来事は空）
   */
  const chainGrade = (k: number): string => {
    const a = auditCapitalConvertChain(history!, k);
    return a ? `（首都の改宗の起点の段: ${capitalConvertChainGradeLabel(a)}）` : '';
  };
  /** 初接触の人口減少の出来事（版 28 の外洋の contact の段。次の作業 17 周目）・大噴火の出来事（次の作業 52 周目）・疫病の大流行（53 周目）の根拠に付ける印 */
  const contactFlag = (x: { kind: string; voyage?: { stage: string } }): { contactShock?: true; eruption?: true; epidemic?: true } =>
    x.kind === 'voyage' && x.voyage?.stage === 'contact' ? { contactShock: true } : x.kind === 'eruption' ? { eruption: true } : x.kind === 'epidemic' ? { epidemic: true } : {};
  /** 出来事の構造化した記録（計算値の段は fact・対象・時点に照合したものだけ。ループ 8 の P1-2） */
  const records = new Map<number, EventRecord>();
  const recordOf = (k: number): EventRecord => {
    let r = records.get(k);
    if (!r) { r = verifyEventRecord(history!, k); records.set(k, r); }
    return r;
  };
  const e = world.elevation[i];
  const ocean = e < 0;
  const c = world.climate;
  const h = world.hydrology;

  add('位置', '緯度・経度', `${f1(g.latDeg(i))}°, ${f1(g.lonDeg(i))}°`);
  // 数量は生成時に直接設定する（値・単位・意味 ID・役割・表示の丸めの幅）。f0 は整数（幅 1）、f1 は小数 1 桁（幅 0.1）
  const r0 = (v: number) => Math.round(v), r1 = (v: number) => Number(f1(v));
  add('地形', '標高', `${f0(e)} m`, { quantities: [qty(r0(e), 'm', '標高', 'elevation', 1)] });
  if (!ocean) add('地形', '最大勾配', `${f0(world.ecology.slope[i])} m/km`, { quantities: [] });
  if (world.ice[i] > 0) add('地形', '氷床厚', `${f0(world.ice[i])} m`, { quantities: [qty(r0(world.ice[i]), 'm', '氷床厚', 'ice', 1)] });

  add('気候', '年平均気温', `${f1(c.temperature[i])} °C`, { quantities: [qty(r1(c.temperature[i]), '°C', '年平均気温', 'temp.annual', 0.1)] });
  if (!ocean) {
    const t = c.temperature[i], a = c.amplitude[i];
    add('気候', '最暖月 / 最寒月', `${f1(t + a / 2)} / ${f1(t - a / 2)} °C`, { quantities: [qty(r1(t + a / 2), '°C', '最暖月の平均気温', 'temp.warmest', 0.1), qty(r1(t - a / 2), '°C', '最寒月の平均気温', 'temp.coldest', 0.1)] });
    add('気候', '年降水量', `${f0(c.precipitation[i])} mm`, { quantities: [qty(r0(c.precipitation[i]), 'mm', '年降水量', 'precip.annual', 1)] });
    add('気候', 'ケッペン気候区分', h.lake[i] ? '湖' : `${KOPPEN_INFO[c.koppen[i]].code}（${KOPPEN_INFO[c.koppen[i]].name}）`);
    add('気候', '大陸度', c.continentality[i].toFixed(2));
  }

  if (!ocean) {
    add('水', '累積流量', `${f0(h.flux[i])} m³/s`, { quantities: [qty(r0(h.flux[i]), 'm³/s', '累積流量', 'flux', 1)] });
    const seg = h.rivers.find((s) => s.cells.includes(i));
    if (seg) {
      const sys = h.systems[seg.system];
      const end = sys.terminal === 'sea' ? '海へ注ぐ' : sys.terminal === 'lake' ? '内陸の湖に注ぐ' : '内陸で消える（塩原・末端湖）';
      add('水', '大河川', `水系 #${sys.id}（本流 ${sys.length} セル ≈ ${f0(sys.length * (Math.PI * 6371) / g.H)} km、河口流量 ${f0(sys.mouthFlux)} m³/s、${end}）`);
    }
    const b = h.basinOf[i];
    if (b >= 0) {
      const B = h.basins[b];
      add('水', '流域の盆地', B.kind === 'overflow' ? '越流する湖の盆地（淡水湖）' : B.kind === 'closed' ? '閉じた盆地（流出のない塩湖）' : '干上がった盆地（塩原）');
    }
    add('水', '灌漑', world.ecology.irrigable[i] ? '川の水で灌漑できる' : '灌漑に使える川の水がない');
    const sea = nearestOceanKm(world, i, 12);
    // 「約 1,000 km 以上」は下限（閾値）で、その地点の値ではない
    add('水', '海までの距離', sea === null ? '約 1,000 km 以上' : `${f0(sea)} km`, { quantities: sea === null ? [qty(1000, 'km', '海までの距離の下限', 'dist.sea', 1, 'threshold')] : [qty(r0(sea), 'km', '海までの距離', 'dist.sea', 1)] });
    const lake = h.lake[i] ? 0 : nearestKm(i, (j) => h.lake[j] === 1, 12);
    add('水', '湖までの距離', lake === null ? '約 1,000 km 以上' : `${f0(lake)} km`, { quantities: lake === null ? [qty(1000, 'km', '湖までの距離の下限', 'dist.lake', 1, 'threshold')] : [qty(r0(lake), 'km', '湖までの距離', 'dist.lake', 1)] });
  }

  const idx = world.mana.index[i];
  const lv = manaLevel(idx);
  add('マナ・魔物', '体感マナ', `${idx.toFixed(2)}（${lv.name}: ${lv.note}）`);
  if (world.mana.ley[i] > 0.2) add('マナ・魔物', '地脈（破砕帯）', world.mana.ley[i].toFixed(2));
  if (!ocean) {
    const m = world.monsters;
    add('マナ・魔物', '魔物の脅威', `${m.threat[i].toFixed(2)}（生息密度 ${m.density[i].toFixed(2)}、攻撃性 ${m.aggression[i].toFixed(2)}）`);
  }

  if (!ocean) {
    const eco = world.ecology;
    add('人の営み', '人口収容力', `${f1(eco.capacity[i])} 人/km²（農耕 ${f1(eco.agriculture[i])}・牧畜 ${f1(eco.pastoral[i])}・漁労 ${f1(eco.fishing[i])}）`, { quantities: [
      qty(r1(eco.capacity[i]), '人/km²', '人口収容力', 'capacity', 0.1),
      qty(r1(eco.agriculture[i]), '人/km²', '人口収容力のうち農耕', 'capacity.farming', 0.1),
      qty(r1(eco.pastoral[i]), '人/km²', '人口収容力のうち牧畜', 'capacity.herding', 0.1),
      qty(r1(eco.fishing[i]), '人/km²', '人口収容力のうち漁労', 'capacity.fishing', 0.1),
    ] });
    add('人の営み', '土壌肥沃度', eco.fertility[i].toFixed(2));
    const deposits = RESOURCE_TYPES.filter((r) => world.resources[r][i] >= DEPOSIT_THRESHOLD);
    add('資源', 'この地点の資源', deposits.length ? deposits.map((r) => RESOURCE_INFO[r].name).join('、') : 'なし（採算の取れる鉱床・資源はない）');
  }

  if (history && !ocean) {
    const p = history.map.cellProvince[i];
    if (p >= 0) {
      const prov = history.map.provinces[p];
      const snap = snapshotAt(history, year);
      const P_ = { level: 'province' as const, target: p, year };
      scopeNow = P_;
      anchor.province = p;
      add('資源', '州の資源', prov.resources.length ? prov.resources.map((r) => RESOURCE_INFO[r].name).join('、') : 'なし');
      add('人の営み', '州の人口', `${pop(snap.population[p])}（${year}年）`, { quantities: [popQty(snap.population[p]), qty(year, '年', '参照年', undefined, 1, 'year')] });
      const salt = provinceSalt(history, p, year);
      if (salt) add('人の営み', '灌漑地の塩分（州）', provinceSaltText(salt));
      // 最後の大噴火は過去の出来事なので、参照年の状態（人の営み）ではなく「因果」に、噴火の年の根拠として置く。マナの増し分は参照年の値
      const er = provinceEruption(history, p, year);
      if (er) {
        const k = history.events.findIndex((x) => x.kind === 'eruption' && x.year === er.eruption.year);
        add('因果', `この州への大噴火の影響: ${er.eruption.year}年`, provinceEruptionText(er), { scope: { ...P_, year: er.eruption.year }, eruption: true, ...(k >= 0 ? { ref: `ev:${k}` } : {}) });
        if (er.mana > 0) add('マナ・魔物', '噴火の後のマナの増し分（州）', provinceManaText(er), { eruption: true });
      }
      // 州で最後に流行した疫病も過去の出来事なので、届いた 10 年の根拠として置く
      const ep = provinceEpidemic(history, p, year);
      if (ep) add('因果', `この州での疫病の流行: ${ep.hit.turn}年`, provinceEpidemicText(ep), { scope: { ...P_, year: ep.hit.turn }, epidemic: true });
      const owner = snap.owner[p];
      const PO = { level: 'polity' as const, target: owner, year };
      anchor.polity = owner >= 0 ? owner : null;
      anchor.culture = snap.culture[p] >= 0 ? snap.culture[p] : null;
      anchor.religion = snap.religion[p] >= 0 ? snap.religion[p] : null;
      // 対象がない（-1: 無主地・狩猟採集民・祖霊信仰）なら、その事実は州の状態なので州の範囲にする（存在しない #-1 の対象にしない。次の作業 11 周目）
      add('人の営み', '支配する国', owner >= 0 ? polityTitle(history, owner, year) : '無主地（国家の支配外）', { scope: owner >= 0 ? PO : P_ });
      const cu = snap.culture[p];
      const CU = { level: 'culture' as const, target: cu, year };
      add('人の営み', '民族', cu >= 0 ? history.cultures[cu].name : '狩猟採集民', { scope: cu >= 0 ? CU : P_ });
      add('人の営み', '言語', cu >= 0 ? `${languageName(history, cu)}（${familyName(history, history.cultures[cu].family)}。系譜: ${lineageOf(history, cu).map((c) => languageName(history, c)).join(' → ')}）` : '狩猟採集民の言葉', { scope: cu >= 0 ? CU : P_ });
      const re = snap.religion[p];
      const RE = { level: 'religion' as const, target: re, year };
      add('人の営み', '宗教', re >= 0 ? `${history.religions[re].name}（${RELIGION_KIND[history.religions[re].kind]}）` : '祖霊・精霊信仰', { scope: re >= 0 ? RE : P_ });
      // 次の作業 20 周目: この州の宗教・農耕がどこから来たか（起点の記録から。照合を通ったものだけ計算値）
      addOrigin('人の営み', '宗教の起点', faithOriginClaim(history, p, year), P_);
      addOrigin('人の営み', '農耕の起点', farmingOriginClaim(history, p, year), P_);
      // 次の作業 22 周目追補: この州に出入りした陸の人の移動（参照年まで、新しい順に MIGRATIONS_PER_POINT 件）。文は移動の記録だけから組み立て
      // （migration.ts migrationText。主因つき）、主張検査（migrationAudit.ts auditMigrationClaim）で記録どおりのものだけ計算値、
      // 照合できないものは解釈にする。移動を計算していない歴史（版 28 以前・migration: false）には出さない
      if (history.migration) {
        const hm: History = history;
        const label = (j: number) => regionLabelOf(hm, j);
        const mine = migrationClaims(hm, label, (r) => r.year <= year && (r.from === p || r.to === p)).slice(-MIGRATIONS_PER_POINT).reverse();
        for (const c of mine) {
          const a = auditMigrationClaim(hm, c, label);
          const r = hm.migrations![c.index];
          const grade = a.grade === 'recorded' ? '移動の記録どおり' : a.grade === 'unverifiable' ? `照合できない: ${a.unverifiable.join(' / ')}` : `記録と食い違う: ${a.problems.join(' / ')}`;
          // 移動は過去の出来事で、参照年の状態ではない。「人の営み」（参照年の値だけ通す）ではなく、年代記と同じ「因果」に置き、
          // ラベルにも移動の年を書く（次の作業 50 周目の CI 修正。common.ts の scopeMatches が対象と時点を照合する）。
          // ラベルは根拠ごとに一意（記録の番号を必ず入れる）
          add('因果', `この州の人の移動: ${r.year}年 ${r.to === p ? '流入' : '流出'}（${grade}・mig:${c.index}）`, c.text, {
            nature: a.grade === 'recorded' ? 'computed' : 'inference', ref: `mig:${c.index}`, scope: { ...P_, year: r.year },
            quantities: [qty(r.year, '年', '人の移動の年', undefined, 1, 'year')],
          });
        }
      }
      add('資源', '魔石の在庫', snap.crystalStock[p] > 0 ? `${snap.crystalStock[p].toPrecision(3)} マナ` : 'なし', { subject: 'fictional' });
      const tr = tradeAt(history, year);
      const s = tr.salt;
      const st = s.demand[p] > 0 ? `生産 ${f0(s.prod[p])} t/年・需要 ${f0(s.demand[p])} t/年・輸入 ${f0(s.imported[p])} t/年・輸出 ${f0(s.exported[p])} t/年・輸入後の不足 ${f0(s.deficit[p])} t/年` : '人口がなく需要もない';
      add('資源', '塩の収支（州）', st);
      const edges = tr.edges.filter((x) => x.a === p || x.b === p);
      add('交易', '交易路', edges.length ? `通行量 ${pct(tr.traffic[p])}（世界最大 = 100%）、${edges.length} 区間が接続（${edges.some((x) => x.sea) ? '海路を含む' : '陸路のみ'}）` : '交易路が通っていない');
      const magiNow = snap.magi[p] ?? 0;
      add('交易', '魔導産業（州）', owner >= 0 ? `稼働度 ${magiNow.toFixed(2)}（魔導適性 ${prov.arcane.toFixed(2)} × 国の魔石の充足率 ${pct(snap.crystalUse[owner] ?? 0)}）` : '国家の支配外のため魔導産業はない', { subject: 'fictional' });
      if (owner >= 0) {
        scopeNow = PO;
        const w = explainWealth(history, owner, year);
        const nt = nationTraits(history, owner, year);
        if (nt) {
          const facts = (fs: { label: string; value: number; unit?: string }[]) => fs.map((f) => `${f.label} ${fmtFact(f.value)}${f.unit ?? ''}`).join('、');
          add('国の特色', '国の特色の説明（解釈）', nt.story.join(''), { nature: 'inference', ref: `trait:${owner}@${year}` });
          add('国の特色', '国の地理の計算値', facts(nt.geography.facts));
          add('国の特色', '国の特化部門（世界平均と比べた偏り）', `${nt.industry.label}。特産品の候補: ${nt.industry.specialties.join('、') || 'なし'}（計算値: ${facts(nt.industry.facts)}）`);
          add('国の特色', '国の食の基盤', `${nt.food.label}（計算値: ${facts(nt.food.facts)}）`);
          add('国の特色', '国と魔物の関係', `${nt.monsters.label}（計算値: ${facts(nt.monsters.facts)}）`, { subject: 'fictional' });
          add('国の特色', '国の魔法の使われ方', `${nt.magic.label}（計算値: ${facts(nt.magic.facts)}）`, { subject: 'fictional' });
          add('国の特色', '国の気風（保守的・革新的）', `${nt.outlook.label}（計算値: ${facts(nt.outlook.facts)}）`);
          add('国の特色', '近隣との関係', `${nt.neighbors.label}（計算値: ${facts(nt.neighbors.facts)}）`);
        }
        // 計算値と解釈は別の根拠にする（解釈が計算値の根拠として通らないように）
        if (w) {
          add('交易', '国の豊かさ', `富 ${w.total.toFixed(2)} = 交易 ${w.trade.toFixed(2)} + 魔導産業 ${w.magi.toFixed(2)}${w.crystal !== 0 ? ` ${w.crystal > 0 ? '+' : '−'} 魔石の売買 ${amountText(Math.abs(w.crystal), 3)}` : ''}${minusTerms(w, 3)}（魔導産業の割合 ${pct(w.magiShare)}、魔導産業で養われている人口 約 ${pct(w.magiPopShare)}）`);
          add('交易', '国の豊かさの説明（解釈）', chainText(w.chain), { nature: 'inference' });
        }
      }
      scopeNow = P_;
      add('交易', '州の立地', [prov.coastal ? '海岸' : '内陸', prov.riverMouth ? '大河の河口' : '', prov.lakeCells.length ? '湖岸' : ''].filter(Boolean).join('・'));

      // 歴史の説明（chain / facts）のうち、この州・支配国・民族・宗教に関係するもの
      // 今の対象の成り立ちは、当時この地点を含んでいたとは限らない（relation: currentEntityHistory。当時の所属の根拠にはならない）
      const HIST = { relation: 'currentEntityHistory' as const };
      if (owner >= 0) add('因果', `国の成り立ち: ${polityTitle(history, owner, year)}`, chainText(history.polities[owner].origin), { nature: 'inference', scope: { ...PO, year: history.polities[owner].founded, ...HIST } });
      if (cu >= 0 && history.cultures[cu].chain.length) add('因果', `民族の成り立ち: ${history.cultures[cu].name}`, chainText(history.cultures[cu].chain), { nature: 'inference', scope: { ...CU, year: history.cultures[cu].founded, ...HIST } });
      if (re >= 0 && history.religions[re].chain.length) add('因果', `宗教の成り立ち: ${history.religions[re].name}`, chainText(history.religions[re].chain), { nature: 'inference', scope: { ...RE, year: history.religions[re].founded, ...HIST } });
      // 過去にこの地点を支配した国（参照年の支配国を除く、新しい順に最大 PAST_OWNERS）。対象はその年のスナップショットで照合する
      const seen = new Set<number>([owner]);
      for (let k = Math.min(history.snapshots.length - 1, Math.round(year / 10)); k >= 0 && seen.size <= PAST_OWNERS; k--) {
        const s = history.snapshots[k];
        const o = s.owner[p];
        if (o < 0 || seen.has(o)) continue;
        seen.add(o);
        add('因果', `過去にこの地点を支配した国: ${history.polities[o].name}（#${o}）`, `${s.year}年の時点で支配（${history.polities[o].founded}年建国${history.polities[o].fell !== null && history.polities[o].fell! <= year ? `・${history.polities[o].fell}年滅亡` : ''}）`, { scope: { level: 'polity', target: o, year: s.year } });
      }
      const events = history.events.filter((x) => x.province === p && x.year <= year).slice(-EVENTS_PER_POINT);
      // 出来事の連鎖（解釈）と計算値（facts）は別の根拠にする。連鎖の段の型は年代記の生成時に決めたもの。
      // 計算値は 1 件ずつ根拠にする（年代記の根拠 ID・対象の由来を個別に持つ。束ねると架空の対象が 1 つあるだけで全体が架空になる）
      for (const x of events) {
        const k = history.events.indexOf(x);
        const subj = x.subject ?? 'earth';
        const cs = contactFlag(x);
        add('因果', `この州の出来事: ${x.year}年 ${x.title}${chainGrade(k)}`, chainText(x.chain), { nature: 'inference', ref: `ev:${k}`, scope: { ...P_, year: x.year }, subject: subj, event: recordOf(k), ...cs });
        addEventOrigins(k, x.title, { ...P_, year: x.year });
        (x.facts ?? []).slice(0, FACTS_PER_EVENT).forEach((f, j) => {
          const id = f.id ?? `ev:${k}/f${j}`;
          const v = f.infinite ? (f.infinite > 0 ? '∞（到達不能）' : '−∞') : `${fmtFact(f.value)}${f.unit ?? ''}`;
          add('因果', `この州の出来事の計算値: ${x.year}年 ${x.title} / ${f.label}（${id}）`, `${v}${f.test ? `（条件 ${f.test}${f.met === true ? ' を満たす' : f.met === false ? ' を満たさない' : ''}）` : ''}`, { nature: 'computed', ref: id, scope: { ...P_, year: x.year }, subject: f.subject ?? subj, quantities: factQuantities(f), ...cs });
        });
      }
      // この国の年代記（物語として語るための根拠）: 今この地点を支配する国が関わった出来事（この州の出来事を除く）。
      // 出来事の年と題は計算値、連鎖は解釈、出来事の計算値は 1 件ずつ。対象は今の国の成り立ち（当時の所属の根拠にはならない）
      const owner0 = snap.owner[p];
      if (owner0 >= 0) {
        const chron = history.events.filter((x) => x.year <= year && x.province !== p && x.polities.includes(owner0)).slice(-CHRONICLE_EVENTS);
        for (const x of chron) {
          const k = history.events.indexOf(x);
          const subj = x.subject ?? 'earth';
          const cs = contactFlag(x);
          const scope: EvidenceScope = { level: 'polity', target: owner0, year: x.year, relation: 'currentEntityHistory' };
          add('因果', `この国の年代記: ${x.year}年 ${x.title}（ev:${k}）`, `${x.year}年 ${x.title}`, { nature: 'computed', ref: `ev:${k}`, scope, subject: subj, quantities: [qty(x.year, '年', '出来事の年', undefined, 1, 'year')], event: recordOf(k), ...cs });
          add('因果', `この国の年代記の連鎖（解釈）: ${x.year}年 ${x.title}${chainGrade(k)}`, chainText(x.chain), { nature: 'inference', ref: `ev:${k}/chain`, scope, subject: subj });
          addEventOrigins(k, x.title, scope);
          (x.facts ?? []).slice(0, CHRONICLE_FACTS).forEach((f, j) => {
            const id = f.id ?? `ev:${k}/f${j}`;
            const v = f.infinite ? (f.infinite > 0 ? '∞（到達不能）' : '−∞') : `${fmtFact(f.value)}${f.unit ?? ''}`;
            add('因果', `この国の年代記の計算値: ${x.year}年 ${x.title} / ${f.label}（${id}）`, `${v}${f.test ? `（条件 ${f.test}${f.met === true ? ' を満たす' : f.met === false ? ' を満たさない' : ''}）` : ''}`, { nature: 'computed', ref: id, scope, subject: f.subject ?? subj, quantities: factQuantities(f), ...cs });
          });
        }
      }
    }
  }

  scopeNow = { level: 'cell', target: i, year: null };
  if (!ocean) {
    for (const t of regionalTraits(world, i)) add('因果', `地域性: ${t.name}（${t.score.toFixed(2)}）`, chainText(t.chain), { nature: 'model' });
    // 地域性は上で連鎖ごと渡しているので、成り立ちからは除く
    for (const x of explainCell(world, i).filter((x) => !x.topic.startsWith('地域性'))) {
      const main = x.reasons.slice(0, 4).map((r) => `${r.cause} → ${r.effect}`).join(' / ');
      add('因果', `成り立ち: ${x.topic}（${x.result}）`, main, { nature: 'model' });
    }
  }

  // 分野ごとに並べ替えてから、E1 からの連番を振り直す
  const sorted = ev
    .map((x, k) => ({ x, k }))
    .sort((a, b) => GROUP_ORDER.indexOf(a.x.group) - GROUP_ORDER.indexOf(b.x.group) || a.k - b.k)
    .map(({ x }, k) => ({ ...x, id: `E${k + 1}` }));
  // 過去の年の根拠は、その年のスナップショットでこの地点を含んでいた州・国・民族・宗教と照合する
  const anchorAt: Record<number, Anchor> = {};
  const p = history && !ocean ? history.map.cellProvince[i] : -1;
  if (history && p >= 0) {
    for (const x of sorted) {
      const y = x.scope.year;
      if (y == null || y >= year || anchorAt[y]) continue;
      anchorAt[y] = anchorOf(history, p, y);
    }
  }
  // 所属の照合に使う年（参照年と anchorAt の年）に出る国・民族・宗教の名前
  const names: NonNullable<PointContext['names']> = { polity: {}, culture: {}, religion: {} };
  if (history) {
    for (const a of [anchor, ...Object.values(anchorAt)]) {
      if (a.polity != null) names.polity![a.polity] = history.polities[a.polity]?.name ?? '';
      if (a.culture != null) names.culture![a.culture] = history.cultures[a.culture]?.name ?? '';
      if (a.religion != null) names.religion![a.religion] = history.religions[a.religion]?.name ?? '';
    }
  }
  return { world: worldKey(world), cell: i, gx, gy, year: history ? year : null, ocean, anchor, anchorAt, evidence: sorted, names };
}

/** その年のスナップショットで、州 p を含む州・国・民族・宗教 */
export function anchorOf(history: History, p: number, year: number): Anchor {
  const s = snapshotAt(history, year);
  return {
    province: p,
    polity: s.owner[p] >= 0 ? s.owner[p] : null,
    culture: s.culture[p] >= 0 ? s.culture[p] : null,
    religion: s.religion[p] >= 0 ? s.religion[p] : null,
  };
}

export const RELATION_LABEL = '今の対象の成り立ち（今の対象の由来の根拠。当時この地点を含んだとは限らず、当時の所属の根拠にならない。所属を主張する文は検査で判定しない）';
export const scopeText = (s: EvidenceScope) =>
  `${SCOPE_LABEL[s.level]}${s.level === 'cell' ? '' : ` #${s.target}`}${s.year != null ? `・${s.year}年` : ''}${s.relation === 'currentEntityHistory' ? `・${RELATION_LABEL}` : ''}`;

export function contextToText(ctx: PointContext): string {
  const lines = [`地点 (${ctx.gx}, ${ctx.gy})${ctx.ocean ? ' — 海' : ''}${ctx.year !== null ? ` / 参照年 ${ctx.year}年` : ' / 歴史は未計算'}`];
  let group = '';
  for (const e of ctx.evidence) {
    if (e.group !== group) {
      group = e.group;
      lines.push(`【${group}】`);
    }
    lines.push(`${e.id} ${e.label}: ${e.value} 〔${scopeText(e.scope)}・${NATURE_LABEL[e.nature]}${e.subject === 'fictional' ? '・架空の対象' : ''}${e.ref ? `・${e.ref}` : ''}〕`);
  }
  const years = affiliationYears(ctx);
  if (years.length) lines.push(`【所属を照合できる年】${years.join('・')}年（この年の所属だけ affiliations に書ける）`);
  return lines.join('\n');
}
/** 構造化した所属の主張（affiliations）を照合できる年: 参照年と、根拠に出る過去の年（anchorAt） */
export function affiliationYears(ctx: PointContext): number[] {
  const ys = Object.keys(ctx.anchorAt).map(Number);
  if (ctx.year != null) ys.push(ctx.year);
  return [...new Set(ys)].sort((a, b) => a - b);
}
