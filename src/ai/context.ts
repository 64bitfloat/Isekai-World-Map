// AI 対話に渡す「地点の環境データ」。すべてシミュレーション値から組み立て、項目ごとに根拠 ID（E1, E2, …）を振る。
// AI の提案はこの ID を引用しなければならない（引用のない提案・存在しない ID を引用した提案は採用しない）。
// 根拠には型（分野）・対象範囲（地点・州・国・民族・宗教と年）・主張の性質（計算値・モデル・解釈）・対象の由来（地球・架空）を付け、
// 提案の項目に関係しない根拠だけを引いた提案、解釈だけを根拠にした提案も採用しない（common.ts の checkProposals）。
import { explainWealth } from '../engine/wealth';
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
import { RELIGION_KIND, polityTitle, snapshotAt, tradeAt, type History } from '../engine/history';
import { NATURE_LABEL, type ClaimNature, type ClaimSubject } from '../engine/claims';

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
 */
export type QuantityRole = 'measured' | 'threshold' | 'probability' | 'year' | 'id';
export interface Quantity {
  value: number;
  /** 正規化した単位（°C・mm・km・m・km²・m³/s・人/km²・t/年・%・人・年・日・州・倍・か月・か国。単位のない数は ''） */
  unit: string;
  /** 何の量か（根拠のラベルなど） */
  meaning: string;
  role: QuantityRole;
  /** 表示の丸めの幅（12.3 → 0.1、1,200 → 100） */
  precision: number;
}

