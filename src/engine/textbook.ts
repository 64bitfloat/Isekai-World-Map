// 次の作業 39 周目（docs/fix-report.md 次の作業 39 周目）: 世界史の教科書の形の記録（読み取り関数）。書き出し（renderer/textbookHtml.ts）・画面・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない。
//
// 本文に載せるもの（これ以外は載せない）:
//   (a) 年代記の出来事の題と計算値の段のうち、主張検査（claimAudit.ts verifyEventRecord）を通ったもの。題が照合できない・照合できない段がある出来事は、丸ごと外して件数を出す
//   (b) 年ごとの記録・出来事の記録から数えた計算値（bookFact）。文中の数は、すべて根拠の ID を持つ（claims.ts の数量の根拠と同じ形）
// 年代記の解釈・モデルの規則の段と、23〜38 周目の推定（貨幣・物価・派閥・婚姻など）は載せない。
//
// 時代の分け方（係数はすべて仮置き）:
//   (1) 転換点の候補 = 最初の宗教の成立・最初の外洋の到達（種類の最初の記録）と、1 つの出来事で持ち主の国が変わった州の人口 ≥ share × 世界の人口 の出来事
//   (2) 種類の最初の記録を年の順に、次に規模の大きい順に取る。既に取った境目・始まり・終わりから gap 年以上離れたものだけを境目にする
//   (3) 章 = 境目の出来事の年から、次の境目の 1 ターン前まで。章の名前は境目の出来事の題だけで作り、評価の語を付けない
//   (4) 章の出来事 = 4 つの分野ごとに、規模（かかわる人口の割合）の大きい順に perTheme 件。境目の出来事と、種類の最初の記録は必ず入れる
//   (5) 章の間で変わったもの（次の作業 46 周目）= 章の始まる直前の記録（前の章の終わり。最初の章は 0 年）と、章の終わりの記録の比較。
//       国 = 前の記録にあった国を「残る・残っていない」、章の間に成り立った国を「残る・残っていない」に分ける（1 か国は 1 度だけ数える）
//       大陸 = 陸の隣り合いだけでたどれる区画の集まりのうち、陸地の面積の landShare 以上のもの。人口は人間だけ
//       首都 = 章の間に滅びた国の、滅亡前に最後に記録された首都の州が、章の終わりの記録でどうなっているか（州が同じかだけを見る。建物・都市の続き方は計算していない）
import { CAUSAL_TERMS, EPIDEMIC_TERMS, ERUPTION_TERMS, INTERPRETIVE_TERMS, UNMODELED_RECORD_TERMS, auditClaimQuantities, epidemicOf, eruptionOf, verifyEventRecord, type VerifiedEventRecord } from './claimAudit';
import { q, toClaimQuantity, type ClaimQuantity, type QuantityForm } from './claims';
import { eventFaithText } from './faithNames';
import { landMass } from './nationDeps';
import { NC } from './nationCompare';
import { placeCoords, placeLabel } from './placeLabel';
import { eventPolityText, polityLabel } from './polityNames';
import { getGrid } from './sphere';
import { HISTORY_STEP, KIND_NAME, RELIGION_KIND, snapshotAt, type Fact, type HistEvent, type History, type Snapshot } from './history';

/** 係数はすべて仮置き（史料・教科書との照合なし） */
export const TB = {
  /** 境目どうしの最小の間隔 [年] */
  gap: 300,
  /** 転換点とみなす規模: 1 つの出来事で国が変わった州の人口 / 世界の人口 */
  share: 0.1,
  /** 章の 1 分野に載せる出来事の数 */
  perTheme: 5,
  /** 章の表に載せる国の数 */
  states: 5,
} as const;
/** 章の間で変わったものの載せ方（仮置き。次の作業 46 周目）: 大陸とみなす陸地の面積の割合（terrainStats.ts と同じ）・載せる首都の例の数 */
export const TB_CHANGE = { landShare: 0.02, examples: 3 } as const;
export type BookParams = { [K in keyof typeof TB]: number };
/** 時代の分け方の感度: 間隔と規模を 1 つずつ半分と 2 倍（perTheme・states は載せる数だけで、分け方に効かない） */
export const BOOK_VARIANTS: readonly { name: string; p: BookParams }[] = ([['gap', '間隔'], ['share', '規模']] as const)
  .flatMap(([k, name]) => [0.5, 2].map((m) => ({ name: `${name}${m === 2 ? ' 2 倍' : '半分'}`, p: { ...TB, [k]: TB[k] * m } })));

export type BookTheme = 'wars' | 'splits' | 'faith' | 'life';
export const THEMES: readonly BookTheme[] = ['wars', 'splits', 'faith', 'life'];
export const THEME_NAME: Record<BookTheme, string> = { wars: '建国と戦争', splits: '国の分裂と独立', faith: '信仰と民族', life: '海の道・魔石・暮らし' };

/** 文中の名前（text の at 文字目から label）と、記録の参照（bookName で作り直して照合する） */
export interface BookName { at: number; label: string; ref: string }
/** 本文の 1 つの文（か表の 1 マス）。数は quantities、名前は names で記録に結ぶ */
export interface BookText { text: string; quantities: ClaimQuantity[]; names: BookName[] }
export interface BookEntry extends BookText {
  /** 出来事の番号（History.events） */
  event: number;
  year: number;
  /** かかわる人口の割合（載せる順の基準） */
  weight: number;
  /** 年代記の計算値の段のうち、主張検査を通ったもの（同じ名前の宗教に識別子を添えるほかは、原文のまま） */
  evidence: string[];
}
export interface BookState { polity: number; name: BookText; cells: BookText[]; /** 章の間で割合が最大の年 */ peak: number }
/** 章の間で変わったもの。before = 比べる前の記録の年（前の章の終わり）、to = 章の終わり */
export interface BookChanges {
  before: number;
  to: number;
  nations: BookText[];
  /** 大陸ごとの人口の割合（名前・before・to・変化）。land は continents の並びの番号、−1 = そのほかの陸地、−2 = 合計 */
  lands: { land: number; cells: BookText[] }[];
  seats: BookText[];
  /** 首都だった州が、別の国の首都か人口の多い州として残る例 */
  examples: (BookText & { polity: number; province: number; holder: number })[];
  /** 載せなかった例の数 */
  moreExamples: number;
}
export interface BookBoundary {
  event: number;
  year: number;
  /** first = 種類の最初の記録、scale = 規模 */
  basis: 'first' | 'scale';
  share: number;
  /** この境目が残る係数の振り方の数（BOOK_VARIANTS のうち） */
  kept: number;
}
export interface BookChapter {
  number: number;
  from: number;
  to: number;
  /** 章の始まりの境目（最初の章は null） */
  boundary: BookBoundary | null;
  title: BookText;
  overview: BookText[];
  changes: BookChanges;
  themes: Record<BookTheme, BookEntry[]>;
  /** 載せなかった出来事の数（分野ごと） */
  omitted: Record<BookTheme, number>;
  states: BookState[];
}
export interface Textbook {
  until: number;
  chapters: BookChapter[];
  /** 係数を振ったときの章の数の範囲（この設定を含む） */
  chapterRange: [number, number];
  /** 主張検査を通らず、本文から外した出来事 */
  rejected: { event: number; reason: string }[];
  notes: string[];
  /** 大陸の番号と位置 */
  lands: BookLand[];
}

