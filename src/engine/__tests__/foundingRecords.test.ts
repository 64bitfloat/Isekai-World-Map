// 次の作業 5 周目: 設定整合性 優先度 3（建国経緯と出来事記録、監査 C13・C14）
// C13: すべての国に、成立の年の成立の出来事（建国・独立・内戦・中央崩壊）があること。監査の 126 件はすべて中央崩壊で立った国で、
//      監査条件の種類（found/secession/civilwar）に collapse が入っていなかった（記録の欠落ではない）。
// C14: 成立の年の記録で首都が起源の州でない国は、成立と同じターンに首都を失った国。崩壊しなかった国の遷都は記録がなかったので、
//      出来事の種類「遷都」（relocate）を記録の追加だけで足した（歴史エンジン版 19。乱数・州の所有・首都は版 18 と同じ）
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, foundingCapital, simulateHistory, snapshotAt, type HistEvent, type History } from '../history';
import { branchIssues, expectedTitle, nextCapitalLoss, verifyEventRecord } from '../claimAudit';
import { CLAIM_TEMPLATES } from '../claimTemplates';
import { TEMPLATE_SUPPORT } from '../claimTemplateSupport';
import { capitalMoves } from '../capitals';
import { arcaneFoundingNote, nationTraits } from '../nationTraits';

const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 })));
  return histories.get(seed)!;
};
/** 成立の年の、その国が成立した出来事（建国・独立は主体、内戦・中央崩壊は分立した国の一覧） */
const foundingEvents = (h: History, id: number) => h.events.filter((e) => e.year === h.polities[id].founded && (
  ((e.kind === 'found' || e.kind === 'secession') && e.polities[0] === id)
  || ((e.kind === 'civilwar' || e.kind === 'collapse') && (e.split?.parties.includes(id) ?? false))));
const byIdOf = (e: HistEvent) => new Map((e.facts ?? []).map((f) => [f.id ?? '', f]));

describe('C13 成立の出来事の記録', () => {
  it.each(['isekai', 'alpha'])('%s: すべての国に、成立の年の成立の出来事（建国・独立・内戦・中央崩壊）がちょうど 1 つある', (seed) => {
    const h = hist(seed);
    let collapseBorn = 0;
    for (const p of h.polities) {
      const evs = foundingEvents(h, p.id);
      expect(evs.length, `${p.name}（polity:${p.id}・成立 ${p.founded} 年）`).toBe(1);
      // 建国は親なし、独立・分立は親（分離元）が出来事の元の国
      const e = evs[0];
      if (e.kind === 'found') expect(p.parent).toBe(-1);
      else if (e.kind === 'secession') expect(p.parent).toBe(e.polities[1]);
      else { expect(p.parent).toBe(e.split!.from); if (e.kind === 'collapse') collapseBorn++; }
    }
    // 監査 C13 の該当（中央崩壊で立った国）が実際にあること（空振りしない）
    expect(collapseBorn).toBeGreaterThan(0);
  });
});

