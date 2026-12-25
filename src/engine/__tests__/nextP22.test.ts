// 次の作業 22 周目: 陸の人の移動（州間人口移動。engine/migration.ts・migrationAudit.ts。docs/fix-report.md 次の作業 22 周目）
//  1. 移動の 1 ターン（migrationStep）の規則: 主因（人口圧・農耕の開拓地・飢饉・征服後の避難と入植・交易と都市の引力）、
//     保存則（移動では人口が増減しない）・非負・移り先の上限（目標 × 1.1）・乾燥で水源のない州と海路へは移らない・決定的
//  2. 実際の歴史（HistoryOptions.migration = true、3 シード）: ターンの集計の保存則・非負・乾燥地への流入 0、
//     全記録が記録とは別の歴史の状態と照合を通り、文は記録から作り直した文と一致する。測定値は `[nextP22 測定]` の行に出す
//  3. 反例: 文の主因の言い換え・記録にない飢饉・陸で接しない州・農耕の始まりや引力の値のずれ・記録のない写しは照合で落ちる
//  4. 22 周目追補（版 29）: 既定で移動を計算する。移動なし（migration: false）の歴史は 21 周目と同じ（乱数版 4、戦争の数、記録の項目なし）
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, HISTORY_YEARS, regionLabelOf, simulateHistory, snapshotAt, type History } from '../history';
import { aridWithoutWater } from '../citySuitability';
import { MIGRATION, MIGRATION_CAUSE_NAME, migrationStep, migrationSummary, migrationText, type MigrationInput, type MigrationRecord } from '../migration';
import { auditMigrationClaim, auditMigrationRecord, auditMigrationTurns, migrationClaims } from '../migrationAudit';

// ------------------------------------------------------------------ 1. 規則（人工の州の並び）
const YEAR = 1000;
/** 州の並びと隣接（[a, b, kind]）から入力を作る。既定: 陸の隣接・距離 100 km・魔物なし・流域は州ごとに別・農耕なし・凶作なし・戦争なし */
function input(o: {
  pop: number[]; target: number[]; links: [number, number, string?][]; km?: number;
  closed?: number[]; farming?: boolean; agri?: number[]; famine?: number[];
  owner?: number[]; foughtAt?: number[]; foughtBy?: number[]; conqueredAt?: number[]; attraction?: number[]; threat?: number[];
}): MigrationInput {
  const n = o.pop.length;
  const adj: { to: number; barrier: number; kind: string }[][] = Array.from({ length: n }, () => []);
  for (const [a, b, kind] of o.links) { adj[a].push({ to: b, barrier: 0, kind: kind ?? 'land' }); adj[b].push({ to: a, barrier: 0, kind: kind ?? 'land' }); }
  const agri = o.agri ?? new Array(n).fill(Number.NaN);
  return {
    year: YEAR, step: HISTORY_STEP, pop: Float32Array.from(o.pop), target: o.target,
    links: (i) => adj[i], km: () => o.km ?? 100,
    // 流域は州ごとに別（同じ流域の 1.2 倍を掛けない。期待値を距離の減衰だけで書くため）
    threat: o.threat ?? new Array(n).fill(0), basin: Array.from({ length: n }, (_, i) => i),
    closed: (i) => (o.closed ?? []).includes(i),
    farming: (i) => (o.farming ?? false) || (Number.isFinite(agri[i]) && agri[i] <= YEAR),
    agricultureYear: agri,
    famineNow: (i) => (o.famine ?? []).includes(i),
    foughtAt: o.foughtAt ?? new Array(n).fill(-1e9), foughtBy: o.foughtBy ?? new Array(n).fill(-1),
    conqueredAt: o.conqueredAt ?? new Array(n).fill(-1e9), owner: o.owner ?? new Array(n).fill(-1),
    attraction: o.attraction ?? new Array(n).fill(0),
  };
}
const total = (a: ArrayLike<number>) => Array.from(a).reduce((s, x) => s + x, 0);