export const BOOK_NOTES: readonly string[] = [
  '本文は、年代記の出来事の題と計算値の段のうち主張検査を通ったものと、年ごとの記録から数えた計算値だけでできている。',
  '出来事の理由や人の言動は書いていない。計算していないか、解釈にとどまるもの。戦争の題の括弧は、計算で重みが最も大きかった動機の名前。',
  '時代の分け方と、載せる出来事の選び方は推定で、係数はすべて仮置き。別の分け方もあり得る。',
  '人口は、書き分けていない所も含めてすべて人間だけの数で、魔族は含まない。年ごとの記録は 10 年おきで、出来事の人口はその年の記録の値。',
  '宗教の割合は、州ごとの代表の宗教にその州の人口をすべて割り当てた概算。',
  '同じ名前の宗教が 2 つ以上ある年の記録では、成立年（ほかの宗教から分かれたものは「改革派」も）を名前に添えて区別した。後の年に成り立つ宗教のことは、それより前の年の記録には書かない。',
  '同じ名前の国が 2 つ以上成り立っている年の記録では、成立年を国の名前に添えて区別した。どちらの国か記録から決まらないときは、両方の成立年を書いた。',
  '章の間で変わったものは、章の始まる直前の記録（前の章の終わりの年。最初の章は 0 年）と、章の終わりの年の記録を比べた。国があるかは、その年の記録に首都があるかで決め、1 つの国は 1 度だけ数えた。',
  `大陸は、海を渡らずに陸の隣り合いだけでたどれる州の集まりで、陸地の面積の ${TB_CHANGE.landShare * 100}% 以上のもの（仮置き）。面積の大きい順に番号を付けた。それより小さい陸地は「そのほかの陸地」にまとめた。`,
  '大陸ごとの割合は 1 つずつ小数第 1 位に丸めた。合計と変化は、丸めた割合を足し引きした数なので、合計が 100% にならないことがある。0.0% は、人がいない場合と、0.05% 未満の場合がある。',
  `首都だった州は、滅亡前に最後に記録された首都の州。章の終わりに同じ州が別の国の首都か、持ち主の国で人口が ${NC.top} 位までか（${NC.minRealm} 州以上の国だけ）を見た。建物や都市が続いたかは計算していない。`,
  '出来事の「地図」の番号は州の番号で、緯度と経度は州の中心。',
  '州は計算のために陸を区切った単位で、行政区分ではない。',
  '戦争による併合、国の滅亡、遷都、首都の改宗の出来事は、本文にも「ほかに」の件数にも入れていない。年代記にはある。',
  '貨幣と物価、派閥、婚姻の素地などの推定は載せていない。',
];

// ------------------------------------------------------------------ 計算値（根拠の ID から値を作る。文は数を手で書かない）
const sum = (a: ArrayLike<number>) => { let v = 0; for (let i = 0; i < a.length; i++) v += a[i]; return v; };
const share = (part: number, all: number) => (all > 0 ? part / all : 0);
const popWhere = (s: Snapshot, ok: (i: number) => boolean) => { let v = 0; for (let i = 0; i < s.population.length; i++) if (ok(i)) v += s.population[i]; return v; };
/** 出来事で持ち主の国が変わった州（同じ州は 1 度だけ） */
export const movedProvinces = (e: HistEvent): number[] => [...new Set((e.moves ?? []).map((m) => m.p))];

// ------------------------------------------------------------------ 章の間で変わったもの（次の作業 46 周目）
export interface BookLand { /** 陸地の番号（landMass） */ mass: number; /** 中ほどの州 */ province: number; /** 陸地の面積の割合 */ share: number }
const landCache = new WeakMap<object, BookLand[]>();
/** 大陸（面積の大きい順） */
export function continents(h: Pick<History, 'map'>): BookLand[] {
  const hit = landCache.get(h.map);
  if (hit) return hit;
  const mass = landMass(h), P = h.map.provinces, g = getGrid(), all = P.reduce((a, p) => a + p.areaKm2, 0), of = new Map<number, number[]>();
  mass.forEach((m, i) => { const a = of.get(m); if (a) a.push(i); else of.set(m, [i]); });
  const out = [...of].map(([m, ps]): BookLand => {
    // 中ほど = 面積で重みを付けた向きの平均に最も近い州
    const v = [g.vx, g.vy, g.vz].map((w) => ps.reduce((a, i) => a + w[P[i].center] * P[i].areaKm2, 0)), near = (i: number) => { const c = P[i].center; return g.vx[c] * v[0] + g.vy[c] * v[1] + g.vz[c] * v[2]; };
    return { mass: m, share: share(ps.reduce((a, i) => a + P[i].areaKm2, 0), all), province: ps.reduce((a, i) => (near(i) > near(a) ? i : a)) };
  }).filter((x) => x.share >= TB_CHANGE.landShare).sort((a, b) => b.share - a.share || a.mass - b.mass);
  landCache.set(h.map, out);
  return out;
}
/** 章の表の行: 大陸の並びの番号、rest = そのほかの陸地 */
const landShareOf = (h: History, year: number, key: string): number => {
  const s = snapshotAt(h, year), mass = landMass(h), lands = continents(h), big = new Set(lands.map((x) => x.mass));
  return share(popWhere(s, (i) => (key === 'rest' ? !big.has(mass[i]) : mass[i] === lands[Number(key)].mass)), sum(s.population));
};
/** 表に出す割合 [%]（小数第 1 位）。合計と変化は、この数を足し引きする */
const shownPct = (v: number) => Number((v * 100).toFixed(1));
const landKeys = (h: History) => [...continents(h).keys()].map(String).concat('rest');
const shownLand = (h: History, year: number, key: string): number => (key === 'all' ? landKeys(h).reduce((a, k) => a + shownPct(landShareOf(h, year, k)), 0) : shownPct(landShareOf(h, year, key)));

