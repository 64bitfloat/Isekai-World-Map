// 次の作業 2 周目: 設定整合性 優先度 2（教国・国教の表示説明。表示層のみ）
// 監査 C07（教国なのに首都の信仰が泉・魔導系でない）・C11/C12（代理表示と領内の多数派が違う）・C22（泉・魔導系の国教でマナが薄い）を、
// 件数ではなく「説明が出るか」で確かめる。歴史の計算は変えないので、エンジン版は据え置き（18）
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, politiesAt, simulateHistory, snapshotAt, type History, type KindBasis, type PolityKind, type Snapshot } from '../history';
import { LOW_MANA_INDEX, MAJORITY_TIE, faithNotes, isSpiritualFaith, nationManaIndex, proxyMajority, theocracyWhy, type FaithNoteKind } from '../faithNotes';
import { nationTraits } from '../nationTraits';

const YEARS = [1000, 2000, 3000];
const histories = new Map<string, History>();
const hist = (seed: string, terrainVersion?: 2) => {
  const key = terrainVersion ? `${seed}|t${terrainVersion}` : seed;
  if (!histories.has(key)) histories.set(key, simulateHistory(generateWorld(terrainVersion ? { seed, terrainVersion } : { seed })));
  return histories.get(key)!;
};
/**
 * 特定の事例（charlie の聖都の教国、bravo の泉の信仰など）を使う試験は、事例を見つけた地形モデル 2 の世界に固定する
 * （次の作業 4 周目で既定が版 3 になり、同じシードでも別の大陸・歴史になったため。試すのは表示の関数で、世界には依らない）。
 * 監査の該当例すべてを確かめる試験は既定（版 3）の世界で回す
 */
const hist2 = (seed: string) => hist(seed, 2);
const kinds = (h: History, id: number, year: number) => faithNotes(h, id, year).map((n) => n.kind);
const capRelKind = (h: History, s: Snapshot, id: number) => {
  const r = s.religion[s.capital[id]];
  return r >= 0 ? h.religions[r].kind : null;
};

/** 国 id の政体・成立理由を差し替えた歴史（表示の関数だけを試す作り物。元の歴史は変えない） */
function withPolity(h: History, id: number, o: { kind?: PolityKind; basis?: KindBasis[] | undefined }): History {
  const polities = h.polities.map((p) => (p.id === id ? { ...p, ...('kind' in o ? { kind: o.kind! } : {}), ...('basis' in o ? { basis: o.basis } : {}) } : p));
  return { ...h, polities };
}
/** マナ指数をすべて v にした歴史（表示の関数だけを試す作り物） */
function withMana(h: History, v: number): History {
  return { ...h, world: { ...h.world, mana: { ...h.world.mana, index: new Float32Array(h.world.mana.index.length).fill(v) } } };
}
/** ある年の首都州の宗教を r に差し替えた歴史（作り物） */
function withCapitalReligion(h: History, id: number, year: number, r: number): History {
  const s = snapshotAt(h, year);
  const religion = Int16Array.from(s.religion);
  religion[s.capital[id]] = r;
  return { ...h, snapshots: h.snapshots.map((x) => (x === s ? { ...x, religion } : x)) };
}

/** 作り物のスナップショット（proxyMajority の単体試験） */
const fakeSnap = (owner: number[], population: number[]) => ({ owner: Int16Array.from(owner), population: Float64Array.from(population) }) as unknown as Pick<Snapshot, 'owner' | 'population'>;