describe('1. 移動の 1 ターンの規則（人工の州の並び）', () => {
  it('人口圧: 充足率の比が 1.3 倍以上なら空きのある隣へ移り、保存則・出る側の上限を守る。逆向きには動かない', () => {
    const inp = input({ pop: [1_000_000, 100_000], target: [500_000, 500_000], links: [[0, 1]] });
    const before = total(inp.pop);
    const recs = migrationStep(inp);
    expect(recs.length).toBe(1);
    expect(recs[0]).toMatchObject({ from: 0, to: 1, cause: 'pressure', year: YEAR });
    expect(recs[0].sub).toBeUndefined();
    expect(recs[0].fillFrom).toBeCloseTo(2, 9);
    expect(recs[0].fillTo).toBeCloseTo(0.2, 9);
    // 量 = 均す量 × 率 × 減衰（距離 100 km）
    const x = (1_000_000 * 500_000 - 100_000 * 500_000) / 1_000_000;
    expect(recs[0].amount).toBeCloseTo(MIGRATION.pressRate * x * Math.exp(-100 / MIGRATION.km), 6);
    expect(recs[0].amount).toBeLessThanOrEqual(MIGRATION.maxOut * 1_000_000);
    expect(Math.abs(total(inp.pop) - before)).toBeLessThan(1);
  });

  it('移り先にしない州（乾燥・水源なし・収容力 0）と海路だけの隣へは移らない（純流入 0）', () => {
    const closed = input({ pop: [1_000_000, 100_000], target: [500_000, 500_000], links: [[0, 1]], closed: [1] });
    expect(migrationStep(closed)).toEqual([]);
    expect(Array.from(closed.pop)).toEqual([1_000_000, 100_000]);
    const sea = input({ pop: [1_000_000, 100_000], target: [500_000, 500_000], links: [[0, 1, 'sea']] });
    expect(migrationStep(sea)).toEqual([]);
  });

  it('移り先の上限: 移った後の人口は目標 × 1.1 を超えない', () => {
    const inp = input({ pop: [1_000_000, 95_000], target: [500_000, 90_000], links: [[0, 1]], km: 0 });
    const recs = migrationStep(inp);
    expect(recs.length).toBe(1);
    expect(inp.pop[1]).toBeLessThanOrEqual(MIGRATION.capOver * 90_000 + 1);
    expect(recs[0].amount).toBeCloseTo(MIGRATION.capOver * 90_000 - 95_000, 0);
  });

  it('農耕の開拓地: 移り先が 100 年以内に農耕を始めた州なら、人口圧の移動を開拓地への入植と記録する', () => {
    const fr = migrationStep(input({ pop: [1_000_000, 100_000], target: [500_000, 500_000], links: [[0, 1]], agri: [0, YEAR - 50] }));
    expect(fr.find((r) => r.from === 0 && r.to === 1)).toMatchObject({ cause: 'pressure', sub: 'frontier', frontierYear: YEAR - 50 });
    const old = migrationStep(input({ pop: [1_000_000, 100_000], target: [500_000, 500_000], links: [[0, 1]], agri: [0, YEAR - 300] }));
    expect(old.find((r) => r.from === 0 && r.to === 1)?.sub).toBeUndefined();
  });

  it('飢饉: 凶作の州から凶作でない目標未満の隣へ、目標を上回った分の 30% が出る。凶作の州からの人口圧の移動は記録しない（主因は飢饉）', () => {
    const recs = migrationStep(input({ pop: [600_000, 200_000], target: [400_000, 500_000], links: [[0, 1]], famine: [0] }));
    expect(recs.length).toBe(1);
    expect(recs[0]).toMatchObject({ from: 0, to: 1, cause: 'famine' });
    expect(recs[0].amount).toBeCloseTo(MIGRATION.famineOut * 200_000, 3);
    // 隣も凶作なら移らない
    expect(migrationStep(input({ pop: [600_000, 200_000], target: [400_000, 500_000], links: [[0, 1]], famine: [0, 1] })).filter((r) => r.cause === 'famine')).toEqual([]);
  });

  it('征服・戦乱: 前のターンに奪われた州から奪った国の外へ避難し、奪った国の古くからの州から入植する。持ち主が奪った国でなくなった州では起こさない', () => {
    const base = { pop: [500_000, 200_000, 300_000], target: [500_000, 500_000, 500_000], links: [[0, 1], [1, 2]] as [number, number][], owner: [0, 0, 1], foughtAt: [-1e9, YEAR - HISTORY_STEP, -1e9] };
    const recs = migrationStep(input({ ...base, foughtBy: [-1, 0, -1] }));
    const refuge = recs.find((r) => r.cause === 'war' && r.sub === 'refuge');
    const settle = recs.find((r) => r.cause === 'war' && r.sub === 'settle');
    expect(refuge).toMatchObject({ from: 1, to: 2, foughtYear: YEAR - HISTORY_STEP });
    expect(refuge!.amount).toBeCloseTo(MIGRATION.refugeFrac * 200_000, 3);
    expect(settle).toMatchObject({ from: 0, to: 1, foughtYear: YEAR - HISTORY_STEP });
    expect(settle!.amount).toBeCloseTo(MIGRATION.settleRate * (MIGRATION.capOver * 500_000 - 200_000), 3);
    // 同じターンの後の出来事で別の国に移った州（奪った国 ≠ 今の持ち主）では避難・入植と書けないので起こさない
    expect(migrationStep(input({ ...base, foughtBy: [-1, 2, -1] })).filter((r) => r.cause === 'war')).toEqual([]);
    // 奪われて間もない州（古くからの州でない）からは入植しない
    expect(migrationStep(input({ ...base, foughtBy: [-1, 0, -1], conqueredAt: [YEAR - 50, YEAR - HISTORY_STEP, -1e9] })).filter((r) => r.sub === 'settle')).toEqual([]);
  });

  it('交易・都市の引力: 農耕の州から、引力が 0.15 以上高く目標に達していない隣へ', () => {
    const recs = migrationStep(input({ pop: [400_000, 380_000], target: [500_000, 500_000], links: [[0, 1]], farming: true, agri: [0, 0], attraction: [0.2, 0.6] }));
    expect(recs.length).toBe(1);
    expect(recs[0]).toMatchObject({ from: 0, to: 1, cause: 'attraction', attractFrom: 0.2, attractTo: 0.6 });
    expect(recs[0].amount).toBeCloseTo(MIGRATION.attractRate * 400_000 * 0.4 * Math.exp(-100 / MIGRATION.km), 6);
    // 狩猟採集の州からは引力で移らない
    expect(migrationStep(input({ pop: [400_000, 380_000], target: [500_000, 500_000], links: [[0, 1]], attraction: [0.2, 0.6] }))).toEqual([]);
  });

  it('魔物の多い州へは移りにくい（減衰に 1 − 0.8 × 脅威）。人の収容力（目標）は変えない', () => {
    const plain = migrationStep(input({ pop: [1_000_000, 100_000], target: [500_000, 500_000], links: [[0, 1]] }))[0].amount;
    const mana = migrationStep(input({ pop: [1_000_000, 100_000], target: [500_000, 500_000], links: [[0, 1]], threat: [0, 1] }))[0].amount;
    expect(mana).toBeCloseTo(plain * 0.2, 6);
  });

  it('多数の州でも: 保存則・非負・出る側の上限・移り先の上限・決定的（同じ入力なら同じ記録）・下限未満は記録しない', () => {
    const n = 40;
    const pop = Array.from({ length: n }, (_, i) => 50_000 + ((i * 7919) % 13) * 60_000);
    const target = Array.from({ length: n }, (_, i) => 200_000 + ((i * 104729) % 7) * 80_000);
    const links: [number, number][] = [];
    for (let i = 0; i < n; i++) { links.push([i, (i + 1) % n]); if (i % 3 === 0) links.push([i, (i + 5) % n]); }
    const mk = () => input({ pop, target, links, agri: Array.from({ length: n }, (_, i) => (i % 4 === 0 ? YEAR - 30 : 0)), famine: [3, 17], attraction: Array.from({ length: n }, (_, i) => (i % 5) / 5), closed: [9] });
    const a = mk(), b = mk();
    const ra = migrationStep(a), rb = migrationStep(b);
    expect(ra).toEqual(rb);
    expect(Array.from(a.pop)).toEqual(Array.from(b.pop));
    expect(ra.length).toBeGreaterThan(0);
    expect(Math.abs(total(a.pop) - total(pop)) / total(pop)).toBeLessThan(1e-6);
    const out = new Float64Array(n), inn = new Float64Array(n);
    for (const r of ra) { out[r.from] += r.amount; inn[r.to] += r.amount; expect(r.amount).toBeGreaterThanOrEqual(MIGRATION.minAmount); }
    for (let i = 0; i < n; i++) {
      expect(a.pop[i]).toBeGreaterThanOrEqual(0);
      expect(out[i]).toBeLessThanOrEqual(MIGRATION.maxOut * pop[i] + 1e-6);
      expect(inn[i]).toBeLessThanOrEqual(Math.max(0, MIGRATION.capOver * target[i] - pop[i]) + 1e-6);
    }
    expect(inn[9]).toBe(0);
  });

  it('文: 記録だけから組み立て、主因の呼び名と記録の値を書く。飢饉の死亡は移動に含めないと書く', () => {
    const label = (i: number) => `州${'ABCD'[i]}`;
    const base: MigrationRecord = { year: 1200, from: 0, to: 1, amount: 12_345, cause: 'famine', fillFrom: 1.4, fillTo: 0.6 };
    const t = migrationText(base, label);
    expect(t).toContain(`主因: ${MIGRATION_CAUSE_NAME.famine}`);
    expect(t).toContain('州Aから州Bへ約12千人');
    expect(t).toContain('飢饉の死亡はこの移動に含めない');
    expect(migrationText({ ...base, cause: 'war', sub: 'refuge', foughtYear: 1190 }, label)).toContain('1190年の戦争で奪われた州で、奪った国の外の隣へ');
    expect(migrationText({ ...base, cause: 'pressure', sub: 'frontier', frontierYear: 1150 }, label)).toContain('1150年に農耕が始まり');
  });
});