/** 比べる期間（before より後、to まで）に入る年か。最初の章は 0 年も含む */
const during = (y: number | null, before: number, to: number) => y !== null && y <= to && (y > before || (before === 0 && y === 0));
const aliveIn = (s: Snapshot, id: number) => (s.capital[id] ?? -1) >= 0;
/** 国の出入り: 前の記録の国 = kept + lost、章の間に成り立った国 = fresh + brief。同じ国が 2 つの組に入ることはない */
export function turnover(h: History, before: number, to: number): Record<'kept' | 'lost' | 'fresh' | 'brief', number[]> {
  const a = snapshotAt(h, before), b = snapshotAt(h, to), out = { kept: [] as number[], lost: [] as number[], fresh: [] as number[], brief: [] as number[] };
  for (const p of h.polities) {
    if (aliveIn(a, p.id)) out[aliveIn(b, p.id) ? 'kept' : 'lost'].push(p.id);
    else if (during(p.founded, before, to)) out[aliveIn(b, p.id) ? 'fresh' : 'brief'].push(p.id);
  }
  return out;
}
/** 滅びた国の、滅亡前に最後に記録された首都の州と、その記録の年（capitals.ts の ruinsAt と同じ決め方）。記録がなければ null */
export function lastSeat(h: History, id: number): { province: number; seen: number } | null {
  const p = h.polities[id];
  if (p.fell === null) return null;
  for (let y = Math.floor(p.fell / HISTORY_STEP) * HISTORY_STEP; y >= Math.max(0, p.founded - HISTORY_STEP); y -= HISTORY_STEP) { const c = snapshotAt(h, y).capital[id] ?? -1; if (c >= 0) return { province: c, seen: y }; }
  return null;
}
/** 持ち主の国の中での人口の順位（持ち主がなければ 0） */
const rankIn = (s: Snapshot, p: number) => { let r = 1; for (let i = 0; i < s.owner.length; i++) if (i !== p && s.owner[i] === s.owner[p] && (s.population[i] > s.population[p] || (s.population[i] === s.population[p] && i < p))) r++; return s.owner[p] < 0 ? 0 : r; };
export type SeatFate = 'capital' | 'major' | 'rest' | 'unknown';
export interface Seat { polity: number; province: number; seen: number; fate: SeatFate; /** その州を持つ国（なければ −1） */ holder: number }
/** 章の間に滅びた国ごとに、首都だった州が章の終わりの記録でどうなっているか */
export function seatsOf(h: History, before: number, to: number): Seat[] {
  const s = snapshotAt(h, to), size = new Map<number, number>();
  for (const o of s.owner) size.set(o, (size.get(o) ?? 0) + 1);
  return h.polities.filter((p) => during(p.fell, before, to)).map((p): Seat => {
    const seat = lastSeat(h, p.id);
    if (!seat) return { polity: p.id, province: -1, seen: -1, fate: 'unknown', holder: -1 };
    const at = s.capital.indexOf(seat.province), holder = at >= 0 ? at : s.owner[seat.province];
    const fate: SeatFate = at >= 0 ? 'capital' : holder >= 0 && size.get(holder)! >= NC.minRealm && rankIn(s, seat.province) <= NC.top ? 'major' : 'rest';
    return { polity: p.id, ...seat, fate, holder };
  });
}

/** 大噴火の文の計算値（年代記の計算値の名前。次の作業 52 周目） */
const ERUPTION_FACTS: Partial<Record<string, string>> = {
  coolPeak: '噴火の年の、陸の生育期の気温の低下', coolYears: '冷え込みの続く年数', coldHard: '最も冷えた年の低下が凶作の強さを超えた州', coldShare: '凶作の強さを超えた州に住む人 / 世界の人口',
};
/** 疫病の大流行の文の計算値（次の作業 53 周目） */
const EPIDEMIC_FACTS: Partial<Record<string, string>> = {
  plagueStart: '疫病が始まった年', plagueHits: '流行した州', plagueLost: '疫病で減った人口', plagueShare: '疫病で減った人口 / 始まる前の世界の人口', plagueHere: '疫病で減った人口 / 流行した州の人口',
};
/**
 * 計算値の ID → 値。ID の形: `pop@年`・`states@年`・`ruled@年`・`born@年-年`・`fell@年-年`・`wars@年-年`・`year@年`・
 * `coolPeak・coolYears・coldHard・coldShare@ev:番号`・`plagueStart・plagueHits・plagueLost・plagueShare・plagueHere@ev:番号`・`moved@ev:番号`・`movedPop@ev:番号`・`movedShare@ev:番号`・`polity@年/国`・`faith@年/宗教`
 * `kept・lost・fresh・brief・came・seats・seatCapital・seatMajor・seatRest・seatUnknown@前の年-年`・`land@年/大陸`・`landDiff@前の年-年/大陸`・`topRank@年`・`minRealm@年`・`rank@年/州`
 */