describe('代理表示と多数派の比較（proxyMajority）', () => {
  it('首都州の値が領内で最も多ければ違わない。少なければ違う（人口加重）', () => {
    const s = fakeSnap([0, 0, 0, 1], [100, 300, 50, 999]);
    // 州 0（首都）: 値 5、州 1: 値 7、州 2: 値 5。州 3 は他国
    const differ = proxyMajority(s, [5, 7, 5, 5], 0, 0);
    expect(differ.capital).toBe(5);
    expect(differ.top).toBe(7);
    expect(differ.topShare).toBeCloseTo(300 / 450, 9);
    expect(differ.capitalShare).toBeCloseTo(150 / 450, 9);
    expect(differ.differs).toBe(true);
    const same = proxyMajority(s, [7, 7, 5, 5], 0, 0);
    expect(same.differs).toBe(false);
    expect(same.capitalShare).toBeCloseTo(400 / 450, 9);
  });

  it('宗教なし・民族なし（-1）も 1 つの値として数える（国の表示の構成・国教と違う信仰の割合と同じ数え方）', () => {
    const s = fakeSnap([0, 0, 0], [100, 300, 50]);
    // 首都に宗教がなく、領内の多数派は宗教 2 → 違う
    expect(proxyMajority(s, [-1, 2, 2], 0, 0)).toMatchObject({ capital: -1, top: 2, differs: true });
    // 首都は宗教 2、領内の多数派は宗教なし → 違う
    expect(proxyMajority(s, [2, -1, -1], 0, 0)).toMatchObject({ capital: 2, top: -1, differs: true });
    // どちらも宗教なし → 違わない
    expect(proxyMajority(s, [-1, -1, 3], 0, 0).differs).toBe(false);
  });

  it(`多数派が定まらない（最大の値と同率、差 ${MAJORITY_TIE} 以下）なら、首都州の値が同率の 1 つなら違うとしない`, () => {
    const s = fakeSnap([0, 0], [500, 500]);
    const r = proxyMajority(s, [1, 2], 0, 0);
    expect(r.tie).toBe(true);
    expect(r.differs).toBe(false);
    // 首都の値が同率の 2 つのどちらでもないなら違う（同率であることは tie で示す）
    const s3 = fakeSnap([0, 0, 0], [100, 450, 450]);
    const r3 = proxyMajority(s3, [1, 2, 3], 0, 0);
    expect(r3.tie).toBe(true);
    expect(r3.differs).toBe(true);
  });

  it('領内に人口がなければ比較しない', () => {
    expect(proxyMajority(fakeSnap([0], [0]), [1], 0, 0)).toMatchObject({ top: null, differs: false });
  });
});