// ------------------------------------------------------------------ 2. 実際の歴史
const SEEDS = ['isekai', 'alpha', 'bravo'];
/** 17〜21 周目と同じ歴史（版 28 = 版 29 の移動なしの歴史）の戦争の数（nextP21 と同じ値） */
const WARS: Record<string, number> = { isekai: 711, alpha: 778, bravo: 1020 };
const worlds = new Map<string, ReturnType<typeof generateWorld>>();
const worldOf = (seed: string) => { if (!worlds.has(seed)) worlds.set(seed, generateWorld({ seed, terrainVersion: 3 })); return worlds.get(seed)!; };
const migHists = new Map<string, History>();
const migHist = (seed: string) => { if (!migHists.has(seed)) migHists.set(seed, simulateHistory(worldOf(seed), { migration: true })); return migHists.get(seed)!; };
/** 移動なしの歴史（22 周目追補で既定が「計算する」になったので、明示的に migration: false。版 28 の歴史と同じ） */
const plainHists = new Map<string, History>();
// 次の作業 49 周目（版 31）: 21 周目までの歴史の数を固定した試験なので、魔石の計算も当時のもの（crystalV30）で読む
const plainHist = (seed: string) => { if (!plainHists.has(seed)) plainHists.set(seed, simulateHistory(worldOf(seed), { migration: false, crystalV30: true })); return plainHists.get(seed)!; };
const labelOf = (h: History) => (i: number) => regionLabelOf(h, i);