export function bookFact(h: History, id: string): Fact {
  const [head, arg] = id.split('@');
  const mk = (label: string, value: number, year: number, unit: string | undefined, target = 'world'): Fact => ({ id, label, value, year, target, ...(unit ? { unit } : {}) });
  if (head === 'moved' || head === 'movedPop' || head === 'movedShare') {
    const k = Number(arg.slice(3)), e = h.events[k], ps = movedProvinces(e), s = snapshotAt(h, e.year), v = ps.reduce((a, i) => a + s.population[i], 0);
    if (head === 'moved') return mk('国が変わった州の数', ps.length, e.year, '州', `ev:${k}`);
    return head === 'movedPop' ? mk('国が変わった州の人口', v, e.year, '人', `ev:${k}`) : mk('国が変わった州の人口の割合', share(v, sum(s.population)), e.year, undefined, `ev:${k}`);
  }
  if (ERUPTION_FACTS[head]) {
    const k = Number(arg.slice(3)), e = h.events[k], label = ERUPTION_FACTS[head], f = eruptionOf(h, e) && e.facts?.find((x) => x.label === label);
    if (!f) throw new Error(`噴火の記録がない: ${id}`);
    return mk(label, f.value, e.year, f.unit, `ev:${k}`);
  }
  if (EPIDEMIC_FACTS[head]) {
    const k = Number(arg.slice(3)), e = h.events[k], label = EPIDEMIC_FACTS[head], f = epidemicOf(h, e) && e.facts?.find((x) => x.label === label);
    if (!f) throw new Error(`疫病の記録がない: ${id}`);
    return mk(label, f.value, e.year, f.unit, `ev:${k}`);
  }
  if (head === 'born' || head === 'fell' || head === 'wars') {
    const [a, b] = arg.split('-').map(Number), inside = (y: number | null) => y !== null && y >= a && y <= b;
    if (head === 'wars') return mk('戦争の件数', h.events.filter((e) => e.kind === 'war' && inside(e.year)).length, b, '件');
    return head === 'born' ? mk('成り立った国の数', h.polities.filter((p) => inside(p.founded)).length, b, 'か国') : mk('滅びた国の数', h.polities.filter((p) => inside(p.fell)).length, b, 'か国');
  }
  const [ys, which] = arg.split('/'), pair = ys.split('-').map(Number);
  if (head === 'landDiff') return mk('表に出した割合の差', Math.round((shownLand(h, pair[1], which) - shownLand(h, pair[0], which)) * 10) / 10 + 0, pair[1], 'ポイント', `land:${which}`);
  if (pair.length === 2) {
    const [a, b] = pair, seat = (f: SeatFate) => seatsOf(h, a, b).filter((x) => x.fate === f).length;
    switch (head) {
      case 'kept': return mk('前の記録にあり、残る国の数', turnover(h, a, b).kept.length, b, 'か国');
      case 'lost': return mk('前の記録にあり、残っていない国の数', turnover(h, a, b).lost.length, b, 'か国');
      case 'fresh': return mk('間に成り立ち、残る国の数', turnover(h, a, b).fresh.length, b, 'か国');
      case 'brief': return mk('間に成り立ち、残っていない国の数', turnover(h, a, b).brief.length, b, 'か国');
      case 'came': { const t = turnover(h, a, b); return mk('間に成り立った国の数', t.fresh.length + t.brief.length, b, 'か国'); }
      case 'seats': return mk('間に滅びた国の数', seatsOf(h, a, b).length, b, 'か国');
      case 'seatCapital': return mk('首都だった州が別の国の首都の国の数', seat('capital'), b, 'か国');
      case 'seatMajor': return mk('首都だった州が人口の多い州の国の数', seat('major'), b, 'か国');
      case 'seatRest': return mk('首都だった州がそのどちらでもない国の数', seat('rest'), b, 'か国');
      case 'seatUnknown': return mk('首都が記録から分からない国の数', seat('unknown'), b, 'か国');
    }
  }
  const year = pair[0];
  if (head === 'year') return mk('年', year, year, '年');
  const s = snapshotAt(h, year), all = sum(s.population);
  switch (head) {
    case 'pop': return mk('世界の人の人口', all, year, '人');
    case 'states': return mk('国の数', s.capital.filter((c) => c >= 0).length, year, 'か国');
    case 'ruled': return mk('国の領内に住む人の割合', share(popWhere(s, (i) => s.owner[i] >= 0), all), year, undefined);
    case 'polity': return mk('世界の人口に占める国の割合', share(popWhere(s, (i) => s.owner[i] === Number(which)), all), year, undefined, `polity:${which}`);
    case 'land': return mk('世界の人口に占める大陸の割合', which === 'all' ? shownLand(h, year, 'all') / 100 : landShareOf(h, year, which), year, undefined, `land:${which}`);
    case 'minRealm': return mk('人口の順位を見る国の州の数の下限', NC.minRealm, year, '州');
    case 'topRank': return mk('人口の多い州とみなす順位', NC.top, year, '位');
    case 'rank': return mk('持ち主の国の中での人口の順位', rankIn(s, Number(which)), year, '位', `province:${which}`);
    case 'faith': return mk('世界の人口に占める宗教の割合', share(popWhere(s, (i) => s.religion[i] === Number(which)), all), year, undefined, `religion:${which}`);
  }
  throw new Error(`計算値の ID が分からない: ${id}`);
}

const FIRST_NAME: Partial<Record<string, string>> = {
  agriculture: '農耕の始まり', found: '国の成立', war: '戦争', religion: '宗教の成立', civilwar: '内戦', discover: '外洋の到達', deplete: '魔石鉱山の枯渇',
};
/** 「種類の最初の記録」の種類の鍵（対象の種類でなければ null） */
export function firstKey(e: HistEvent): string | null {
  const k = e.kind === 'voyage' ? e.voyage?.stage ?? '' : e.kind === 'religion' && e.about?.variant ? '' : e.kind;
  return FIRST_NAME[k] ? k : null;
}
/** 名前の参照 → 名前（記録から作り直す） */
export function bookName(h: History, ref: string): string | null {
  const [t, v] = ref.split(':'), [n, y] = v.split('@').map(Number), of = (id: number | undefined, year: number) => (id !== undefined && h.polities[id] ? polityLabel(h, id, year) : null);
  const title = (e: HistEvent) => eventPolityText(h, e, 'title', eventFaithText(h, e, 'title').text).text;
  switch (t) {
    // 同じ名前の宗教と国は、出来事の年までに成り立っていたものと区別できる名前にする（faithNames.ts・polityNames.ts）
    case 'title': return h.events[n] ? title(h.events[n]) : null;
    // 章の名前用: 分裂の出来事は、題の括弧（分立した国の一覧）を除いた形
    case 'short': { const e = h.events[n]; return e?.split ? `${of(e.split.from, e.year)}の${e.kind === 'collapse' ? '中央崩壊' : '内戦'}` : e ? title(e) : null; }
    case 'winner': return of(h.events[n]?.outcome?.winner, h.events[n]?.year);
    case 'loser': return of(h.events[n]?.outcome?.loser, h.events[n]?.year);
    // 国と州は、表示する記録の年を @ の後に持つ
    case 'polity': return of(n, y);
    case 'place': return h.map.provinces[n] ? placeLabel(h, n, y) : null;
    case 'land': { const x = continents(h)[n]; return x ? `大陸${n + 1}（${placeCoords(h, x.province)}）` : null; }
    case 'polityKind': return h.polities[n] ? KIND_NAME[h.polities[n].kind] : null;
    case 'religionKind': return h.religions[n] ? RELIGION_KIND[h.religions[n].kind] : null;
    case 'first': return h.events[n] ? FIRST_NAME[firstKey(h.events[n]) ?? ''] ?? null : null;
  }
  return null;
}

/** 主張検査を通った段の文を、出来事の年の宗教と国の識別子つきにする */
export const bookEvidence = (h: History, k: number, computed: readonly string[]): string[] => computed.map((t) => { const e = h.events[k], j = e.chain.indexOf(t); return j < 0 ? t : eventPolityText(h, e, j, eventFaithText(h, e, j).text).text; });

type Part = string | { fact: string; form: QuantityForm; digits: number } | { ref: string };
const N = (fact: string, form: QuantityForm = 'int', digits = 0): Part => ({ fact, form, digits });
const Y = (year: number) => N(`year@${year}`);
const R = (ref: string): Part => ({ ref });
function compose(h: History, parts: readonly Part[]): BookText {
  const out: BookText = { text: '', quantities: [], names: [] };
  for (const p of parts) {
    if (typeof p === 'string') { out.text += p; continue; }
    const at = out.text.length;
    if ('ref' in p) {
      const label = bookName(h, p.ref);
      if (label === null) throw new Error(`名前の参照が分からない: ${p.ref}`);
      out.names.push({ at, label, ref: p.ref });
      out.text += label;
    } else {
      const f = bookFact(h, p.fact), t = q(f, p.form, p.digits);
      out.quantities.push(toClaimQuantity({ ...t, at }, f));
      out.text += t.display;
    }
  }
  return out;
}

