// 次の作業 36 周目（docs/fix-report.md 次の作業 36 周目）: 貨幣と物価の目安の推定（読み取り関数）。表示・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない（goodsShare.ts の収支と、techSpread.ts の貨幣鋳造の到達の推定から読むだけ）。
// 値段の単位は人日（働き手 1 人の 1 日分の手間）。貨幣の額面は計算しない。貨幣の有無は値段の式に入れない（測り方の文だけを変える）。
//
// 式（年 y・国 a・代わりになる産物の組 G。人の分と、魔族だけが食べる分は別の組）:
//   (1) 手に入る量 = 国内の生産 − 輸出 + 輸入
//   (2) 運ぶ手間 [人日/単位] = Σ 輸入 (量 × 日数) × 1 単位の重さ / 運べる量 / 手に入る量      国内の運ぶ手間は数えない
//   (3) 過不足 m = clamp((必要な量 / 手に入る量)^e, 下限, 上限)                              余れば 1 未満、足りなければ 1 超
//   (4) 値段の目安 [人日/単位] = (作る手間 + 運ぶ手間) × m
//   (5) 倍率 = 値段の目安 / 作る手間。作る手間の仮置きが約分されるので、国の間・産物の間で比べるのはこちら
//   (6) 国の物価の水準 = Σ 必要な量 × 値段 / Σ 必要な量 × 作る手間     人が使う組のうち手に入る物だけ。1 = 全部を国内でちょうど作る国
//   手に入る量が 0 で必要がある組は、値段を付けず「手に入らない」とする
// 塩は作る手間の見積もりがなく、魔石は有限の蓄えで掘る手間の計算もないので、値段を付けない（売買の対価は歴史の計算の仮置きの値で、crystalBalance.ts が出す）。
import { snapshotAt, type History } from './history';
import { TECH_STATE_NAME, nationTech, type NationTechItem } from './techSpread';
import { specialtyName } from './specialties';
import { CRYSTAL_GOOD, GOOD_SPECS, GROUP_NAME, GS, MANA_POOL, SALT_GOODS, amountText, computeGoods, goodShare, goodsAt, num, reachOf, workOf, type GoodSpec, type GoodsParams, type GoodsPool, type GoodsYear } from './goodsShare';

/** 過不足の効き方 e・下限・上限（すべて仮置き。出典照合なし） */
export const PR = { elastic: 1, floor: 0.5, ceil: 3 } as const;
export type PriceParams = { [K in keyof typeof PR]: number };

export interface PriceInput { work: number; weight: number; made: number; exported: number; imported: number; need: number; /** Σ 輸入の量 × 日数 */ haulDays: number }
export interface PriceParts {
  supply: number;
  /** 作る手間・運ぶ手間 [人日/単位] */
  work: number;
  haul: number;
  /** 過不足の倍率（(3)） */
  tight: number;
  /** 値段の目安 [人日/単位] と倍率。手に入らなければ null */
  price: number | null;
  ratio: number | null;
}
/** (1)〜(5) の核 */
export function priceParts(x: PriceInput, p: PriceParams = PR, carry: number = GS.carry): PriceParts {
  const supply = Math.max(0, x.made - x.exported) + x.imported;
  if (!(supply > 0)) return { supply: 0, work: x.work, haul: 0, tight: 1, price: null, ratio: null };
  const haul = x.haulDays * x.weight / carry / supply, tight = Math.min(p.ceil, Math.max(p.floor, (x.need / supply) ** p.elastic)), price = (x.work + haul) * tight;
  return { supply, work: x.work, haul, tight, price, ratio: price / x.work };
}
export interface PoolPrice extends PriceParts { key: string; need: number; made: number; exported: number; imported: number; left: number; short: number }

/** 国（nations の位置 a）の組の値段 */
export function poolPrice(q: GoodsPool, a: number, g: GoodsParams = GS, p: PriceParams = PR): PoolPrice {
  let haulDays = 0;
  for (const s of q.sales) if (s.to === a) haulDays += s.amount * s.days;
  const x = { made: q.made[a], exported: q.exported[a], imported: q.imported[a], need: q.need[a] };
  return { key: q.key, ...x, left: q.left[a], short: q.short[a], ...priceParts({ ...x, haulDays, work: workOf(q.goods[0], g), weight: q.goods[0].weight ?? 1 }, p, g.carry) };
}
/** 人が使う組か（魔族だけの分を除く） */
export const isHumanPool = (q: Pick<GoodsPool, 'key' | 'goods'>) => !q.key.endsWith(MANA_POOL) && q.goods[0].who !== 'demon';