/** 人口分布の要約（その年の記録） */
function distribution(h: History, year: number) {
  const s = snapshotAt(h, year);
  const pop = Array.from(s.population);
  const land = pop.reduce((a, x) => a + x, 0);
  const sorted = [...pop].sort((a, b) => b - a);
  let arid = 0;
  pop.forEach((x, i) => { if (aridWithoutWater(h.world, h.map, i)) arid += x; });
  const caps = Array.from(s.capital).filter((c) => c >= 0).map((c) => pop[c]);
  return {
    total: Math.round(land), maxProvince: Math.round(sorted[0] ?? 0), top10Share: +(sorted.slice(0, 10).reduce((a, x) => a + x, 0) / Math.max(1, land)).toFixed(4),
    maxCapital: Math.round(Math.max(0, ...caps)), aridPop: Math.round(arid), inhabited: pop.filter((x) => x > 0).length,
  };
}

describe('2. 実際の歴史で移動を計算する（HistoryOptions.migration、3 シード）', () => {
  for (const seed of SEEDS) {
    it(`${seed}: 保存則・非負・乾燥地への流入 0、全記録が照合を通り、文は記録から作り直した文と一致する`, () => {
      const h = migHist(seed);
      expect(h.migration).toBe(true);
      expect(h.engineVersion).toBe(HISTORY_ENGINE_VERSION);
      const recs = h.migrations!;
      expect(h.migrationTurns!.length).toBe(HISTORY_YEARS / HISTORY_STEP + 1);
      expect(recs.length).toBeGreaterThan(0);
      const ta = auditMigrationTurns(h);
      expect(ta.problems).toEqual([]);
      expect(ta.aridInflow).toBe(0);
      // 全記録を記録とは別の歴史の状態と照合する（食い違い 0。照合できない項目も 0: 新しく計算した歴史はすべての記録を持つ）
      const bad: string[] = [];
      let unv = 0;
      const checkedKinds = new Map<string, number>();
      recs.forEach((_, k) => {
        const a = auditMigrationRecord(h, k);
        bad.push(...a.problems);
        unv += a.unverifiable.length;
        for (const c of a.checked) checkedKinds.set(c, (checkedKinds.get(c) ?? 0) + 1);
      });
      expect(bad.slice(0, 20)).toEqual([]);
      expect(unv).toBe(0);
      // 文の主張検査: 記録から作った文はすべて記録どおり
      const label = labelOf(h);
      const claims = migrationClaims(h, label);
      const grades = { recorded: 0, unverifiable: 0, mismatch: 0 };
      for (const c of claims) grades[auditMigrationClaim(h, c, label).grade]++;
      expect(grades).toEqual({ recorded: recs.length, unverifiable: 0, mismatch: 0 });
      // 移動の量: 主因はすべて規則の 4 つ。飢饉の死亡は別勘定（移動の量に含めない）
      const sum = migrationSummary(recs);
      const famineDecline = h.migrationTurns!.reduce((s, t) => s + t.famineDecline, 0);
      const plain = plainHist(seed);
      console.info(`[nextP22 測定] ${seed} ${JSON.stringify({
        count: sum.count, moved: Math.round(sum.moved),
        byCause: Object.fromEntries(Object.entries(sum.byCause).map(([k, v]) => [k, Math.round(v)])), countByCause: sum.countByCause,
        frontier: Math.round(sum.frontier), refuge: Math.round(sum.refuge), settle: Math.round(sum.settle), famineDecline: Math.round(famineDecline),
        maxRelDiff: ta.maxRelDiff, minAfter: Math.min(...h.migrationTurns!.map((t) => t.minAfter)), checked: Object.fromEntries(checkedKinds),
        wars: { plain: plain.events.filter((e) => e.kind === 'war').length, migration: h.events.filter((e) => e.kind === 'war').length },
        dist1500: { plain: distribution(plain, 1500), migration: distribution(h, 1500) },
        dist3000: { plain: distribution(plain, HISTORY_YEARS), migration: distribution(h, HISTORY_YEARS) },
      })}`);
    }, 600_000);
  }

  it('決定的: 同じ世界・同じ歴史用シードで、移動の記録とターンの集計が同じ（乱数を新たに引かない）', () => {
    const a = migHist('isekai');
    // 22 周目追補: 移動ありが既定になり、同じ世界の object ではキャッシュが同じ歴史を返すので、新しく作った世界で計算し直す
    const b = simulateHistory(generateWorld({ seed: 'isekai', terrainVersion: 3 }), { migration: true });
    expect(b).not.toBe(a);
    expect(b.migrations).toEqual(a.migrations);
    expect(b.migrationTurns).toEqual(a.migrationTurns);
  }, 600_000);

  it('乾燥・水源なしの州の人口: 移動を計算しても、既定の歴史より増えた分は流入ではない（流入の記録 0）', () => {
    const h = migHist('isekai');
    for (const r of h.migrations!) expect(aridWithoutWater(h.world, h.map, r.to)).toBe(false);
  }, 600_000);
});