// ------------------------------------------------------------------ 時代の分け方
export interface TurnCandidate { event: number; year: number; basis: 'first' | 'scale'; share: number }
/** 転換点の候補（until 年まで）: 種類の最初の記録（宗教・外洋の到達）と、規模のある出来事（規模 0 は除く。閾値は pickBoundaries で当てる） */
export function turnCandidates(h: History, until: number): TurnCandidate[] {
  const out: TurnCandidate[] = [], seen = new Set<string>(), world = new Map<number, number>();
  h.events.forEach((e, k) => {
    if (e.year > until) return;
    const key = firstKey(e), ps = movedProvinces(e);
    let sh = 0;
    if (ps.length) {
      const s = snapshotAt(h, e.year);
      if (!world.has(e.year)) world.set(e.year, sum(s.population));
      sh = share(ps.reduce((a, i) => a + s.population[i], 0), world.get(e.year)!);
    }
    const first = key !== null && !seen.has(key);
    if (key) seen.add(key);
    if (first && (key === 'religion' || key === 'discover')) out.push({ event: k, year: e.year, basis: 'first', share: sh });
    else if (sh > 0) out.push({ event: k, year: e.year, basis: 'scale', share: sh });
  });
  return out;
}
/** 式 (2): 境目を年の順に返す */
export function pickBoundaries(cands: readonly TurnCandidate[], until: number, p: Pick<BookParams, 'gap' | 'share'> = TB): TurnCandidate[] {
  const first = cands.filter((c) => c.basis === 'first').sort((a, b) => a.year - b.year || a.event - b.event);
  const scale = cands.filter((c) => c.basis === 'scale' && c.share >= p.share).sort((a, b) => b.share - a.share || a.event - b.event);
  const out: TurnCandidate[] = [];
  for (const c of [...first, ...scale]) if ([0, until, ...out.map((x) => x.year)].every((y) => Math.abs(c.year - y) >= p.gap)) out.push(c);
  return out.sort((a, b) => a.year - b.year);
}

// ------------------------------------------------------------------ 章の出来事
/** 出来事の分野。null = 本文に載せない（併合・滅亡は同じ年の戦争の文に、首都の改宗と遷都は件数が多いので載せない） */
export function themeOf(e: HistEvent): BookTheme | null {
  switch (e.kind) {
    case 'found': case 'war': return 'wars';
    case 'annex': return e.outcome?.how === 'submit' ? 'wars' : null;
    case 'secession': case 'civilwar': case 'collapse': return 'splits';
    case 'religion': case 'culture': return 'faith';
    case 'convert': return e.about?.variant === 'stateFaith' ? 'faith' : null;
    case 'agriculture': case 'voyage': case 'deplete': case 'decline': case 'famine': case 'eruption': case 'epidemic': return 'life';
    default: return null;
  }
}
/** 載せる順の基準: かかわる人口 / 世界の人口。宗教と民族は章の終わり、ほかは出来事の年の記録で測る */
export function entryWeight(h: History, e: HistEvent, to: number): number {
  const late = e.kind === 'religion' || e.kind === 'culture', s = snapshotAt(h, late ? to : e.year), ps = movedProvinces(e);
  const held = (p: number | undefined) => popWhere(s, (i) => p !== undefined && s.owner[i] === p);
  const v = ps.length && e.kind !== 'voyage' ? ps.reduce((a, i) => a + s.population[i], 0)
    : e.kind === 'eruption' ? (eruptionOf(h, e) ? bookFact(h, `coldShare@ev:${h.events.indexOf(e)}`).value : 0) * sum(s.population)
    // 流行した州に住んでいた人（減った人口 ÷ 減った割合）
    : e.kind === 'epidemic' ? (epidemicOf(h, e) ? bookFact(h, `plagueLost@ev:${h.events.indexOf(e)}`).value / bookFact(h, `plagueHere@ev:${h.events.indexOf(e)}`).value : 0)
    : e.kind === 'religion' ? popWhere(s, (i) => s.religion[i] === e.about?.religion)
    : e.kind === 'culture' ? popWhere(s, (i) => s.culture[i] === e.about?.culture)
    : e.kind === 'convert' || e.kind === 'decline' || e.kind === 'famine' ? held(e.polities[0])
    : e.voyage && e.voyage.stage !== 'drift' && h.landGroup ? popWhere(s, (i) => h.landGroup![i] === h.landGroup![e.voyage!.to])
    : e.kind === 'war' ? 0 : s.population[e.province] ?? 0;
  return share(v, sum(s.population));
}
/** 戦争に負けた国が、その年の記録に残っていない */
const loserGone = (h: History, e: HistEvent) => !!e.outcome && snapshotAt(h, e.year).capital[e.outcome.loser] < 0;

function entryParts(h: History, k: number, to: number, first: boolean): Part[] {
  const e = h.events[k], ev = `ev:${k}`, n = movedProvinces(e).length;
  const parts: Part[] = [Y(e.year), '年 — ', R(`title:${k}`)];
  const size: Part[] = [N(`moved@${ev}`), '州（人口', N(`movedPop@${ev}`, 'pop'), '人、世界の', N(`movedShare@${ev}`, 'pct', 1), '）'];
  if (e.kind === 'war' && e.outcome) {
    parts.push('。', R(`winner:${k}`), 'が勝ち、', ...(n ? [...size, 'を得た。'] : ['持ち主の変わった州はない。']));
    if (loserGone(h, e)) parts.push(R(`loser:${k}`), 'はこの年に国としての領土を失った。');
  } else if (e.kind === 'annex') parts.push('。', ...size, 'が', R(`winner:${k}`), 'に移った。');
  else if (n && (e.kind === 'secession' || e.split)) parts.push('。分かれたのは', ...size, '。');
  else if (e.kind === 'religion' && !e.about?.variant && e.about?.religion !== undefined) {
    parts.push('。種類は', R(`religionKind:${e.about.religion}`), '。', Y(to), '年に、この宗教が代表の州に住む人は世界の', N(`faith@${to}/${e.about.religion}`, 'pct', 1), '。');
  } else if (e.kind === 'eruption') {
    parts.push('。陸の生育期の気温が、噴火の年に', N(`coolPeak@${ev}`, 'fixed', 1), '℃下がり、冷え込みは', N(`coolYears@${ev}`), '年続いた。収容力の低下が凶作の強さを超えた州は', N(`coldHard@${ev}`), '（世界の人口の', N(`coldShare@${ev}`, 'pct', 1), 'が住む）。');
  } else if (e.kind === 'epidemic') {
    parts.push('。', N(`plagueStart@${ev}`), '年に始まり、', N(`plagueHits@${ev}`), '州で流行した。減った人口は', N(`plagueLost@${ev}`, 'pop'), '人（始まる前の世界の人口の', N(`plagueShare@${ev}`, 'pct', 1), '）。');
  } else parts.push('。');
  if (first) parts.push('この歴史の記録で最初の', R(`first:${k}`), '。');
  if (e.decision) parts.push('この分岐は選択で決まった。');
  return parts;
}