export interface NationPrice {
  pools: Map<string, PoolPrice>;
  /** (6) と、その内訳: 運ぶ手間だけを入れた水準（過不足を 1 とした値） */
  level: number | null;
  haulLevel: number | null;
  /** 人が使う組の必要（手間で量った分）のうち、手に入らない組の割合 */
  absentShare: number;
}
export function nationPriceOf(gy: GoodsYear, a: number, g: GoodsParams = GS, p: PriceParams = PR): NationPrice {
  const pools = new Map(gy.pools.map((q) => [q.key, poolPrice(q, a, g, p)]));
  let base = 0, paid = 0, moved = 0, absent = 0;
  for (const q of gy.pools) if (isHumanPool(q)) {
    const x = pools.get(q.key)!, w = x.need * x.work;
    if (x.price === null) { absent += w; continue; }
    base += w; paid += x.need * x.price; moved += x.need * (x.work + x.haul);
  }
  return { pools, level: base > 0 ? paid / base : null, haulLevel: base > 0 ? moved / base : null, absentShare: base + absent > 0 ? absent / (base + absent) : 0 };
}

/** 国 id の年 y の値段と物価。その年に国がなければ null */
export function nationPrices(h: History, id: number, year: number): NationPrice | null {
  const gy = goodsAt(h, year), a = gy.nations.indexOf(id);
  return a < 0 ? null : nationPriceOf(gy, a);
}

/** 高い・安いの境目（倍率。仮置き） */
export const PRICE_HIGH = 1.25;
export const PRICE_LOW = 0.8;
export type PriceGrade = 'high' | 'near' | 'low' | 'absent' | 'none';
export const gradeOf = (x: Pick<PoolPrice, 'ratio' | 'need'>): PriceGrade => (x.ratio === null ? (x.need > 0 ? 'absent' : 'none') : x.ratio >= PRICE_HIGH ? 'high' : x.ratio <= PRICE_LOW ? 'low' : 'near');
/** 区分の名前。係数しだいで区分が変わる国・産物が多い（docs/fix-report.md 次の作業 36 周目）ので、言い切らない */
export const PRICE_GRADE_NAME: Record<PriceGrade, string> = { high: '作る手間より高めの可能性', near: '作る手間に近い可能性', low: '作る手間より安めの可能性', absent: '手に入らず、値段が付かない', none: '必要も生産もない' };

/** 感度の確認: 仮置きの係数を 1 つずつ半分・2 倍にする（穀物は必要な量と生産が同じ比で動くので、必要量と手間は穀物以外を動かす）。最後は、買い手のない余りを作らないとみなす場合（余っても安くならない） */
export const PRICE_VARIANTS: readonly { name: string; g: GoodsParams; specs: readonly GoodSpec[]; p: PriceParams }[] = [...[0.5, 2].flatMap((f) => {
  const specs = (k: 'need' | 'out') => GOOD_SPECS.map((x) => (x.group === 'staple' ? x : { ...x, [k]: x[k] * f })), at = f === 2 ? '2 倍' : '半分';
  return [
    { name: `必要な量が${at}`, g: GS, specs: specs('need'), p: PR },
    { name: `1 人が作る量が${at}`, g: GS, specs: specs('out'), p: PR },
    { name: `運べる量が${at}`, g: { ...GS, carry: GS.carry * f }, specs: GOOD_SPECS, p: PR },
    { name: `使える土地が${at}`, g: { ...GS, field: GS.field * f, range: Math.min(1, GS.range * f) }, specs: GOOD_SPECS, p: PR },
    { name: `農村の使う量が${at}`, g: { ...GS, comfort: GS.comfort * f, luxury: GS.luxury * f }, specs: GOOD_SPECS, p: PR },
    { name: `過不足の効き方が${at}`, g: GS, specs: GOOD_SPECS, p: { ...PR, elastic: PR.elastic * f } },
    { name: `過不足の上限と下限の幅が${at}`, g: GS, specs: GOOD_SPECS, p: { ...PR, floor: PR.floor ** f, ceil: PR.ceil ** f } },
  ];
}), { name: '買い手のない余りを作らない', g: GS, specs: GOOD_SPECS, p: { ...PR, floor: 1 } }];
/** 係数を振ったときの範囲。lost = 手に入らなくなる（または手に入るようになる）振り方がある */
export interface PriceRange { lo: number; hi: number; lost: boolean }
export interface NationPriceRange { level: PriceRange | null; pools: Map<string, PriceRange> }
const rangeCache = new WeakMap<History, Map<number, Map<number, NationPriceRange>>>();
/** 全部の国の範囲。10 通り解き直す（余りと過不足だけの場合は解き直さない）ので、小窓を開いたときだけ呼ぶ（控えを使う） */
export function priceRanges(h: History, year: number): Map<number, NationPriceRange> {
  const gy = goodsAt(h, year);
  let m = rangeCache.get(h);
  if (!m) { m = new Map(); rangeCache.set(h, m); }
  const hit = m.get(gy.year);
  if (hit) return hit;
  const runs = [{ y: gy, g: GS as GoodsParams, p: PR as PriceParams }, ...PRICE_VARIANTS.map((v) => ({ y: v.g === GS && v.specs === GOOD_SPECS ? gy : computeGoods(h, gy.year, v.g, v.specs, gy.reach), g: v.g, p: v.p }))];
  const range = (xs: (number | null)[]): PriceRange => { const v = xs.filter((x): x is number => x !== null); return { lo: Math.min(...v), hi: Math.max(...v), lost: v.length < xs.length }; };
  const out = new Map(gy.nations.map((id, a): [number, NationPriceRange] => {
    const all = runs.map((r) => nationPriceOf(r.y, a, r.g, r.p));
    return [id, { level: all.some((x) => x.level !== null) ? range(all.map((x) => x.level)) : null, pools: new Map(gy.pools.map((q) => [q.key, range(all.map((x) => x.pools.get(q.key)!.ratio))])) }];
  }));
  m.set(gy.year, out);
  return out;
}

