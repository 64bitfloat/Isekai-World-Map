// 次の作業 31 周目（docs/fix-report.md 次の作業 31 周目）: 家畜の広がりと用途の推定（読み取り関数）。表示・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない（特産の到達年・農耕の始まりの記録・領土・人口・交易網から読むだけ）。
//
// 切り分け: 歴史で計算済みなのは、牧畜の人口収容力（ecology.ts。年によらず一定で、家畜がいつ届いたかを見ない）と、それを使う人口・遊牧国家の判定・信仰の重みだけ。
// 家畜がいつ・どこで・何のために飼われ始めたかは歴史の計算にも出来事の記録にもない。特産（specialties.ts）が、毛・馬・乳の 3 つについて
// 飼いならされた地と到達年をモデルの仮定から出しているので、それを唯一の出どころにする（別の到達年を作ると特産の表示と食い違うため）。
//
// 式（系統 = 既存の特産 羊毛・馬・チーズとバター の 3 つ。i = 州）:
//   (1) 始まりの年 t_i = max(特産の到達年, 農耕の始まりの年)。農耕の始まりの記録がない州・到達年がない州は「届いていない」
//   (2) 飼っている = 年 y ≥ t_i、環境適性 ≥ SPECIALTY_MIN、牧畜の収容力 > 0、人口 > 0
//   (3) 経路: 飼いならされた地なら「独自」。農耕がその年に始まり、農耕の起点の州に既に届いていれば「移住」。
//       それ以外は、その年に使える隣接か交易網の区間でつながり、既に届いている州のうち最も早く届いた州（同じ年なら番号の小さい州）を起点とし、
//       起点と同じ国の領内なら「支配」、交易網の区間があれば「交易」、どちらもなければ「隣接」。起点がなければ「不明」
//   (4) 用途: 毛 = 羊毛、騎乗 = 馬、乳 = チーズとバター、食肉 = どれか 1 つ、役畜 = 馬か乳の系統を飼い、農耕の収容力 ≥ 牧畜の収容力。
//       乳・食肉は、魔性生物量（植物が取り込むマナ。陸の中央値 = 1）が DM_MANA_FOOD_MAX 以下の州だけ（マナをためた動物は人間が食べられない、の設定の代理）
//   (5) 国の値 = 用途ごとに、それを満たす州の人口が国の人口に占める割合。DM_USE_MIN 以上の用途を見出しに出す
import { HISTORY_STEP, regionLabelOf, snapshotAt, tradeAt, type History } from './history';
import { linkOpenAt } from './provinces';
import { SPECIALTY_MIN, provinceAvailableFrom, provinceEnv, provinceSuitability, specialtyHearths, specialtyName } from './specialties';

/** 乳・食肉に使えるとみなす魔性生物量の上限（陸の中央値 = 1）。仮置き */
export const DM_MANA_FOOD_MAX = 2;
/** 見出しに出す用途の人口の割合の下限。仮置き */
export const DM_USE_MIN = 0.1;
/** 広く飼われているとみなす、飼っている州の人口の割合。仮置き */
export const DM_WIDE_MIN = 0.5;

export type HerdId = 'wool' | 'horse' | 'cheese';
export const HERD_IDS: readonly HerdId[] = ['wool', 'horse', 'cheese'];
export type HerdUse = 'meat' | 'milk' | 'wool' | 'draft' | 'riding';
export const HERD_USES: readonly HerdUse[] = ['meat', 'milk', 'wool', 'draft', 'riding'];
export const USE_NAME: Record<HerdUse, string> = { meat: '食肉', milk: '乳', wool: '毛', draft: '役畜', riding: '騎乗' };
export type HerdRoute = 'own' | 'settle' | 'rule' | 'trade' | 'neighbor' | 'unknown';
export const HERD_ROUTES: readonly HerdRoute[] = ['own', 'settle', 'rule', 'trade', 'neighbor', 'unknown'];
export const ROUTE_NAME: Record<HerdRoute, string> = {
  own: '独自に飼いならした', settle: '農耕の民の移住とともに', rule: '同じ国の支配の下で', trade: '交易網の区間を通じて', neighbor: '隣り合う州から', unknown: '経路は記録から辿れない',
};