/** 章の表: 章の間の人口の割合の平均が大きい国。割合は、章の初め・最大の年・章の終わり */
function chapterStates(h: History, from: number, to: number, count: number): BookState[] {
  const n = h.polities.length, total = new Float64Array(n), best = new Float64Array(n), when = new Int32Array(n).fill(from);
  for (let y = from; y <= to; y += HISTORY_STEP) {
    const s = snapshotAt(h, y), all = sum(s.population), held = new Float64Array(n);
    for (let i = 0; i < s.owner.length; i++) if (s.owner[i] >= 0) held[s.owner[i]] += s.population[i];
    for (let id = 0; id < n; id++) { const v = share(held[id], all); total[id] += v; if (v > best[id]) { best[id] = v; when[id] = y; } }
  }
  return [...total.keys()].filter((id) => total[id] > 0).sort((a, b) => total[b] - total[a] || a - b).slice(0, count).map((id) => {
    const p = h.polities[id], pct = (y: number) => N(`polity@${y}/${id}`, 'pct', 1);
    return {
      polity: id, peak: when[id], name: compose(h, [R(`polity:${id}@${to}`)]),
      cells: [[R(`polityKind:${id}`)], [Y(p.founded), '年'], p.fell !== null && p.fell <= to ? [Y(p.fell), '年'] : ['—'], [pct(from)], [pct(when[id]), '（', Y(when[id]), '年）'], [pct(to)]].map((x) => compose(h, x as Part[])),
    };
  });
}

/** 章の間で変わったもの（式 (5)） */
export function chapterChanges(h: History, before: number, to: number): BookChanges {
  const span = `${before}-${to}`, n = (key: string) => bookFact(h, `${key}@${span}`).value, F = (key: string) => N(`${key}@${span}`);
  const had = bookFact(h, `states@${before}`).value, has = bookFact(h, `states@${to}`).value;
  const nations: Part[][] = [
    had ? [Y(before), '年の記録にあった', N(`states@${before}`), 'か国のうち、', Y(to), '年の記録にも残るのは', F('kept'), 'か国、残っていないのは', F('lost'), 'か国。'] : [Y(before), '年の記録に国はない。'],
    n('came') ? ['この章の間に成り立った', F('came'), 'か国のうち、', Y(to), '年の記録に残るのは', F('fresh'), 'か国、残っていないのは', F('brief'), 'か国。'] : ['この章の間に成り立った国はない。'],
    ...(has ? [['前からの', F('kept'), 'か国と、新しい', F('fresh'), 'か国を合わせて、', Y(to), '年の国は', N(`states@${to}`), 'か国。']] : []),
  ];
  const row = (land: number, name: Part, key: string) => ({ land, cells: [[name], [N(`land@${before}/${key}`, 'pct', 1)], [N(`land@${to}/${key}`, 'pct', 1)], [...(bookFact(h, `landDiff@${span}/${key}`).value > 0 ? ['+'] : []), N(`landDiff@${span}/${key}`, 'fixed', 1), 'ポイント']].map((x) => compose(h, x)) });
  const all = seatsOf(h, before, to), s = snapshotAt(h, to), live = all.filter((x) => x.fate === 'capital' || x.fate === 'major');
  // 例: 別の国の首都になっている州を先に、州の人口の多い順。同じ州は 1 度だけ
  const ranked = live.sort((a, b) => Number(b.fate === 'capital') - Number(a.fate === 'capital') || s.population[b.province] - s.population[a.province] || b.seen - a.seen || a.polity - b.polity);
  const shown = ranked.filter((x, k) => ranked.findIndex((z) => z.province === x.province) === k).slice(0, TB_CHANGE.examples);
  return {
    before, to, nations: nations.map((x) => compose(h, x)),
    lands: [...continents(h).map((_, k) => row(k, R(`land:${k}`), String(k))), row(-1, 'そのほかの陸地', 'rest'), row(-2, '合計', 'all')],
    seats: (all.length ? [
      ['この章の間に滅びた', F('seats'), 'か国の首都だった州は、', Y(to), '年の記録で、', F('seatCapital'), 'か国の分が別の国の首都の州、', F('seatMajor'), 'か国の分が、首都ではないが、', N(`minRealm@${to}`), '州以上の国の中で人口が', N(`topRank@${to}`), '位までの州、', F('seatRest'), 'か国の分がそのどちらでもない。'],
      ...(n('seatUnknown') ? [['残る', F('seatUnknown'), 'か国は、首都が記録から分からない。']] : []),
      ...(live.length ? [] : [['受け継ぎに当たる例はない。']]),
    ] : [['この章の間に滅びた国はない。']]).map((x) => compose(h, x)),
    examples: shown.map((x) => ({
      polity: x.polity, province: x.province, holder: x.holder,
      ...compose(h, [R(`polity:${x.polity}@${h.polities[x.polity].fell}`), 'は', Y(h.polities[x.polity].fell!), '年に滅びた。', Y(x.seen), '年の記録で首都だった州は、', R(`place:${x.province}@${to}`), '。', Y(to), '年の記録では、', R(`polity:${x.holder}@${to}`),
        ...(x.fate === 'capital' ? ['の首都の州。'] : ['の領内で人口が', N(`rank@${to}/${x.province}`), '位の州で、首都は別の州。'])]),
    })),
    moreExamples: live.length - shown.length,
  };
}

/** 出来事を地図で見るときの行き先: その年・州・国（その年の記録に残る国。勝った国を先に）と、国家・民族・宗教のどの地図か */
export interface BookPlace { year: number; province: number; polity: number | null; mode: 'nation' | 'culture' | 'religion' }
export function entryPlace(h: History, k: number): BookPlace {
  const e = h.events[k], s = snapshotAt(h, e.year), mode = e.kind === 'religion' ? 'religion' : e.kind === 'culture' ? 'culture' : 'nation';
  const polity = mode === 'nation' ? [e.outcome?.winner ?? -1, ...e.polities].find((id) => aliveIn(s, id)) ?? null : null;
  return { year: e.year, province: e.province, polity, mode };
}
/** 国を地図で見るときの行き先: 章の終わりに残っていればその年、なければ割合が最大だった年の、首都の州 */
export function statePlace(h: History, x: BookState, to: number): BookPlace {
  const year = aliveIn(snapshotAt(h, to), x.polity) ? to : x.peak;
  return { year, province: snapshotAt(h, year).capital[x.polity], polity: x.polity, mode: 'nation' };
}
/** 州の番号と位置（出来事に添える） */
export const placeMark = (h: History, p: number): string => `州 #${p}・${placeCoords(h, p)}`;