const times = (v: number) => v.toFixed(2);
/** 振っても区分（高め・近い・安め）が変わらないか。区分は倍率だけで決まり単調なので、両端を見ればよい */
export const gradeHolds = (x: PriceRange) => !x.lost && x.lo <= x.hi && gradeOf({ ratio: x.lo, need: 1 }) === gradeOf({ ratio: x.hi, need: 1 });
const SWEEP = '係数を 1 つずつ半分〜2 倍に振り、余りを作らない場合も入れる';
/** 範囲の読み方の文。向き（高い・安い）や区分が範囲の中で変わるなら、言い切らない */
export function rangeText(x: PriceRange, what: string): string {
  if (!(x.lo <= x.hi)) return `${SWEEP}と、どの場合も${what}は付かない`;
  const side = x.lo > 1.005 ? '1 倍より高いことは変わらない' : x.hi < 0.995 ? '1 倍より安いことは変わらない' : '1 倍より高いか安いかは、言い切れない';
  return `${SWEEP}と、${what}は ${times(x.lo)}〜${times(x.hi)} 倍。${side}。高め・近い・安めの区分は、${gradeHolds(x) ? '変わらない' : '係数しだいで変わる'}${x.lost ? '。手に入るかどうかも、係数しだいで変わる' : ''}`;
}

export const PR_NOTE = '値段と物価の目安は、仮置きの必要量と手間から推定した表示専用の値で、歴史の計算（富・交易・人口・戦争）には使っていない。貨幣の額面・相場・物価の動きを出来事として記録したものではない';
export const PR_LEFT_NOTE = '買い手のない余りを、推定上の生産のまま手に入る量に数えた。作る量を減らしていれば、これより高くなる';
export const PR_ASSUMPTIONS = `過不足の倍率は（必要な量 ÷ 手に入る量）の ${PR.elastic} 乗を ${PR.floor}〜${PR.ceil} 倍に収めた値。高めは ${PRICE_HIGH} 倍以上、安めは ${PRICE_LOW} 倍以下。運ぶ手間は 1 人 1 日に ${GS.carry} kg を 1 日の道のりだけ。国の中で運ぶ手間は数えない`;
export const PR_UNPRICED: Record<'salt' | 'crystal', string> = {
  salt: '塩は、量と運ぶ日数は計算済みだが、作る手間の見積もりがないので値段の目安を出さない',
  crystal: '魔石は、使えば減る有限の蓄えで、掘る手間の計算もないので値段の目安を出さない。国どうしの売買の対価は「魔石の収支」に出す',
};