export interface HerdArrival {
  province: number;
  herd: HerdId;
  /** 特産の到達年（specialties.ts。届かなければ Infinity）と、(1) の始まりの年 */
  reached: number;
  year: number;
  /** 始まりの年が来ないときは null */
  route: HerdRoute | null;
  /** 起点の州（独自・不明・届いていないときは −1） */
  from: number;
}

const cache = new WeakMap<History, Record<HerdId, HerdArrival[]>>();

/** 全州の家畜の始まりと経路（(1)(3)）。年 t_i までの記録だけで決まる */
export function herdArrivals(h: History): Record<HerdId, HerdArrival[]> {
  const hit = cache.get(h);
  if (hit) return hit;
  const P = h.map.provinces;
  const farming = new Map((h.farmingOrigins ?? []).map((o) => [o.province, o]));
  const out = Object.fromEntries(HERD_IDS.map((herd) => {
    const reached = provinceAvailableFrom(h, herd);
    const hearths = new Map(specialtyHearths(h, herd).map((x) => [x.province, x.year]));
    const start = P.map((_, i) => (Number.isNaN(h.agricultureYear[i]) ? Infinity : Math.max(reached[i], h.agricultureYear[i])));
    return [herd, P.map((p, i): HerdArrival => {
      const year = start[i];
      const base = { province: i, herd, reached: reached[i], year };
      if (!Number.isFinite(year)) return { ...base, route: null, from: -1 };
      if (hearths.get(i) === reached[i]) return { ...base, route: 'own', from: -1 };
      const o = farming.get(i);
      if (o && o.from >= 0 && o.year === year && start[o.from] <= year) return { ...base, route: 'settle', from: o.from };
      const linked = new Set(p.links.filter((l) => linkOpenAt(l, year)).map((l) => l.to));
      const traded = new Set(tradeAt(h, year).edges.flatMap((e) => (e.a === i ? [e.b] : e.b === i ? [e.a] : [])));
      let from = -1;
      for (const j of [...new Set([...linked, ...traded])].sort((a, b) => a - b)) {
        if (start[j] <= year && (from < 0 || start[j] < start[from])) from = j;
      }
      if (from < 0) return { ...base, route: 'unknown', from };
      // 始まりの年を含むターンの記録の領土（記録は 10 年ごと）
      const owner = snapshotAt(h, Math.ceil(year / HISTORY_STEP) * HISTORY_STEP).owner;
      return { ...base, route: owner[i] >= 0 && owner[i] === owner[from] ? 'rule' : traded.has(from) ? 'trade' : 'neighbor', from };
    })];
  })) as Record<HerdId, HerdArrival[]>;
  cache.set(h, out);
  return out;
}

/** (4) 飼っている系統と州の環境から用途を決める */
export function herdUses(kept: readonly HerdId[], env: { agriculture: number; pastoral: number; magicBiomass: number }): HerdUse[] {
  if (!kept.length) return [];
  const has = (x: HerdId) => kept.includes(x);
  const food = env.magicBiomass <= DM_MANA_FOOD_MAX;
  return HERD_USES.filter((u) => (u === 'meat' ? food
    : u === 'milk' ? food && has('cheese')
    : u === 'wool' ? has('wool')
    : u === 'riding' ? has('horse')
    : (has('horse') || has('cheese')) && env.agriculture > 0 && env.agriculture >= env.pastoral));
}

export interface ProvinceHerds {
  province: number;
  /** 年 y までに届いた系統と、そのうち飼っている系統（(2)） */
  reached: HerdId[];
  kept: HerdId[];
  uses: HerdUse[];
}