/** 数 + 単位（長い単位から先に照合する）。先頭の # は番号 */
const QUANTITY_RE = /(#\s*)?(-?\d[\d,]*(?:\.\d+)?)\s*(百万人|万人|億人|人\/km²|m³\/s|km²|km|mm|m(?![a-zA-Z³²/])|°C|℃|t\/年|%|％|か月|か国|州|倍|年|人|日)?/g;
const UNIT_SCALE: Record<string, [string, number]> = { 百万人: ['人', 1e6], 万人: ['人', 1e4], 億人: ['人', 1e8], '℃': ['°C', 1], '％': ['%', 1] };
/** 書かれた数の丸めの幅（1200 → 100、47 → 1、12.3 → 0.1） */
export function precisionOf(s: string): number {
  const t = s.replace(/[,-]/g, '');
  if (t.includes('.')) return 10 ** -t.split('.')[1].length;
  const z = t.match(/0+$/);
  return z && z[0].length < t.length ? 10 ** z[0].length : 1;
}
/** 文字列から数量を取り出す（単位を正規化する）。役割は、# の付いた番号は id、年は year、ほかは role */
export function parseQuantities(text: string, meaning: string, role: QuantityRole = 'measured'): Quantity[] {
  const out: Quantity[] = [];
  for (const m of text.matchAll(QUANTITY_RE)) {
    const raw = m[2];
    const v = Number(raw.replace(/,/g, ''));
    if (!Number.isFinite(v)) continue;
    const [unit, scale] = m[3] ? UNIT_SCALE[m[3]] ?? [m[3], 1] : ['', 1];
    out.push({ value: v * scale, unit, meaning, role: m[1] ? 'id' : unit === '年' && role === 'measured' ? 'year' : role, precision: precisionOf(raw) * scale });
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
}
/** 根拠の数量（構造化したものがなければ、値の文字列から単位つきで取り出す） */
export const quantitiesOf = (e: Evidence): Quantity[] => e.quantities ?? parseQuantities(e.value, e.label);

/** 年代記の計算値の数量: 値は measured（確率は probability。0〜1 の確率・割合は % の値も持つ）、比較の条件の数は threshold */
export function factQuantities(f: { label: string; value: number; unit?: string; test?: string; infinite?: 1 | -1 }): Quantity[] {
  const unit = normUnit(f.unit);
  const out: Quantity[] = [];
  if (!f.infinite && Number.isFinite(f.value)) {
    const role: QuantityRole = /確率/.test(f.label) ? 'probability' : unit === '年' ? 'year' : 'measured';
    const shown = fmtFact(f.value);
    out.push({ value: f.value, unit, meaning: f.label, role, precision: precisionOf(shown.replace(/,/g, '')) });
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
}
export interface Anchor { province: number | null; polity: number | null; culture: number | null; religion: number | null }

/** 渡す出来事の数（新しい順）、出来事ごとの計算値の数、過去の支配国の数 */
const EVENTS_PER_POINT = 5;
const FACTS_PER_EVENT = 8;
const PAST_OWNERS = 3;
const fmtFact = (v: number) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString('ja-JP') : Number(v.toPrecision(3)).toString());
/** 連鎖の各段をつなぐ（段の先頭に付いた → は取る） */
const chainText = (chain: string[]) => chain.map((x) => x.replace(/^\s*→\s*/, '')).join(' → ');
const f0 = (v: number) => Math.round(v).toLocaleString('ja-JP');
const f1 = (v: number) => v.toFixed(1);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const pop = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}百万人` : v >= 1e4 ? `${Math.round(v / 1e4)}万人` : `${Math.round(v)}人`);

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
  const add = (group: EvidenceGroup, label: string, value: string, opts: { nature?: ClaimNature; ref?: string; scope?: EvidenceScope; subject?: ClaimSubject; quantities?: Quantity[] } = {}) =>
    ev.push({
      id: `E${ev.length + 1}`, group, label, value, scope: opts.scope ?? scopeNow,
      nature: opts.nature ?? 'computed',
      subject: opts.subject ?? (group === 'マナ・魔物' ? 'fictional' : 'earth'),
      ...(opts.ref ? { ref: opts.ref } : {}),
      ...(opts.quantities ? { quantities: opts.quantities } : {}),
    });
  const e = world.elevation[i];
  const ocean = e < 0;
  const c = world.climate;
  const h = world.hydrology;

  add('位置', '緯度・経度', `${f1(g.latDeg(i))}°, ${f1(g.lonDeg(i))}°`);
  add('地形', '標高', `${f0(e)} m`);
  if (!ocean) add('地形', '最大勾配', `${f0(world.ecology.slope[i])} m/km`);
  if (world.ice[i] > 0) add('地形', '氷床厚', `${f0(world.ice[i])} m`);

  add('気候', '年平均気温', `${f1(c.temperature[i])} °C`);
  if (!ocean) {
    const t = c.temperature[i], a = c.amplitude[i];
    add('気候', '最暖月 / 最寒月', `${f1(t + a / 2)} / ${f1(t - a / 2)} °C`);
    add('気候', '年降水量', `${f0(c.precipitation[i])} mm`);
    add('気候', 'ケッペン気候区分', h.lake[i] ? '湖' : `${KOPPEN_INFO[c.koppen[i]].code}（${KOPPEN_INFO[c.koppen[i]].name}）`);
    add('気候', '大陸度', c.continentality[i].toFixed(2));
  }

  if (!ocean) {
    add('水', '累積流量', `${f0(h.flux[i])} m³/s`);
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
    add('水', '海までの距離', sea === null ? '約 1,000 km 以上' : `${f0(sea)} km`);
    const lake = h.lake[i] ? 0 : nearestKm(i, (j) => h.lake[j] === 1, 12);
    add('水', '湖までの距離', lake === null ? '約 1,000 km 以上' : `${f0(lake)} km`);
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
    add('人の営み', '人口収容力', `${f1(eco.capacity[i])} 人/km²（農耕 ${f1(eco.agriculture[i])}・牧畜 ${f1(eco.pastoral[i])}・漁労 ${f1(eco.fishing[i])}）`);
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
      add('人の営み', '州の人口', `${pop(snap.population[p])}（${year}年）`);
      const owner = snap.owner[p];
      const PO = { level: 'polity' as const, target: owner, year };
      anchor.polity = owner >= 0 ? owner : null;
      anchor.culture = snap.culture[p] >= 0 ? snap.culture[p] : null;
      anchor.religion = snap.religion[p] >= 0 ? snap.religion[p] : null;
      add('人の営み', '支配する国', owner >= 0 ? polityTitle(history, owner, year) : '無主地（国家の支配外）', { scope: PO });
      const cu = snap.culture[p];
      const CU = { level: 'culture' as const, target: cu, year };
      add('人の営み', '民族', cu >= 0 ? history.cultures[cu].name : '狩猟採集民', { scope: CU });
      add('人の営み', '言語', cu >= 0 ? `${languageName(history, cu)}（${familyName(history, history.cultures[cu].family)}。系譜: ${lineageOf(history, cu).map((c) => languageName(history, c)).join(' → ')}）` : '狩猟採集民の言葉', { scope: CU });
      const re = snap.religion[p];
      const RE = { level: 'religion' as const, target: re, year };
      add('人の営み', '宗教', re >= 0 ? `${history.religions[re].name}（${RELIGION_KIND[history.religions[re].kind]}）` : '祖霊・精霊信仰', { scope: RE });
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
          add('交易', '国の豊かさ', `富 ${w.total.toFixed(2)} = 交易 ${w.trade.toFixed(2)} + 魔導産業 ${w.magi.toFixed(2)}（魔導産業の割合 ${pct(w.magiShare)}、魔導産業で養われている人口 約 ${pct(w.magiPopShare)}）`);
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
        add('因果', `この州の出来事: ${x.year}年 ${x.title}`, chainText(x.chain), { nature: 'inference', ref: `ev:${k}`, scope: { ...P_, year: x.year }, subject: subj });
        (x.facts ?? []).slice(0, FACTS_PER_EVENT).forEach((f, j) => {
          const id = f.id ?? `ev:${k}/f${j}`;
          const v = f.infinite ? (f.infinite > 0 ? '∞（到達不能）' : '−∞') : `${fmtFact(f.value)}${f.unit ?? ''}`;
          add('因果', `この州の出来事の計算値: ${x.year}年 ${x.title} / ${f.label}（${id}）`, `${v}${f.test ? `（条件 ${f.test}${f.met === true ? ' を満たす' : f.met === false ? ' を満たさない' : ''}）` : ''}`, { nature: 'computed', ref: id, scope: { ...P_, year: x.year }, subject: f.subject ?? subj, quantities: factQuantities(f) });
        });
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
  return { world: worldKey(world), cell: i, gx, gy, year: history ? year : null, ocean, anchor, anchorAt, evidence: sorted };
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

export const RELATION_LABEL = '今の対象の成り立ち（当時この地点を含んだとは限らない）';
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
  return lines.join('\n');
}