// ------------------------------------------------------------------ 3. 反例
describe('3. 反例: 記録と食い違う文・記録は照合で落ちる', () => {
  const h = () => migHist('isekai');
  const label = () => labelOf(h());
  const withRec = (hh: History, k: number, patch: Partial<MigrationRecord>): History => ({ ...hh, migrations: hh.migrations!.map((r, j) => (j === k ? { ...r, ...patch } as MigrationRecord : r)) });
  const firstOf = (hh: History, pred: (r: MigrationRecord) => boolean) => hh.migrations!.findIndex(pred);

  it('文の主因を言い換える・記録にない理由を足すと mismatch', () => {
    const hh = h();
    const k = firstOf(hh, (r) => r.cause === 'pressure');
    expect(k).toBeGreaterThanOrEqual(0);
    const text = migrationText(hh.migrations![k], label());
    expect(auditMigrationClaim(hh, { index: k, text }, label()).grade).toBe('recorded');
    expect(auditMigrationClaim(hh, { index: k, text: text.replace('主因: 人口圧', '主因: 飢饉') }, label()).grade).toBe('mismatch');
    expect(auditMigrationClaim(hh, { index: k, text: text.replace('）', '。疫学的な理由で逃れた）') }, label()).grade).toBe('mismatch');
    // 文と記録の両方を飢饉に変えても、ターンの凶作の州の一覧にない州なら落ちる
    const fp = hh.migrationTurns!.find((t) => t.year === hh.migrations![k].year)!.faminePlaces!;
    if (!fp.includes(hh.migrations![k].from)) {
      const h2 = withRec(hh, k, { cause: 'famine', sub: undefined, fillTo: Math.min(0.9, hh.migrations![k].fillTo) });
      const t2 = migrationText(h2.migrations![k], label());
      expect(auditMigrationClaim(h2, { index: k, text: t2 }, label()).grade).toBe('mismatch');
    }
  }, 600_000);

  it('陸で接しない州・乾燥で水源のない州への移動、農耕の始まりの年・引力の値のずれは記録の照合で落ちる', () => {
    const hh = h();
    const k = 0;
    const r = hh.migrations![k];
    const far = hh.map.provinces.findIndex((p, i) => i !== r.from && p.capacity > 0 && !p.links.some((l) => l.to === r.from));
    expect(auditMigrationRecord(withRec(hh, k, { to: far }), k).problems.length).toBeGreaterThan(0);
    const dry = hh.map.provinces.findIndex((p, i) => p.capacity > 0 && aridWithoutWater(hh.world, hh.map, i));
    if (dry >= 0) expect(auditMigrationRecord(withRec(hh, k, { to: dry }), k).problems.some((x) => x.includes('乾燥'))).toBe(true);
    const kf = firstOf(hh, (x) => x.sub === 'frontier');
    if (kf >= 0) expect(auditMigrationRecord(withRec(hh, kf, { frontierYear: hh.migrations![kf].frontierYear! - HISTORY_STEP }), kf).problems.length).toBeGreaterThan(0);
    const ka = firstOf(hh, (x) => x.cause === 'attraction');
    if (ka >= 0) expect(auditMigrationRecord(withRec(hh, ka, { attractTo: hh.migrations![ka].attractTo! + 0.05 }), ka).problems.length).toBeGreaterThan(0);
    const kw = firstOf(hh, (x) => x.cause === 'war');
    if (kw >= 0) expect(auditMigrationRecord(withRec(hh, kw, { foughtYear: hh.migrations![kw].foughtYear! - HISTORY_STEP }), kw).problems.length).toBeGreaterThan(0);
  }, 600_000);

  it('記録のない写し（移動を計算していない歴史・記録を落とした写し）では、移動の理由を主張する文はすべて落ちる', () => {
    const hh = h();
    const text = migrationText(hh.migrations![0], label());
    const stripped: History = { ...hh, migration: undefined, migrations: undefined, migrationTurns: undefined };
    expect(auditMigrationClaim(stripped, { index: 0, text }, label()).grade).toBe('mismatch');
    expect(auditMigrationClaim(plainHist('isekai'), { index: 0, text }, label()).grade).toBe('mismatch');
    expect(migrationClaims(plainHist('isekai'), label())).toEqual([]);
    // 凶作の州の一覧を持たない古い写しでは、飢饉の移動は照合できない（記録どおりとは言わない）
    const kf = firstOf(hh, (x) => x.cause === 'famine');
    if (kf >= 0) {
      const old: History = { ...hh, migrationTurns: hh.migrationTurns!.map((t) => ({ ...t, faminePlaces: undefined })) };
      expect(auditMigrationClaim(old, { index: kf, text: migrationText(hh.migrations![kf], label()) }, label()).grade).toBe('unverifiable');
    }
  }, 600_000);
});