/** 教科書の形の記録。until 年より後の記録は使わない */
export function buildTextbook(h: History, untilYear: number, p: BookParams = TB): Textbook {
  const until = snapshotAt(h, untilYear).year, cands = turnCandidates(h, until);
  const cuts = pickBoundaries(cands, until, p);
  const variants = BOOK_VARIANTS.map((v) => pickBoundaries(cands, until, v.p));
  const counts = [cuts, ...variants].map((x) => x.length + 1);
  const records = new Map<number, VerifiedEventRecord>(), rejected: Textbook['rejected'] = [];
  /** 主張検査を通った出来事だけ true。通らなければ理由を控える */
  const passes = (k: number) => {
    if (records.has(k)) return true;
    if (rejected.some((x) => x.event === k)) return false;
    const r = verifyEventRecord(h, k), why = r.titleProblem ?? r.unverified[0]?.reason;
    if (why) { rejected.push({ event: k, reason: why }); return false; }
    records.set(k, r);
    return true;
  };
  const firsts = new Set<number>(), seen = new Set<string>();
  h.events.forEach((e, k) => { const key = firstKey(e); if (key && e.year <= until && !seen.has(key)) { seen.add(key); firsts.add(k); } });
  const starts: (TurnCandidate | null)[] = [null, ...cuts];
  const chapters = starts.map((b, c): BookChapter => {
    const from = b?.year ?? 0, to = c + 1 < starts.length ? starts[c + 1]!.year - HISTORY_STEP : until, next = starts[c + 1] ?? null;
    const themes: Record<BookTheme, BookEntry[]> = { wars: [], splits: [], faith: [], life: [] }, omitted = { wars: 0, splits: 0, faith: 0, life: 0 };
    const pool: Record<BookTheme, { k: number; w: number; must: boolean }[]> = { wars: [], splits: [], faith: [], life: [] };
    h.events.forEach((e, k) => {
      const t = themeOf(e);
      if (t && e.year >= from && e.year <= to) pool[t].push({ k, w: entryWeight(h, e, to), must: firsts.has(k) || b?.event === k });
    });
    for (const t of THEMES) {
      const ranked = pool[t].sort((x, y) => Number(y.must) - Number(x.must) || y.w - x.w || x.k - y.k), taken: typeof ranked = [];
      for (const x of ranked) {
        if (!x.must && taken.length >= p.perTheme) break;
        if (passes(x.k)) taken.push(x);
      }
      omitted[t] = ranked.length - taken.length;
      themes[t] = taken.sort((x, y) => x.k - y.k).map((x) => ({ ...compose(h, entryParts(h, x.k, to, firsts.has(x.k))), event: x.k, year: h.events[x.k].year, weight: x.w, evidence: bookEvidence(h, x.k, records.get(x.k)!.computed) }));
    }
    // 境目の出来事が検査を通らないときは、題を章の名前に使わない
    const named = (x: TurnCandidate | null) => (x && passes(x.event) ? R(`short:${x.event}`) : null);
    const head = named(b), tail = named(next);
    const before = Math.max(0, from - (b ? HISTORY_STEP : 0)), span = `${from}-${to}`;
    return {
      number: c + 1, from, to,
      boundary: b && { event: b.event, year: b.year, basis: b.basis, share: b.share, kept: variants.filter((v) => v.some((x) => x.event === b.event)).length },
      title: compose(h, [...(head ? ['「', head, '」から'] : ['記録の始まりから']), ...(tail ? ['「', tail, '」の前まで'] : [Y(to), '年まで'])]),
      overview: [
        compose(h, [Y(before), '年の記録で、世界の人間の人口は', N(`pop@${before}`, 'pop'), '人、国は', N(`states@${before}`), 'か国だった。']),
        compose(h, [Y(to), '年には、人間の人口は', N(`pop@${to}`, 'pop'), '人、国は', N(`states@${to}`), 'か国になった。国の領内に住む人は世界の人間の人口の', N(`ruled@${to}`, 'pct'), '。']),
        compose(h, ['この章の間に', N(`born@${span}`), 'か国が成り立ち、', N(`fell@${span}`), 'か国が滅びた。戦争の記録は', N(`wars@${span}`), '件。']),
      ],
      changes: chapterChanges(h, before, to), themes, omitted, states: chapterStates(h, from, to, p.states),
    };
  });
  return { until, chapters, chapterRange: [Math.min(...counts), Math.max(...counts)], rejected: rejected.sort((a, b) => a.event - b.event), notes: [...BOOK_NOTES], lands: continents(h) };
}