/** 貨幣で測れるかの文（貨幣鋳造の到達は 34 周目の推定） */
export function coinText(c: NationTechItem): string {
  const pc = c.share > 0 && c.share < 0.01 ? '1% 未満' : `${(c.share * 100).toFixed(0)}%`;
  if (c.state === 'wide' || c.state === 'some') return `貨幣鋳造を使える州は人口の ${pc}（推定）。${c.state === 'wide' ? '貨幣で測れる国とみなせる' : '貨幣で測れるのは、その州の中だけとみなす'}が、額面は計算していないので、作る手間 [人日] で示す`;
  return `貨幣鋳造は${TECH_STATE_NAME[c.state]}（推定）。貨幣では測れないので、値段は、物どうしを換えるときの手間の目安として読む`;
}
const poolName = (q: Pick<GoodsPool, 'goods'>) => GROUP_NAME[q.goods[0].group] ?? specialtyName(q.goods[0].id);

/** 産物の値段に使う組: 人の分。人の分が手に入らず、魔族だけの分があるときは魔族の分 */
export function goodPrice(n: NationPrice, good: string): PoolPrice | null {
  const g = GOOD_SPECS.find((x) => x.id === good);
  if (!g) return null;
  const own = n.pools.get(g.group)!, mana = n.pools.get(g.group + MANA_POOL);
  return own.price === null && mana && mana.price !== null ? mana : own;
}
export interface PriceText { label: string; text: string; computed: string[]; notes: string[] }
/** 産物の表示の文。範囲の文は rangeText で別に出す */
export function goodPriceText(h: History, id: number, year: number, good: string): PriceText | null {
  const n = nationPrices(h, id, year);
  if (!n) return null;
  const none = SALT_GOODS.includes(good) ? PR_UNPRICED.salt : good === CRYSTAL_GOOD ? PR_UNPRICED.crystal : null;
  if (none) return { label: '出していない', text: none, computed: [], notes: [PR_NOTE] };
  const g = GOOD_SPECS.find((x) => x.id === good)!, x = goodPrice(n, good)!, unit = g.unit ?? 'kg', q = (v: number) => amountText(v, unit), grade = gradeOf(x), group = GROUP_NAME[g.group];
  const demon = x.key.endsWith(MANA_POOL) || g.who === 'demon', coin = nationTech(h, id, year)!.items.find((c) => c.tech === 'coin')!, staple = n.pools.get('staple')!;
  const notes: string[] = [];
  if (x.price !== null) {
    notes.push(`値段 ${num(x.price)} =（作る手間 ${num(x.work)} + 運ぶ手間 ${num(x.haul)}）× 過不足 ${times(x.tight)} [人日/${unit}]。必要な量 ${q(x.need)}/年 に対して、手に入る量 ${q(x.supply)}/年${x.imported > 0 ? `（うち輸入 ${q(x.imported)}）` : ''}`);
    if (g.group !== 'staple' && staple.price !== null) notes.push(`穀物に直すと、1 ${unit} が穀物 約 ${num(x.price / staple.price)} kg 分。この比は、作る手間の仮置きにそのまま比例して動く`);
  }
  // 同じ産物でも、人の分と魔族だけが食べる分は収支が別。人の分の値段を出すときは、魔族の分の値段も添える
  const mana = n.pools.get(g.group + MANA_POOL), other = mana && mana !== x && mana.price !== null ? mana : null;
  if (other) notes.push(`これは人が食べる分の値段。マナをためていて魔族だけが食べる分は別に数え、作る手間の ${times(other.ratio!)} 倍（手に入る量 ${q(other.supply)}/年）`);
  if ([x, other].some((v) => v && v.price !== null && v.left > 1e-9 * v.made)) notes.push(PR_LEFT_NOTE);
  if (group) notes.push(`${group}は代わりになる物として、組の合計で値段を出した`);
  notes.push(coinText(coin), `係数（仮置き）: ${PR_ASSUMPTIONS}`, PR_NOTE);
  return {
    label: `${demon ? '魔族だけが使う分は' : ''}${PRICE_GRADE_NAME[grade]}（推定）`,
    text: x.price === null ? `この年は${PRICE_GRADE_NAME[grade]}（推定）` : `1 ${unit} の値段の目安は ${num(x.price)} 人日で、作る手間の ${times(x.ratio!)} 倍（推定）`,
    computed: [], notes,
  };
}