describe('C14 遷都の記録（relocate）', () => {
  it('歴史エンジン版 19・乱数版 3（記録の追加だけ。乱数の引き方は変えない）', () => {
    // 次の作業 6 周目で 20（地形モデル 3 の生成の調整）。今の版の固定は terrainP6.test.ts に移した
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(19);
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
  });

  it('首都を失って崩壊も滅亡もしなかった回数だけ遷都の記録があり、題・段・分岐の結果がすべて照合される', () => {
    const h = hist('isekai');
    // 次の作業 8 周目: 首都の適合度の天秤による遷都（relocation = chosen）も同じ種類「遷都」で記録する。首都を失った遷都（lost）の数は従来どおり
    const all = h.events.map((e, k) => ({ e, k })).filter((x) => x.e.kind === 'relocate');
    const rel = all.filter((x) => x.e.relocation !== 'chosen');
    expect(rel.every((x) => x.e.relocation === 'lost')).toBe(true);
    expect(rel.length).toBe(h.diag.capitalLost - h.diag.collapse);
    expect(rel.length).toBeGreaterThan(5);
    let ended = 0, movedAgain = 0, byNext = 0;
    for (const { e, k } of rel) {
      expect(expectedTitle(h, e)).toBe(e.title);
      const v = verifyEventRecord(h, k);
      expect(v.titleProblem, e.title).toBeNull();
      const b = e.polities[0];
      // 次の作業 22 周目追補: 同じターンの次に首都を失わせた出来事の記録（遷都・中央崩壊の占領の計算値の州、滅亡・併合の lostCapital。版 29）が
      // この遷都先を示し、同じターンの移転で遷都先がこの国から占領した国へ移っていれば、遷都先は照合済み。
      // このとき段はすべて照合され（照合できない段 0、分岐の巻き添えもなし）、遷都先の段は計算済みの歴史に入る
      const nx = snapshotAt(h, e.year).capital[b] !== e.province ? nextCapitalLoss(h, k, b) : null;
      if (nx && nx.province === e.province) {
        byNext++;
        expect(v.unverified, e.title).toEqual([]);
        expect(v.computed.some((t) => t.endsWith('に遷都する')), e.title).toBe(true);
        const br = branchIssues(e, byIdOf(e), (p) => h.polities[p]?.name ?? '', h)!;
        expect(br.checked).toBe(true);
        expect(br.problems).toEqual([]);
        continue;
      }
      // 次の作業 6 周目: 遷都した国が同じターンの後の出来事（併合・滅亡）でなくなった場合は、この年の記録に首都がなく、遷都先の段は照合できない段に分かれる
      // （isekai の地形モデル 3 の調整後の歴史で 2 件）。前提（国の滅亡の年がこの年・この年の記録に首都がない・後に併合・滅亡の出来事がある）を確かめ、
      // それ以外の照合できない段は 0 のまま
      if (h.polities[b].fell === e.year && !(snapshotAt(h, e.year).capital[b] >= 0)) {
        ended++;
        expect(h.events.some((x, j) => j > k && x.year === e.year && (x.kind === 'annex' || x.kind === 'fall') && x.outcome?.loser === b), e.title).toBe(true);
        expect(v.unverified.some((u) => u.text.endsWith('に遷都する')), e.title).toBe(true);
        // 照合できない理由は、この場合の理由（と、分岐の結果を出来事の単位で扱うための巻き添え「分岐の結果をすべて照合できなかった」）だけ
        for (const u of v.unverified) expect(u.reason, e.title).toMatch(/分岐の結果をすべて照合できなかった|同じターンの後の出来事（併合・滅亡）で国がなくなり/);
        const br = branchIssues(e, byIdOf(e), (p) => h.polities[p]?.name ?? '', h)!;
        expect(br.problems).toEqual([]);
        expect(br.unverifiable!.some((x) => x.includes('同じターンの後の出来事（併合・滅亡）で国がなくなり'))).toBe(true);
        continue;
      }
      // 次の作業 9 周目: 同じターンに首都を何度も失い、遷都を重ねた国（版 23 の isekai: ヴェラムナードゥが 820 年に 3 回）は、前の遷都の遷都先を
      // この年の記録の首都では確かめられない。前提（同じ年・同じ国の後の遷都があり、この年の記録の首都がその後の遷都先で、この遷都先とは違う）を確かめ、
      // 照合できない理由はこの場合の理由と巻き添えだけ。分岐の結果の問題は 0 のまま
      // 次の作業 11 周目: 後の出来事が同じ国の中央崩壊（split.from = この国。残る州で首都を選び直し、崩壊の記録の province が新しい首都）の場合も同じ扱い
      // （版 25 の isekai: カチが 1800 年に遷都した後、同じターンに中央崩壊）。前提は同じく、この年の記録の首都が最後の移動先でこの遷都先と違うこと
      const movesCapital = (x: HistEvent) => (x.kind === 'relocate' && x.polities[0] === b) || (x.kind === 'collapse' && x.split?.from === b);
      const laterMove = h.events.find((x, j) => j > k && x.year === e.year && movesCapital(x));
      if (laterMove && snapshotAt(h, e.year).capital[b] !== e.province) {
        movedAgain++;
        const lastMove = h.events.filter((x, j) => j > k && x.year === e.year && movesCapital(x)).at(-1)!;
        expect(snapshotAt(h, e.year).capital[b], e.title).toBe(lastMove.province);
        expect(v.unverified.some((u) => u.text.endsWith('に遷都する')), e.title).toBe(true);
        for (const u of v.unverified) expect(u.reason, e.title).toMatch(/分岐の結果をすべて照合できなかった|同じターンの後の出来事でまた首都が動き/);
        const br = branchIssues(e, byIdOf(e), (p) => h.polities[p]?.name ?? '', h)!;
        expect(br.problems).toEqual([]);
        continue;
      }
      expect(v.unverified, e.title).toEqual([]);
      expect(v.computed.some((t) => t.endsWith('に遷都する'))).toBe(true);
      // 首都の選び方・崩壊の判定はモデルの規則の段（計算済みの歴史として断定しない）
      // 次の作業 8 周目: 遷都先は首都の適合度の最も高い州（版 21 までは人口の最も多い州）
      expect(v.interpretive.some((x) => x.text.includes('首都の適合度') && x.text.includes('最も高い州へ首都を移す'))).toBe(true);
      const br = branchIssues(e, byIdOf(e), (p) => h.polities[p]?.name ?? '', h)!;
      expect(br.checked).toBe(true);
      expect(br.problems).toEqual([]);
      // 遷都先は、残った州の一覧にあり、この年の記録の首都（同じターンの後でまた動いた場合を除く）
      expect(snapshotAt(h, e.year).capital[e.polities[0]]).toBe(e.province);
    }
    expect(ended).toBeLessThanOrEqual(3);
    expect(movedAgain).toBeLessThanOrEqual(3);
    console.info(`[foundingRecords] 首都を失った遷都 ${rel.length} 件: 次の首都の喪失の記録で照合 ${byNext}・国がなくなり照合できない ${ended}・また首都が動き照合できない ${movedAgain}`);
  });

  it('定型文の一覧と意味の対応に、遷都の 7 つの段がある（すべて record で主張ごとの検査つき）', () => {
    // 首都を失った遷都の 3 つ（「→ {州}に遷都する」は天秤による遷都と共通）と、次の作業 8 周目の天秤による遷都の 4 つ
    expect([...(CLAIM_TEMPLATES.relocate ?? [])].sort()).toEqual(Object.keys(TEMPLATE_SUPPORT.relocate ?? {}).sort());
    expect(CLAIM_TEMPLATES.relocate?.length).toBe(7);
    for (const s of Object.values(TEMPLATE_SUPPORT.relocate ?? {})) {
      expect(s.verdict).toBe('record');
      expect(s.claims?.some((c) => c.check === 'branch')).toBe(true);
    }
  });

  it('反例: 遷都先・崩壊の判定・占領した国を書き換えると、分岐の結果の照合で問題になる', () => {
    const h = hist('isekai');
    const k = h.events.findIndex((e) => e.kind === 'relocate' && e.relocation === 'lost');
    const e = h.events[k];
    const name = (p: number) => h.polities[p]?.name ?? '';
    // 遷都先の州を別の州に
    const other = h.map.provinces.findIndex((_, i) => i !== e.province);
    const moved = { ...e, province: other };
    expect(branchIssues(moved, byIdOf(moved), name, h)!.problems.length).toBeGreaterThan(0);
    // 占領した国を別の国に
    const third = h.polities.findIndex((p) => !e.polities.includes(p.id));
    const swapped = { ...e, polities: [e.polities[0], third] };
    expect(branchIssues(swapped, byIdOf(swapped), name, h)!.problems.length).toBeGreaterThan(0);
    // 中央崩壊の判定のある遷都で、乱数を崩壊する側に
    const kr = h.events.findIndex((x) => x.kind === 'relocate' && (x.facts ?? []).some((f) => f.label.startsWith('中央崩壊の乱数')));
    if (kr >= 0) {
      const x = h.events[kr];
      const facts = (x.facts ?? []).map((f) => (f.label.startsWith('中央崩壊の乱数') ? { ...f, value: 0 } : f));
      const bad = { ...x, facts };
      expect(branchIssues(bad, byIdOf(bad), name, h)!.problems.some((p) => p.problem.includes('崩壊しない判定'))).toBe(true);
    }
  });

  // 次の作業 53 周目（版 35）: 疫病で歴史が変わり、delta に該当の国がなくなったので、同じ条件の該当がある bravo（3 か国）に替えた
  it.each(['alpha', 'bravo'])('%s: 成立の年の記録で首都が起源の州でない国は、首都の変遷に起源の州からの移動が出て、遷都・中央崩壊の記録を根拠にする', (seed) => {
    const h = hist(seed);
    // 次の作業 9 周目（版 23）: 独立した国の成立時の首都は、独立した州の最適合地（独立の出来事の capital）で、独立の核（起源の州）と違うことがある。
    // それは移動ではないので、移動の起点は成立時の首都（foundingCapital。建国・分立・首都 = 核の独立は起源の州のまま）にする。
    // 核と首都が違うだけの国は、首都の変遷に移動を出さないことを別に確かめる
    let n = 0;
    for (const p of h.polities) {
      const s = snapshotAt(h, p.founded);
      const seat = foundingCapital(h, p.id);
      if (s.year !== p.founded || !(s.capital[p.id] >= 0)) continue;
      if (s.capital[p.id] === seat) {
        if (seat !== p.originProvince) expect(capitalMoves(h, p.id, p.founded).moves.some((m) => m.year === p.founded), p.name).toBe(false);
        continue;
      }
      n++;
      const m = capitalMoves(h, p.id, p.founded).moves[0];
      expect(m, p.name).toBeDefined();
      expect([m.year, m.from, m.to]).toEqual([p.founded, seat, s.capital[p.id]]);
      // 監査の 12 件はすべて成立と同じターンの戦争で起源の州を失い、遷都か中央崩壊の記録がある
      expect(m.reasons.some((c) => c.nature === 'computed' && /年の出来事「.+の(遷都|中央崩壊)/.test(c.text)), p.name).toBe(true);
      expect(m.reasons.some((c) => c.nature === 'inference')).toBe(false);
    }
    expect(n).toBeGreaterThan(0);
  });
});