// ------------------------------------------------------------------ 本文の照合
/** 本文の文の骨組み（数 = {数}、記録の名前 = {名}）。ここにない骨組みの文は通さない（追加は手で行う） */
const SIZE = '{数}州（人口{数}人、世界の{数}）';
const ENTRY_BODY = [
  '。', `。{名}が勝ち、${SIZE}を得た。`, `。{名}が勝ち、${SIZE}を得た。{名}はこの年に国としての領土を失った。`, '。{名}が勝ち、持ち主の変わった州はない。', '。{名}が勝ち、持ち主の変わった州はない。{名}はこの年に国としての領土を失った。',
  `。${SIZE}が{名}に移った。`, `。分かれたのは${SIZE}。`, '。種類は{名}。{数}年に、この宗教が代表の州に住む人は世界の{数}。',
  '。陸の生育期の気温が、噴火の年に{数}℃下がり、冷え込みは{数}年続いた。収容力の低下が凶作の強さを超えた州は{数}（世界の人口の{数}が住む）。',
  '。{数}年に始まり、{数}州で流行した。減った人口は{数}人（始まる前の世界の人口の{数}）。',
];
export const BOOK_TEMPLATES: ReadonlySet<string> = new Set([
  ...ENTRY_BODY.flatMap((b) => ['', 'この歴史の記録で最初の{名}。'].flatMap((f) => ['', 'この分岐は選択で決まった。'].map((d) => `{数}年 — {名}${b}${f}${d}`))),
  '{数}年の記録で、世界の人間の人口は{数}人、国は{数}か国だった。', '{数}年には、人間の人口は{数}人、国は{数}か国になった。国の領内に住む人は世界の人間の人口の{数}。',
  'この章の間に{数}か国が成り立ち、{数}か国が滅びた。戦争の記録は{数}件。',
  '記録の始まりから「{名}」の前まで', '記録の始まりから{数}年まで', '「{名}」から「{名}」の前まで', '「{名}」から{数}年まで',
  '{数}年の記録にあった{数}か国のうち、{数}年の記録にも残るのは{数}か国、残っていないのは{数}か国。', '{数}年の記録に国はない。',
  'この章の間に成り立った{数}か国のうち、{数}年の記録に残るのは{数}か国、残っていないのは{数}か国。', 'この章の間に成り立った国はない。', '前からの{数}か国と、新しい{数}か国を合わせて、{数}年の国は{数}か国。',
  'そのほかの陸地', '合計', '{数}ポイント', '+{数}ポイント',
  'この章の間に滅びた{数}か国の首都だった州は、{数}年の記録で、{数}か国の分が別の国の首都の州、{数}か国の分が、首都ではないが、{数}州以上の国の中で人口が{数}位までの州、{数}か国の分がそのどちらでもない。',
  '残る{数}か国は、首都が記録から分からない。', '受け継ぎに当たる例はない。', 'この章の間に滅びた国はない。',
  '{名}は{数}年に滅びた。{数}年の記録で首都だった州は、{名}。{数}年の記録では、{名}の首都の州。', '{名}は{数}年に滅びた。{数}年の記録で首都だった州は、{名}。{数}年の記録では、{名}の領内で人口が{数}位の州で、首都は別の州。',
  '{名}', '{数}年', '{数}', '{数}（{数}年）', '—',
]);
export function bookSkeleton(t: BookText): string {
  const slots = [...t.quantities.map((x) => ({ at: x.at, n: x.display.length, tag: '{数}' })), ...t.names.map((x) => ({ at: x.at, n: x.label.length, tag: '{名}' }))].sort((a, b) => b.at - a.at);
  return slots.reduce((s, x) => s.slice(0, x.at) + x.tag + s.slice(x.at + x.n), t.text);
}
/** 1 つの文を照合する: 骨組み・数の根拠・名前・未計算の語と因果と解釈の語 */
export function checkBookText(h: History, t: BookText): string[] {
  const out: string[] = [], sk = bookSkeleton(t);
  if (!BOOK_TEMPLATES.has(sk)) out.push(`一覧にない文: ${sk}`);
  const facts = new Map(t.quantities.map((x) => [x.factId, bookFact(h, x.factId)]));
  // 題の中の数（緯度など）は題の照合で確かめるので、名前を伏せてから、数がすべて根拠を持つかを見る
  let masked = t.text;
  for (const x of t.names) {
    if (t.text.slice(x.at, x.at + x.label.length) !== x.label || bookName(h, x.ref) !== x.label) out.push(`名前が記録と違う: ${x.label}（${x.ref}）`);
    masked = masked.slice(0, x.at) + '＿'.repeat(x.label.length) + masked.slice(x.at + x.label.length);
  }
  out.push(...auditClaimQuantities({ text: masked, deps: [...facts.keys()], quantities: t.quantities }, facts));
  // 記録の名前（動機・題）の中の語は、出来事の照合（verifyEventRecord）が見る
  for (const re of [CAUSAL_TERMS, INTERPRETIVE_TERMS]) { const m = masked.match(re); if (m) out.push(`因果か解釈の語: ${m[0]}`); }
  // 噴火・疫病の語は、その記録に結べる出来事の題か、その計算値を引いた文だけ（次の作業 52・53 周目）
  const own = (of: (e: HistEvent) => unknown) => t.names.some((x) => { const m = /^(?:title|short):(\d+)$/.exec(x.ref); return !!m && !!of(h.events[Number(m[1])]); });
  const un = t.text.match(UNMODELED_RECORD_TERMS) ?? (own((e) => eruptionOf(h, e)) ? null : t.text.match(ERUPTION_TERMS)) ?? (own((e) => epidemicOf(h, e)) ? null : t.text.match(EPIDEMIC_TERMS));
  if (un) out.push(`計算していない語: ${un[0]}`);
  return out;
}
/** 章の間で変わったものの文（書き出す順） */
export const changeTexts = (x: BookChanges): BookText[] => [...x.nations, ...x.lands.flatMap((r) => r.cells), ...x.seats, ...x.examples];
/** 本文のすべての文（書き出しの照合に使う） */
export function bookTexts(b: Textbook): BookText[] {
  return b.chapters.flatMap((c) => [c.title, ...c.overview, ...changeTexts(c.changes), ...THEMES.flatMap((t) => c.themes[t]), ...c.states.flatMap((s) => [s.name, ...s.cells])]);
}
/** 教科書全体の照合。問題の一覧を返す（空なら、本文は検査を通った主張と計算値だけ） */
export function checkTextbook(h: History, b: Textbook): string[] {
  const out = bookTexts(b).flatMap((t) => checkBookText(h, t).map((x) => `${t.text.slice(0, 40)}: ${x}`));
  const early = (k: number) => { const key = firstKey(h.events[k]); return key !== null && !h.events.slice(0, k).some((e) => firstKey(e) === key); };
  b.chapters.forEach((c, n) => {
    if (c.from !== (n ? b.chapters[n - 1].to + HISTORY_STEP : 0) || c.to < c.from) out.push(`第${c.number}章の年がつながらない`);
    // 章の間で変わったもの: 比べる年が前の章の終わりで、記録から作り直したものと同じ。国の数の収支が、章のはじめの文の数と合う
    const x = c.changes, before = n ? b.chapters[n - 1].to : 0, num = (id: string) => bookFact(h, id).value, span = `${before}-${c.to}`;
    if (x.before !== before || x.to !== c.to || JSON.stringify(x) !== JSON.stringify(chapterChanges(h, before, c.to))) out.push(`第${c.number}章の変わったものが記録と違う`);
    if (num(`kept@${span}`) + num(`lost@${span}`) !== num(`states@${before}`) || num(`kept@${span}`) + num(`fresh@${span}`) !== num(`states@${c.to}`) || num(`came@${span}`) !== num(`born@${c.from}-${c.to}`) || num(`lost@${span}`) + num(`brief@${span}`) !== num(`fell@${c.from}-${c.to}`)
      || num(`seats@${span}`) !== num(`fell@${c.from}-${c.to}`)) out.push(`第${c.number}章の国の数の収支が合わない`);
    if (c.boundary && c.boundary.year !== c.from) out.push(`第${c.number}章の境目の年が違う`);
    for (const x of [c.title, ...THEMES.flatMap((t) => c.themes[t])]) for (const m of x.names) if (/^(title|short):/.test(m.ref) && verifyEventRecord(h, Number(m.ref.split(':')[1])).titleProblem) out.push(`検査を通らない題: ${m.label}`);
    for (const t of THEMES) for (const x of c.themes[t]) {
      const e = h.events[x.event], r = verifyEventRecord(h, x.event), at = `${x.year}年 ${e.title}`;
      if (r.unverified.length || x.evidence.join('\n') !== bookEvidence(h, x.event, r.computed).join('\n')) out.push(`${at}: 根拠の段が検査の結果と違う`);
      if (x.names[0]?.ref !== `title:${x.event}` || x.year !== e.year || x.quantities[0]?.factId !== `year@${e.year}` || e.year < c.from || e.year > c.to || e.year > b.until) out.push(`${at}: 年か題が出来事と違う`);
      if (x.names.some((m) => !m.ref.startsWith('religionKind:') && m.ref.split(':')[1] !== String(x.event)) || x.quantities.some((y) => y.factId.includes('@ev:') && !y.factId.endsWith(`@ev:${x.event}`))) out.push(`${at}: 別の出来事の記録を使っている`);
      if (x.text.includes('最初の') !== early(x.event)) out.push(`${at}: 最初の記録かどうかが違う`);
      if (x.text.includes('領土を失った') !== (e.kind === 'war' && loserGone(h, e))) out.push(`${at}: 負けた国の領土の有無が違う`);
      if (x.text.includes('選択で決まった') !== !!e.decision) out.push(`${at}: 選択の記録と違う`);
    }
  });
  return out;
}