/** 州 i の年 y の家畜の推定（(2)(4)） */
export function provinceHerds(h: History, i: number, year: number): ProvinceHerds {
  const s = snapshotAt(h, year);
  const all = herdArrivals(h);
  const env = provinceEnv(h, i);
  const reached = HERD_IDS.filter((x) => all[x][i].year <= s.year);
  const kept = env.pastoral > 0 && s.population[i] > 0 ? reached.filter((x) => provinceSuitability(h, x)[i] >= SPECIALTY_MIN) : [];
  return { province: i, reached, kept, uses: herdUses(kept, env) };
}

/** none = 領内に届いていない / unsuited = 届いたが飼っている州がない / some = 一部の州 / wide = 人口の半分以上の州 */
export type HerdState = 'none' | 'unsuited' | 'some' | 'wide';
export const HERD_STATE_NAME: Record<HerdState, string> = { none: '毛・馬・乳の家畜は届いていない', unsuited: '毛・馬・乳の家畜は届いたが、飼うのに向く州がない', some: '一部の州で飼う', wide: '広く飼う' };

export interface NationHerds {
  id: number;
  year: number;
  provinces: ProvinceHerds[];
  population: number;
  state: HerdState;
  /** 飼っている州の人口の割合 */
  keptShare: number;
  /** 用途 → それを満たす州の数と人口の割合 */
  uses: Record<HerdUse, { provinces: number; share: number }>;
  /** 系統ごと: 飼っている州の数、その中で最も早い始まり（同じ年なら番号の小さい州）、経路の内訳 */
  herds: { herd: HerdId; provinces: number; first: HerdArrival | null; routes: Record<HerdRoute, number> }[];
  /** 食用に数えなかった州（飼っているが、魔性生物量が上限を超える） */
  manaBlocked: number;
  /** 歴史の計算値: 今の領土の人口収容力の計算のうち牧畜の割合（牧畜 / (農耕 + 牧畜)、面積加重。年によらない） */
  pastoralShare: number;
}

/** 国 id の年 y の家畜の推定。その年に国がなければ null */
export function nationHerds(h: History, id: number, year: number): NationHerds | null {
  const s = snapshotAt(h, year);
  if (!(id >= 0 && id < s.capital.length && s.capital[id] >= 0)) return null;
  const provinces: ProvinceHerds[] = [];
  for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) provinces.push(provinceHerds(h, i, s.year));
  const population = provinces.reduce((a, p) => a + s.population[p.province], 0);
  const share = (xs: ProvinceHerds[]) => (population > 0 ? xs.reduce((a, p) => a + s.population[p.province], 0) / population : 0);
  const kept = provinces.filter((p) => p.kept.length > 0);
  const keptShare = share(kept);
  const all = herdArrivals(h);
  let past = 0, farm = 0;
  for (const p of provinces) {
    const e = provinceEnv(h, p.province), a = h.map.provinces[p.province].areaKm2;
    past += e.pastoral * a; farm += e.agriculture * a;
  }
  return {
    id, year: s.year, provinces, population, keptShare,
    state: kept.length ? (keptShare >= DM_WIDE_MIN ? 'wide' : 'some') : provinces.some((p) => p.reached.length > 0) ? 'unsuited' : 'none',
    uses: Object.fromEntries(HERD_USES.map((u) => {
      const on = kept.filter((p) => p.uses.includes(u));
      return [u, { provinces: on.length, share: share(on) }];
    })) as NationHerds['uses'],
    herds: HERD_IDS.map((herd) => {
      const on = kept.filter((p) => p.kept.includes(herd)).map((p) => all[herd][p.province]);
      return {
        herd, provinces: on.length,
        first: on.reduce<HerdArrival | null>((m, x) => (!m || x.year < m.year ? x : m), null),
        routes: Object.fromEntries(HERD_ROUTES.map((r) => [r, on.filter((x) => x.route === r).length])) as Record<HerdRoute, number>,
      };
    }),
    manaBlocked: kept.filter((p) => provinceEnv(h, p.province).magicBiomass > DM_MANA_FOOD_MAX).length,
    pastoralShare: past + farm > 0 ? past / (past + farm) : 0,
  };
}