// 次の作業 5 周目の残り（4 周目の持ち越し）: 監査 C01/C26（魔導国なのに魔法をほとんど使わない）と C03（特化が魔導産業なのに魔石の配分が 5% 未満）の表示説明。
// 分類・政体の判定は変えず、成立時の根拠と現状の区別・魔導産業の富の出どころを書く
describe('C01/C26・C03 の表示説明', () => {
  // 次の作業 6 周目: 地形モデル 3 の調整後の delta には該当する国がなくなった（空振りさせないため、該当のある iota に替えた）
  // 次の作業 8 周目: 首都の適合度で歴史が変わり、charlie に該当の国がなくなったので bravo に替えた（該当は bravo・iota・gamma に各 1 件）
  // 次の作業 9 周目: 独立の首都の選び方（版 23）で歴史が変わり、bravo に該当の国がなくなったので gamma に替えた（gamma・golf・hotel に各 1 件。条件・検査は同じ）
  // 次の作業 11 周目: 乾燥地の水の上限（版 25）で歴史が変わり、gamma に該当の国がなくなったので delta に替えた（版 25 の該当は delta・iota に各 1 件。条件・検査は同じ）
  // 次の作業 17 周目: 近海の時代絞り（版 28）で歴史が変わり、delta に該当の国がなくなったので bravo に替えた（該当は bravo 2 件・iota 1 件。条件・検査は同じ）
  // 次の作業 22 周目追補2: 移動の既定オン（版 29）で bravo・iota に該当がなくなった。27 シード × 1000・2000・3000 年を探し、既定の地形の該当は
  // charlie 2 件（2000 年スレイヴィク・3000 年ドヘド）・uniform 2 件・nova 3 件・yankee 2 件・india 2 件ほか。2 つの it を charlie・uniform にし、
  // その歴史に該当がなければ固定の順の候補から最初に該当のある歴史を使う（loopR8 の遺跡と同じ形。条件・検査は同じ）
  const ARCANE_FALLBACK = ['nova', 'yankee', 'india', 'bravo', 'iota'];
  const arcaneCases = (seed: string) => {
    const h = hist(seed);
    let n = 0;
    for (const year of [1000, 2000, 3000]) {
      const s = snapshotAt(h, year);
      for (let id = 0; id < s.capital.length; id++) {
        if (s.capital[id] < 0) continue;
        const p = h.polities[id];
        const tr = nationTraits(h, id, year);
        if (!tr) continue;
        const note = arcaneFoundingNote(h, id, year, tr.magic.facts[0].value);
        if (p.kind !== 'arcane') { expect(note).toBeNull(); continue; }
        if (tr.magic.kind !== 'little') { expect(tr.magic.chain.some((t) => t.includes('魔導国の名は'))).toBe(false); continue; }
        n++;
        expect(tr.magic.chain.some((t) => t.includes(`${p.founded} 年の成立時に起源の州（州 #${p.originProvince}）`))).toBe(true);
        // 政体を変えないことはモデルの規則の段（計算済みと断定しない）
        expect(note!.find((c) => c.text.includes('政体は成立の時に決め'))?.nature).toBe('model');
        const owned = s.owner[p.originProvince] === id;
        expect(note!.some((c) => c.text.includes(owned ? '起源の州は領内にあり' : '領内にない'))).toBe(true);
      }
    }
    return n;
  };
  it.each(['charlie', 'uniform'])('%s（なければ固定の順の候補）: 魔導国で魔法をほとんど使わない国は、政体名の根拠（成立の年の起源の州）と現状を分けて書く', (seed) => {
    let n = 0;
    const tried: string[] = [];
    for (const sd of [seed, ...ARCANE_FALLBACK]) {
      tried.push(sd);
      n = arcaneCases(sd);
      if (n > 0) break;
    }
    if (tried.length > 1) console.info(`[foundingRecords] 魔導国の例: ${seed} に該当がないため ${tried[tried.length - 1]} の歴史を使う`);
    expect(n, `${tried.join('・')} のどの歴史にも該当がない`).toBeGreaterThan(0);
  }, 600_000);

  // 次の作業 22 周目追補2: 移動の既定オン（版 29）で echo に該当がなくなった。27 シードの走査で既定の地形の該当は delta 13 件・india 22 件・lima 13 件など多数。
  // delta を先に、なければ固定の順の候補から最初に該当のある歴史を使う（条件・検査は同じ）
  const MAGI_SEEDS = ['delta', 'india', 'lima', 'alpha', 'echo'];
  it('delta（なければ固定の順の候補）: 特化が魔導産業で魔石の配分が 5% 未満の国は、魔導産業の富に魔族の魔法が入ることを書く', () => {
    let n = 0;
    const tried: string[] = [];
    for (const seed of MAGI_SEEDS) {
      tried.push(seed);
      n = magiCases(seed);
      if (n > 0) break;
    }
    expect(n, `${tried.join('・')} のどの歴史にも該当がない`).toBeGreaterThan(0);
  }, 600_000);
  function magiCases(seed: string): number {
    const h = hist(seed);
    let n = 0;
    for (const year of [1000, 2000, 3000]) {
      const s = snapshotAt(h, year);
      for (let id = 0; id < s.capital.length; id++) {
        if (s.capital[id] < 0) continue;
        const tr = nationTraits(h, id, year);
        if (!tr || tr.industry.category !== 'magi' || s.crystalUse[id] >= 0.05) continue;
        n++;
        expect(tr.claims.flat().map((c) => c.text).join('')).toContain('魔導産業の富には魔族の魔法');
      }
    }
    return n;
  }
});