describe('実生成の歴史: 監査の該当例すべてに説明が出て、該当しない国には出ない', () => {
  for (const seed of ['bravo', 'charlie']) {
    it(`${seed}: C07・C11・C12・C22 の該当と説明の有無が一致する`, () => {
      const h = hist(seed);
      const P = h.map.provinces;
      const hits = { c07: 0, c11: 0, c12: 0, c22: 0 };
      for (const year of YEARS) {
        const s = snapshotAt(h, year);
        for (const x of politiesAt(h, year)) {
          const id = x.id;
          const cap = s.capital[id];
          const k = kinds(h, id, year);
          const theo = h.polities[id].kind === 'theocracy';
          const rk = capRelKind(h, s, id);
          // 1. 教国の成立理由は教国にだけ、ずれの注意は首都の信仰が泉・魔導系でない教国にだけ出る（C07）
          expect(k.includes('theocracyOrigin')).toBe(theo);
          expect(k.includes('theocracyFaith')).toBe(theo && !isSpiritualFaith(rk));
          if (theo && !isSpiritualFaith(rk)) hits.c07++;
          // 2. 代理表示: 監査と同じ人口加重の多数派（宗教なしを除く監査の条件）で違えば、説明が出る（C11・C12）
          const tally = (arr: Int16Array) => {
            const m = new Map<number, number>();
            for (let i = 0; i < P.length; i++) if (s.owner[i] === id && arr[i] >= 0) m.set(arr[i], (m.get(arr[i]) ?? 0) + s.population[i]);
            return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
          };
          const majRel = tally(s.religion), majCul = tally(s.culture);
          const pmR = proxyMajority(s, s.religion, id, cap), pmC = proxyMajority(s, s.culture, id, cap);
          if (majRel !== undefined && s.religion[cap] >= 0 && s.religion[cap] !== majRel) {
            hits.c12++;
            // 同率の幅の中（端数の差）だけは出さない
            expect(k.includes('religionProxy') || !pmR.differs).toBe(true);
          }
          if (majCul !== undefined && s.culture[cap] >= 0 && s.culture[cap] !== majCul) {
            hits.c11++;
            expect(k.includes('languageProxy') || !pmC.differs).toBe(true);
          }
          expect(k.includes('religionProxy')).toBe(pmR.differs);
          expect(k.includes('languageProxy')).toBe(pmC.differs);
          // 3. 泉・魔導系の国教で領内のマナが薄い（C22）: 教国は教国の説明に、それ以外は国教の説明に出る
          const mana = nationManaIndex(h, s, id);
          const c22 = isSpiritualFaith(rk) && mana < LOW_MANA_INDEX;
          if (c22) hits.c22++;
          expect(k.includes('spiritualMana')).toBe(c22 && !theo);
          expect(k.includes('theocracyMana')).toBe(theo && mana < LOW_MANA_INDEX);
        }
      }
      // 該当例が実際にあること（表示の確認が空振りしていない）
      expect(hits.c07 + hits.c12 + hits.c11 + hits.c22).toBeGreaterThan(0);
    });
  }

  // 次の作業 11 周目: 乾燥地の水の上限（版 25）で歴史が変わり、bravo 1000 年に該当の教国がなくなったので、同じ条件（既定の地形・1000 年）で該当のある golf に替えた
  // 次の作業 52 周目: 大噴火（版 34）で golf 1000 年に該当の教国がなくなったので、同じ条件（既定の地形・1000 年）で該当のある alpha（2 か国）に替えた
  it('alpha 1000 年: 聖地から生まれた教国で、建国の時から首都が祖霊・精霊信仰の国に、ずれと記録の根拠が出る', () => {
    const h = hist('alpha');
    const s = snapshotAt(h, 1000);
    const theo = politiesAt(h, 1000).filter((x) => h.polities[x.id].kind === 'theocracy' && capRelKind(h, s, x.id) === null);
    expect(theo.length).toBeGreaterThan(0);
    for (const x of theo) {
      const n = faithNotes(h, x.id, 1000).find((y) => y.kind === 'theocracyFaith')!;
      expect(n.body).toContain('泉の信仰・魔導の学派ではない');
      expect(n.body).toContain('祖霊・精霊信仰');
      // 根拠: 改宗の記録か、建国の時の首都の信仰か、首都の移動か、辿れないことのどれかを書く
      expect(n.body).toMatch(/記録では|建国の時から|首都が移った|記録から辿れない/);
      // 成立理由は記録から（建国の年と核）
      const o = faithNotes(h, x.id, 1000).find((y) => y.kind === 'theocracyOrigin')!;
      expect(o.nature).toBe('computed');
      expect(o.body).toContain(`${h.polities[x.id].founded} 年`);
    }
  });

  // 次の作業 9 周目: 独立の首都の選び方（版 23）で歴史が変わり、charlie（版 2）1000 年に該当の教国がなくなったので、同じ条件（地形モデル 2・1000 年）で
  // 該当のある hotel に替えた（条件・検査は同じ）
  // 次の作業 11 周目: 版 25 で hotel（版 2）1000 年に該当の教国がなくなったので、同じ条件（地形モデル 2・1000 年）で該当のある zulu に替えた
  // （版 2 の 20 シード余りを探して 1000 年の該当は zulu の 1 件だけ）
  // 次の作業 22 周目追補2: 移動の既定オン（版 29）で zulu（版 2）1000 年に該当がなくなった。27 シード × 地形版 2・3 × 1000・2000・3000 年を探し、
  // 同じ条件（地形モデル 2・1000 年）の該当は charlie のグルドランドだけだった（ほかは既定の地形の foxtrot・uniform・whiskey 1000 年など）。
  // 検査は表示の関数で移動と無関係だが、例は移動ありの歴史から取る: 固定の順の候補（地形モデル 2 の 1000 年を先に）から最初に該当のある歴史を使う（loopR8 の遺跡と同じ形）
  const HOLY_CANDIDATES: { seed: string; tv?: 2 }[] = [{ seed: 'charlie', tv: 2 }, { seed: 'zulu', tv: 2 }, { seed: 'foxtrot' }, { seed: 'uniform' }, { seed: 'whiskey' }, { seed: 'yankee' }, { seed: 'juliet' }]; // yankee・juliet は次の作業 49 周目（版 31）で追加（前の候補に該当がなくなった。yankee ダフェン・juliet チュクス）
  it('聖都から生まれ、今もその宗教（天空神など）を奉じる教国（1000 年、候補の最初の該当）は「ずれ」ではなく奉じる宗教の説明になる', () => {
    const holyCases = (h: History) => {
      const s = snapshotAt(h, 1000);
      return politiesAt(h, 1000).filter((x) => {
        const p = h.polities[x.id];
        const r = s.religion[s.capital[x.id]];
        return p.kind === 'theocracy' && (p.basis ?? []).includes('holyCity') && r >= 0 && h.religions[r].origin === p.originProvince && !isSpiritualFaith(h.religions[r].kind);
      });
    };
    let h!: History, cases: ReturnType<typeof holyCases> = [];
    for (const c of HOLY_CANDIDATES) {
      h = hist(c.seed, c.tv);
      cases = holyCases(h);
      if (cases.length) break;
    }
    expect(cases.length, `${HOLY_CANDIDATES.map((c) => `${c.seed}${c.tv ? '（版 2）' : ''}`).join('・')} の 1000 年に該当の教国がない`).toBeGreaterThan(0);
    for (const x of cases) {
      const n = faithNotes(h, x.id, 1000).find((y) => y.kind === 'theocracyFaith')!;
      expect(n.body).toContain('聖都の権威から生まれ');
      expect(n.body).not.toContain('泉の信仰・魔導の学派ではない');
    }
  });

  it('同じ州で宗教が 2 つ生まれていても、成立の時に奉じていた方を聖都の宗教とする（次の作業 51 周目で見つかった不具合）', () => {
    // 記録に、同じ州で先に生まれた別の宗教を作って確かめる（実例: 版 33 の charlie（版 2）650 年 ラソン）
    // 次の作業 53 周目: 疫病（版 35）で delta に聖都から生まれた教国がなくなったので、同じ条件の該当がある bravo（970 年 トラペア）に替えた
    const h = hist('bravo');
    const p = h.polities.find((x) => x.kind === 'theocracy' && x.basis?.includes('holyCity') && snapshotAt(h, x.founded).religion[x.originProvince] > 0)!;
    const k = snapshotAt(h, p.founded).religion[p.originProvince];
    expect(h.religions[k].origin).toBe(p.originProvince);
    const twin = { ...h, religions: h.religions.map((r, i) => (i === 0 ? { ...r, name: '先に生まれた信仰', origin: p.originProvince, founded: 0 } : r)) } as History;
    const o = faithNotes(twin, p.id, p.founded).find((y) => y.kind === 'theocracyOrigin')!;
    expect(o.body).toContain(`${h.religions[k].name}`);
    expect(o.body).not.toContain('先に生まれた信仰');
  });

  it('代理の明示の割合は、国教と違う信仰の割合（国の表示）の補数と四捨五入まで一致する', () => {
    const h = hist('bravo');
    for (const year of YEARS) {
      const s = snapshotAt(h, year);
      for (const x of politiesAt(h, year)) {
        const n = faithNotes(h, x.id, year).find((y) => y.kind === 'religionProxy');
        if (!n) continue;
        const cap = s.capital[x.id];
        let tot = 0, other = 0;
        for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === x.id) { tot += s.population[i]; if (s.religion[i] !== s.religion[cap]) other += s.population[i]; }
        const heresyPct = Math.round((other / tot) * 100);
        expect(n.body).toContain(`首都州の信仰は住民の約 ${100 - heresyPct}%`);
        expect(n.body).toContain('による代理');
      }
    }
  });

  it('領内のマナ指数は国の特色（nationTraits）の値と同じ式', () => {
    const h = hist('bravo');
    for (const year of [1000, 3000]) {
      const s = snapshotAt(h, year);
      for (const x of politiesAt(h, year)) expect(nationManaIndex(h, s, x.id)).toBeCloseTo(nationTraits(h, x.id, year)!.geography.manaIndex, 9);
    }
  });
});