export const DM_ASSUMPTIONS = `飼うのに向く環境適性の下限 ${SPECIALTY_MIN}、乳・食肉に使える魔性生物量の上限 ${DM_MANA_FOOD_MAX}（陸の中央値 = 1）、見出しに出す用途の下限 人口の ${DM_USE_MIN * 100}%、「広く」の境目 人口の ${DM_WIDE_MIN * 100}%`;
export const DM_NOTE = '家畜の始まりの年・経路・用途は、特産の到達年と記録から仮置きの規則で推定した表示専用の値で、歴史の計算には使っていない。飼いならしや伝来を出来事として記録したものではない';

/** 推定の範囲: 扱うのは特産にある 3 系統だけ */
export const DM_SCOPE = 'この推定が扱うのは特産にある毛・馬・乳の 3 系統だけで、ほかの家畜の有無は計算していない（牧畜の収容力や遊牧国家があっても、3 系統が届いていないことがある）';

const pct = (v: number) => `${(v * 100).toFixed(0)}%`;

/** 表示の文: 見出し・推定の文・計算済みの文・各段の値と注記 */
export function herdText(h: History, c: NationHerds): { label: string; text: string; computed: string[]; notes: string[] } {
  const main = HERD_USES.filter((u) => c.uses[u].share >= DM_USE_MIN);
  const kept = c.state === 'some' || c.state === 'wide';
  const label = `${HERD_STATE_NAME[c.state]}（推定${kept ? `、${main.length ? `主な用途 ${main.map((u) => USE_NAME[u]).join('・')}` : `どの用途も人口の ${DM_USE_MIN * 100}% 未満`}` : ''}）`;
  const place = (i: number) => regionLabelOf(h, i);
  return {
    label,
    text: kept
      ? `${c.year} 年に家畜を飼う州は ${c.provinces.filter((p) => p.kept.length).length} / ${c.provinces.length}、国の人口の ${pct(c.keptShare)}（推定）`
      : `${c.year} 年: ${HERD_STATE_NAME[c.state]}（推定）`,
    computed: [`歴史の計算（計算済み）: 今の領土の収容力の計算で、牧畜は農耕と牧畜の合計の ${pct(c.pastoralShare)}。この値は年によらず一定で、下の推定の始まりの年とは結びついていない`],
    notes: [
      ...(kept ? [`用途ごとの州の人口の割合（推定）: ${HERD_USES.map((u) => `${USE_NAME[u]} ${pct(c.uses[u].share)}`).join('・')}`] : []),
      ...c.herds.filter((x) => x.first).map((x) => {
        const f = x.first!;
        const routes = HERD_ROUTES.filter((r) => x.routes[r]).map((r) => `${ROUTE_NAME[r]} ${x.routes[r]}`).join('・');
        return `特産「${specialtyName(x.herd)}」の家畜（推定）: 今の領土で最も早いのは${place(f.province)}の ${Math.round(f.year)} 年ごろ、${ROUTE_NAME[f.route!]}${f.from >= 0 ? `（起点 ${place(f.from)}）` : ''}。飼う ${x.provinces} 州の経路: ${routes}`;
      }),
      ...(c.manaBlocked ? [`飼っているうち ${c.manaBlocked} 州は、植物が取り込むマナが多いので乳・食肉に数えない（マナをためた動物を人間は食べられない、という設定の代理）`] : []),
      DM_SCOPE,
      '始まりの年 = 特産の到達年と農耕の始まりの年の遅い方。経路は、その年の領土・交易網・隣接と農耕の始まりの記録から、既に届いていた最も早い州を起点に選んだ',
      `係数（仮置き）: ${DM_ASSUMPTIONS}`,
      DM_NOTE,
    ],
  };
}