// ------------------------------------------------------------------ 4. 既定の歴史・版・乱数
describe('4. 版 29（22 周目追補）: 既定で移動を計算し、移動なし（migration: false）の歴史は 21 周目と同じ', () => {
  it('版 29・乱数版 4。既定の歴史は移動ありの歴史と同じで、移動なしの歴史に移動の項目はなく、戦争の数は 17〜21 周目と同じ', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(29); // 次の作業 23 周目で 30（nextP23.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBe(4);
    for (const seed of SEEDS) {
      // 既定（options なし）は移動を計算する（キャッシュは既定の設定の歴史を共有する）
      const d = simulateHistory(worldOf(seed));
      expect(d.migration).toBe(true);
      expect(d.migrations).toEqual(migHist(seed).migrations);
      const h = plainHist(seed);
      expect(h.migration).toBeUndefined();
      expect(h.migrations).toBeUndefined();
      expect(h.events.filter((e) => e.kind === 'war').length).toBe(WARS[seed]);
    }
  }, 600_000);

  it('移動の計算は乱数を引かず、魔族の人口・海の移動を扱わない（migration.ts のソース）', () => {
    const src = readFileSync(new URL('../migration.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/^import /m);
    expect(src).not.toMatch(/rng|Math\.random/);
    expect(src).toMatch(/kind !== 'sea'/);
    const hs = readFileSync(new URL('../history.ts', import.meta.url), 'utf8');
    const at = hs.indexOf('// ---- 2b. 陸の人の移動');
    expect(at).toBeGreaterThan(0);
    // 次の作業 53 周目: 移動の後に疫病の段（2c。専用の乱数の列）が入ったので、移動の段だけを見る
    expect(hs.indexOf('// ---- 2c. 疫病', at)).toBeGreaterThan(at);
    expect(hs.slice(at, hs.indexOf('// ---- 2c. 疫病', at))).not.toMatch(/trng|rng\.|Math\.random|demon/i);
  });
});