describe('作り物の条件: 教国・マナの薄さの説明の出し分け', () => {
  /**
   * charlie 1000 年の、首都の信仰が泉・魔導系でない教国（地形モデル 2 の世界: 泉の信仰がある歴史）。
   * 次の作業 8 周目に首都の適合度で歴史が変わり、bravo（版 2）の歴史に泉の信仰が現れなくなったので charlie（版 2）に移した（試すのは表示の関数）
   */
  // 次の作業 11 周目: 版 25 で charlie（版 2）1000 年に該当の教国がなくなったので、同じ条件（版 2・1000 年・泉の信仰がある歴史）の alpha に移した
  // 次の作業 22 周目追補2: 移動の既定オン（版 29）で alpha（版 2）1000 年に該当がなくなった（例が見つからず全 6 件が失敗）。同じ条件（版 2・1000 年・泉の信仰がある歴史）の
  // 候補を固定の順に探し、最初に該当のある歴史を使う（27 シードの走査で該当は bravo・charlie・echo・foxtrot・nova・romeo の版 2。試すのは表示の関数で、検査は変えていない）
  const PICK_SEEDS = ['charlie', 'bravo', 'echo', 'foxtrot', 'alpha'];
  let pickMemo: { h: History; id: number } | null = null;
  const pick = () => {
    if (pickMemo) return pickMemo;
    for (const seed of PICK_SEEDS) {
      const h = hist2(seed);
      if (springRel(h) < 0) continue;
      const s = snapshotAt(h, 1000);
      const x = politiesAt(h, 1000).find((y) => h.polities[y.id].kind === 'theocracy' && !isSpiritualFaith(capRelKind(h, s, y.id)));
      if (x) return (pickMemo = { h, id: x.id });
    }
    throw new Error(`${PICK_SEEDS.join('・')}（版 2）の 1000 年に、泉の信仰がある歴史で首都の信仰が泉・魔導系でない教国がない`);
  };
  const springRel = (h: History) => h.religions.findIndex((r) => r.kind === 'spring');

  it('教国でない国には、教国の説明を出さない（同じ国の政体だけを王国に差し替え）', () => {
    const { h, id } = pick();
    const k = kinds(withPolity(h, id, { kind: 'kingdom' }), id, 1000);
    expect(k.filter((x) => x.startsWith('theocracy'))).toEqual([]);
  });

  it('首都の信仰が泉・魔導系の教国では、ずれの注意を出さない（成立理由は出す）', () => {
    const { h, id } = pick();
    const r = springRel(h);
    expect(r).toBeGreaterThanOrEqual(0);
    const k = kinds(withCapitalReligion(h, id, 1000, r), id, 1000);
    expect(k).toContain('theocracyOrigin');
    expect(k).not.toContain('theocracyFaith');
  });

  it(`領内のマナが薄い（< ${LOW_MANA_INDEX}）聖地の教国に、成立理由と今のマナのずれの説明が出る。濃ければ出ない`, () => {
    const { h, id } = pick();
    const thin = withPolity(withMana(h, 0.1), id, { basis: ['sanctuary'] });
    const n = faithNotes(thin, id, 1000).find((y) => y.kind === 'theocracyMana')!;
    expect(n.body).toContain('成立の核は聖地（マナの泉）だが、今の領内のマナは薄い');
    expect(n.body).toContain('（解釈）');
    // 数値・閾値は本文ではなくメタ・計算値に置く
    expect(n.body).not.toMatch(/\d\.\d/);
    expect(n.facts.some((f) => f.label.startsWith('領内のマナ指数') && f.value < LOW_MANA_INDEX)).toBe(true);
    expect(n.meta.join('')).toContain('仮置き');
    expect(kinds(withPolity(withMana(h, 2), id, { basis: ['sanctuary'] }), id, 1000)).not.toContain('theocracyMana');
  });

  it('聖都だけから生まれた教国でマナが薄いなら、成立の理由と食い違わないと書く。成立理由の記録がなければ条件の説明に留める', () => {
    const { h, id } = pick();
    const holy = faithNotes(withPolity(withMana(h, 0.1), id, { basis: ['holyCity'] }), id, 1000).find((y) => y.kind === 'theocracyMana')!;
    expect(holy.body).toContain('食い違わない');
    const old = faithNotes(withPolity(withMana(h, 0.1), id, { basis: undefined }), id, 1000);
    const origin = old.find((y) => y.kind === 'theocracyOrigin')!;
    expect(origin.nature).toBe('model');
    expect(origin.body).toContain('個別の根拠は記録に残っていない');
    expect(old.find((y) => y.kind === 'theocracyMana')!.body).toContain('記録から辿れない');
  });

  it('泉・魔導系の国教でマナが薄い（教国でない）国に説明が出て、濃ければ出ない。教国では教国の説明にまとめる', () => {
    const { h, id } = pick();
    const r = springRel(h);
    const base = withCapitalReligion(withPolity(h, id, { kind: 'kingdom' }), id, 1000, r);
    const thin = faithNotes(withMana(base, 0.1), id, 1000);
    const n = thin.find((y) => y.kind === 'spiritualMana')!;
    expect(n.body).toContain(`国教の${h.religions[r].name}はマナの泉を崇める信仰だが、今の領内のマナは薄い`);
    expect(n.body).toMatch(/生まれた州は(今も領内にある|今は領外にあり)/);
    // 発祥州のマナ指数で文が分かれる（濃くない発祥地を「マナの濃い土地で生まれた」と書かない）
    expect(n.body).toMatch(/(マナの濃い土地で生まれた信仰が.*（解釈）|信仰が生まれた州のマナも濃くはなく.*辿れない)/);
    expect(n.meta.join('')).toContain('仮置き');
    expect(kinds(withMana(base, 2), id, 1000)).not.toContain('spiritualMana');
    // 教国に戻すと、国教の説明ではなく教国のマナの説明に出る（重ねて出さない）
    const theo = kinds(withMana(withPolity(base, id, { kind: 'theocracy', basis: ['sanctuary'] }), 0.1), id, 1000);
    expect(theo).toContain('theocracyMana');
    expect(theo).not.toContain('spiritualMana');
  });

  it('作り物を作っても元の歴史は変わらない（表示の関数は純関数）', () => {
    const { h, id } = pick();
    const before = JSON.stringify(faithNotes(h, id, 1000));
    faithNotes(withMana(withPolity(h, id, { kind: 'kingdom' }), 0.1), id, 1000);
    expect(JSON.stringify(faithNotes(h, id, 1000))).toBe(before);
  });
});

describe('表示層のみ', () => {
  it('エンジン版は据え置き（歴史の計算は変えていない）', () => {
    // この周（次の作業 2 周目）では 18 のまま上げなかった。次の作業 5 周目で遷都の記録を足して 19 にした（版の固定は foundingRecords.test.ts）
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(18);
  });
  it('教国の成り立ちの句（魔物との関係の説明）は成立理由に合わせる。聖都だけの教国をマナの泉の聖地から生まれたと書かない', () => {
    expect(theocracyWhy(['sanctuary'])).toContain('マナの泉の聖地');
    expect(theocracyWhy(['holyCity'])).toBe('教国（宗教の聖都から生まれた国）');
    expect(theocracyWhy(['sanctuary', 'holyCity'])).toContain('聖地と宗教の聖都');
    expect(theocracyWhy(undefined)).toContain('聖地か聖都');
  });
  it('存在しない年の国には何も出さない', () => {
    const h = hist('bravo');
    const s = snapshotAt(h, 3000);
    const gone = h.polities.find((p) => s.capital[p.id] === undefined || s.capital[p.id] < 0)!;
    expect(faithNotes(h, gone.id, 3000)).toEqual([] as FaithNoteKind[]);
  });
});