/** 国の物価の水準の区分（産物と同じ境目） */
export const levelGrade = (n: NationPrice): PriceGrade => (n.level === null ? 'none' : gradeOf({ ratio: n.level, need: 1 }));
export const LEVEL_NAME: Record<PriceGrade, string> = { high: '高めの可能性', near: '標準に近い可能性', low: '安めの可能性', absent: '出せない', none: '出せない' };
/** 手に入らない品の割合がこれ以上なら、見出しと水準の文でも断る（仮置き） */
export const ABSENT_MANY = 0.25;
/** 国の表示の文 */
export function nationPriceText(h: History, id: number, year: number): (PriceText & { coin: NationTechItem['state']; grade: PriceGrade }) | null {
  const n = nationPrices(h, id, year);
  if (!n) return null;
  const s = snapshotAt(h, year), pools = goodsAt(h, year).pools.filter(isHumanPool).map((q) => ({ q, x: n.pools.get(q.key)! }));
  const coin = nationTech(h, id, year)!.items.find((c) => c.tech === 'coin')!, grade = levelGrade(n);
  const list = (g: PriceGrade, sign: number) => pools.filter(({ x }) => gradeOf(x) === g).sort((a, b) => sign * (a.x.ratio! - b.x.ratio!)).slice(0, 4).map(({ q, x }) => `${poolName(q)} ${times(x.ratio!)} 倍`).join('・');
  const high = list('high', -1), low = list('low', 1), absent = pools.filter(({ x }) => gradeOf(x) === 'absent');
  const notes: string[] = [coinText(coin)];
  if (high) notes.push(`作る手間より高めの品: ${high}`);
  if (low) notes.push(`作る手間より安めの品: ${low}${pools.some(({ x }) => gradeOf(x) === 'low' && x.left > 1e-9 * x.made) ? `。${PR_LEFT_NOTE}` : ''}`);
  if (absent.length) notes.push(`手に入らない品 ${absent.length} 組（必要な手間の ${(n.absentShare * 100).toFixed(0)}%。水準には入れていない）: ${absent.sort((a, b) => b.x.need * b.x.work - a.x.need * a.x.work).slice(0, 5).map(({ q }) => poolName(q)).join('・')}${absent.length > 5 ? ' など' : ''}`);
  if (coin.state !== 'wide') {
    const light = pools.filter(({ q, x }) => x.price !== null && reachOf(q.goods[0]) >= GS.maxDays).sort((a, b) => b.x.work / (b.q.goods[0].weight ?? 1) - a.x.work / (a.q.goods[0].weight ?? 1)).slice(0, 4);
    notes.push(`貨幣の代わりに何を使ったかは計算していない${light.length ? `。手に入る品のうち、作る手間の割に軽く、遠くへ運べるのは ${light.map(({ q }) => poolName(q)).join('・')}` : ''}`);
  }
  if (n.level !== null) notes.push('水準は、人が使う品を必要な量の重みで合わせた値で、重みの大きい穀物と布に左右される。穀物を作れない州の必要は穀物に数えない');
  notes.push(`係数（仮置き）: ${PR_ASSUMPTIONS}`, PR_NOTE);
  const salt = goodShare(h, id, year, SALT_GOODS[0])!;
  return {
    coin: coin.state, grade,
    label: `貨幣は${TECH_STATE_NAME[coin.state]}・物価は${LEVEL_NAME[grade]}${n.level !== null && n.absentShare >= ABSENT_MANY ? '（手に入る品だけ。手に入らない品が多い）' : ''}（推定）`,
    text: n.level === null ? '値段を出せる品がない（推定）' : `手に入る品をそろえる手間は、全部を国内でちょうど作る国の ${times(n.level)} 倍（推定）。運ぶ手間だけなら ${times(n.haulLevel!)} 倍で、残りは品の過不足による${n.absentShare >= ABSENT_MANY ? `。必要な手間の ${(n.absentShare * 100).toFixed(0)}% にあたる品は手に入らず、この倍率に入っていない` : ''}`,
    computed: [`歴史の計算（計算済み）: 塩は国内で作って使う分 ${amountText(salt.used, 'kg')}/年・輸入 ${amountText(salt.imported, 'kg')}/年・足りない分 ${amountText(salt.short, 'kg')}/年。魔石は${s.crystalMined[id] > 0 ? '採掘がある' : '採掘がない'}・備蓄は${s.crystalReserve[id] > 0 ? 'ある' : 'ない'}。貨幣・値段・物価は歴史の計算にない`],
    notes,
  };
}
