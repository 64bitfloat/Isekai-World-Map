// 次の作業 9 周目: 首都適合度の残り＋C08 の説明表示
//  1. 商業共和国なのに領内に水辺・灌漑の州がない国（監査 C08）の説明 merchantFoundingNote（成立時の根拠と現状の区別、起源の州の行方）
//  2. 独立した国の首都は、独立後の領内（独立した州の全体）を新国の政体の重みで評価した最適合地（Codex P1。エンジン版 23）
//  3. 首都の選び方の規則の文に、歴史の版（版 23・版 22・版 21 以前・不明）の区別を付ける（Codex P2）
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, foundingCapital, simulateHistory, snapshotAt, tradeAt, type Fact, type HistEvent, type History } from '../history';
import { bestOf, realmSuitability } from '../citySuitability';
import { branchIssues, verifyEventRecord } from '../claimAudit';
import { capitalInfo, capitalMoves, capitalRule, capitalRuleEra } from '../capitals';
import { merchantFoundingNote, merchantWaterProvince } from '../nationTraits';

const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 })));
  return histories.get(seed)!;
};
const byIdOf = (e: HistEvent) => new Map((e.facts ?? []).filter((f) => f.id).map((f) => [f.id!, f]));
const name = (h: History) => (p: number) => h.polities[p]?.name ?? '';

describe('版', () => {
  it('歴史エンジン版 23 以上・乱数版 3、歴史に計算の版を持つ（次の作業 10 周目で分立の拠点の選び方を変え版 24: nextP10.test.ts）', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(23);
    expect(HISTORY_RNG_VERSION).toBeGreaterThanOrEqual(3); // 次の作業 17 周目で 4（nextP17.test.ts で確かめる）
    expect(hist('isekai').engineVersion).toBe(HISTORY_ENGINE_VERSION);
  });
});

describe('C08: 水辺・灌漑の州を持たない商業共和国の説明（merchantFoundingNote）', () => {
  const YEARS = [500, 1000, 1500, 2000, 2500, 3000];
  // 次の作業 11 周目: 灌漑の基準と乾燥地の水の上限（版 25）で既定の地形の delta・echo に該当がなくなった（版 3 の 7 シード × 6 表示年で 0）。
  // delta・echo は「該当しない国は null」の検査として残し、該当の検査は該当の残る golf（地形モデル 2、1500 年 アリョウ）で行う
  const check = (seed: string, terrainVersion?: 2) => {
    const h = terrainVersion ? simulateHistory(generateWorld({ seed, terrainVersion })) : hist(seed);
    let hits = 0, merchants = 0;
    for (const year of YEARS) {
      const s = snapshotAt(h, year);
      for (let id = 0; id < s.capital.length; id++) {
        if (s.capital[id] < 0) continue;
        const pol = h.polities[id];
        const note = merchantFoundingNote(h, id, year);
        if (pol.kind !== 'merchant') { expect(note).toBeNull(); continue; }
        const mine: number[] = [];
        for (let i = 0; i < s.owner.length; i++) if (s.owner[i] === id) mine.push(i);
        if (!mine.length) continue;
        merchants++;
        // 監査 C08 と同じ条件
        const c08 = !mine.some((i) => { const p = h.map.provinces[i]; return p.coastal || p.riverMouth || p.lakeCells.length > 0 || p.cells.some((c) => h.world.ecology.irrigable[c] === 1); });
        expect(c08).toBe(!mine.some((i) => merchantWaterProvince(h, i)));
        if (!c08) { expect(note, `${seed} ${year} ${pol.name}`).toBeNull(); continue; }
        hits++;
        expect(note, `${seed} ${year} ${pol.name}`).not.toBeNull();
        const texts = note!.map((c) => c.text);
        const at = (re: RegExp) => note!.find((c) => re.test(c.text));
        // (a) 成立時の根拠（計算値）と (b) 現状（計算値）を別の文で
        expect(at(/成立時の根拠/)?.nature).toBe('computed');
        expect(at(/成立時の根拠/)!.text).toContain(`${pol.founded} 年`);
        expect(at(/現状:/)?.nature).toBe('computed');
        expect(at(/現状:/)!.text).toContain(`${year} 年の記録`);
        // (d) 政体は成立時に決め後で変えないモデルの規則
        expect(at(/政体は成立の時に決め/)?.nature).toBe('model');
        // (c) 起源の州の行方: 移転の記録があればその出来事が本当に起源の州を自国から動かしている。なければ「辿れない」と書き、因果を断定しない
        const lost = at(/起源の州の行方: \d+ 年の出来事/);
        if (lost) {
          const k = Number(/年代記 #(\d+)/.exec(lost.text)![1]);
          const e = h.events[k];
          expect(e.moves!.some((m) => m.p === pol.originProvince && m.from === id), lost.text).toBe(true);
          expect(e.year).toBeLessThanOrEqual(year);
        } else {
          expect(texts.some((t) => t.includes('辿れない') || t.includes('領内にある')), texts.join(' / ')).toBe(true);
          expect(texts.join(' ')).not.toMatch(/戦争で失った|奪われた/);
        }
        // 解釈の文は解釈の型
        for (const c of note!) if (c.text.includes('解釈')) expect(c.nature).toBe('inference');
      }
    }
    expect(merchants).toBeGreaterThan(0);
    return hits;
  };
  it.each(['delta', 'echo'])('%s: 商業共和国のうち該当しない国は null、該当する国には必ず説明がある（版 25 では該当 0）', (seed) => {
    // 該当の件数は版 23 の歴史で delta 2（500・2500 年）・echo 1（1000 年）、版 25 で 0（docs/fix-report.md 次の作業 9・11 周目）
    expect(check(seed)).toBeGreaterThanOrEqual(0);
  });
  // 次の作業 17 周目: 近海の時代絞り（版 28）で golf（地形モデル 2）に該当がなくなった。15 シード×地形版 2・3 で探し、該当の残る zephyr（既定の地形、2500・3000 年 エイケランド）に替えた（条件・検査は同じ）
  // 次の作業 22 周目追補2: 移動の既定オン（版 29）で zephyr に該当がなくなった。27 シード × 地形版 2・3 × 6 表示年を探し、既定の地形の該当は charlie の
  // ハルハランド（500・1000・1500 年）だけ、地形モデル 2 では alpha（500 年）・golf（2500・3000 年）・whiskey（1000 年）。charlie を先に、
  // なければ固定の順の候補から最初に該当のある歴史を使う（loopR8 の遺跡と同じ形。条件・検査は同じ）
  // 次の作業 49 周目の CI の修正: 魔石の売買（版 31）で上の候補のどれにも該当がなくなった。29 シード × 地形版 2・3 × 6 表示年を探し、
  // 該当は zulu（地形モデル 2）の 500 年 シルダタだけだったので先頭に足した（条件・検査は同じ。どれにも該当がなければ失敗する）
  // 次の作業 50 周目の追補（版 32）: 勝った側の戦争の費用と取った土地の統合で、zulu（版 2）を含む上の候補のどれにも該当がなくなった。32 シード × 地形版 2・3 × 6 表示年を探し、
  // 該当は sierra（既定の地形）の オルトオル（2500・3000 年、1 州）だけだったので先頭に足した（条件・検査は同じ。どれにも該当がなければ失敗する）
  // 次の作業 51 周目（版 33）: sierra の該当は ガンニュ（2500 年、2 州）に替わった。候補の並びは同じ
  const C08_CANDIDATES: { seed: string; tv?: 2 }[] = [{ seed: 'sierra' }, { seed: 'zulu', tv: 2 }, { seed: 'charlie' }, { seed: 'golf', tv: 2 }, { seed: 'alpha', tv: 2 }, { seed: 'whiskey', tv: 2 }, { seed: 'zephyr' }];
  it('sierra（既定の地形。なければ固定の順の候補）: 該当する商業共和国には必ず説明があり、成立時の根拠・現状・起源の州の行方（記録の根拠か「辿れない」）を分けて書く', () => {
    let hits = 0;
    const tried: string[] = [];
    for (const c of C08_CANDIDATES) {
      tried.push(`${c.seed}${c.tv ? '（版 2）' : ''}`);
      hits = check(c.seed, c.tv);
      if (hits > 0) break;
    }
    expect(hits, `${tried.join('・')} のどの歴史にも該当がない`).toBeGreaterThan(0);
  }, 600_000);
});

describe('独立した国の首都 = 独立後の領内の最適合地（新国の政体の重み）', () => {
  it.each(['isekai', 'alpha', 'delta'])('%s: 首都は独立した州（移転の記録から再構成）を新国の政体の重みで評価した最適合地で、記録・照合・表示が合う', (seed) => {
    const h = hist(seed);
    const secs = h.events.map((e, k) => ({ e, k })).filter((x) => x.e.kind === 'secession');
    expect(secs.length).toBeGreaterThan(10);
    let apart = 0;
    for (const { e, k } of secs) {
      const [nid] = e.polities;
      expect(e.capital, e.title).toBeDefined();
      // 移転の記録から独立した州を作り直す（旧支配国 → 新国）
      const realm = [...new Set((e.moves ?? []).filter((m) => m.to === nid).map((m) => m.p))];
      const snap = snapshotAt(h, e.year);
      const sc = realmSuitability(h.world, h.map, h.polities[nid].kind, realm, snap.population, tradeAt(h, e.year).traffic);
      expect(bestOf(sc)!.province, e.title).toBe(e.capital);
      // この年の記録の首都（独立はターンの最後の判定。同じターンに首都が動く出来事はない）
      expect(snap.capital[nid], e.title).toBe(e.capital);
      expect(foundingCapital(h, nid)).toBe(e.capital);
      // 分岐の結果の照合（首都の再計算を含む）と、首都の段が計算済みの歴史として照合されること
      const br = branchIssues(e, byIdOf(e), name(h), h)!;
      expect(br.checked).toBe(true);
      expect(br.problems, e.title).toEqual([]);
      const v = verifyEventRecord(h, k);
      expect(v.unverified.filter((u) => u.text.includes('首都は')), e.title).toEqual([]);
      expect(v.computed.some((t) => t.startsWith('→ 首都は')), e.title).toBe(true);
      if (e.capital !== e.province) {
        apart++;
        // 核と首都が違う国: 首都の詳細に核と首都の区別、成立の年の首都の移動として扱わない
        const info = capitalInfo(h, nid, e.year)!;
        expect(info.province).toBe(e.capital);
        expect(info.founding).toBe(true);
        expect(info.moves.filter((m) => m.year === e.year)).toEqual([]);
        expect(info.facts[0].text).toContain('独立の成立時に置いた首都');
        const seat = info.facts.find((c) => c.ref?.id === `capital:${nid}@${e.year}/seat`);
        expect(seat?.text, e.title).toContain(`独立の核（建国の州）`);
        expect(seat!.text).toContain(`州 #${h.polities[nid].originProvince}`);
        expect(h.polities[nid].originProvince).toBe(e.province);
        // 建国の経緯（国の origin）にも首都の段が入る
        expect(h.polities[nid].origin.some((t) => t.startsWith('→ 首都は'))).toBe(true);
        expect(capitalMoves(h, nid, e.year).moves).toEqual([]);
      }
    }
    expect(apart, `${seed} 核と首都が違う独立`).toBeGreaterThan(0);
  });

  it('反例: 首都の計算値・首都の州を書き換えると、分岐の結果の照合で問題になる', () => {
    const h = hist('isekai');
    const e = h.events.find((x) => x.kind === 'secession' && x.capital !== x.province)!;
    const probs = (x: HistEvent) => branchIssues(x, byIdOf(x), name(h), h)!.problems;
    const mut = (fn: (f: Fact) => Fact): HistEvent => ({ ...e, facts: e.facts!.map(fn) });
    expect(probs(e)).toEqual([]);
    // 首都を核の州に戻す（版 22 の選び方）: 計算し直した最適合地と合わない
    expect(probs({ ...e, capital: e.province }).length).toBeGreaterThan(0);
    // 首都の適合度を偽る
    expect(probs(mut((f) => (f.label.startsWith('独立後の首都の州の首都適合度') ? { ...f, value: f.value + 0.1 } : f))).length).toBeGreaterThan(0);
    // 核の州の値を首都より高くする
    expect(probs(mut((f) => (f.label.startsWith('独立の核の州の首都適合度') ? { ...f, value: 9 } : f))).length).toBeGreaterThan(0);
    // 首都の計算値を落とす（記録の首都だけ残る）
    expect(probs(mut((f) => (f.label.startsWith('独立後の首都の州の首都適合度') ? { ...f, label: '別の計算値' } : f))).length).toBeGreaterThan(0);
  });

  it('決定論: 同じ世界・同じ歴史用シードで同じ独立の首都の列', () => {
    const w = generateWorld({ seed: 'alpha', terrainVersion: 3 });
    const a = simulateHistory(w, { historySeed: 'p9-repeat' });
    const b = simulateHistory(w, { historySeed: 'p9-repeat' });
    const caps = (x: History) => x.events.filter((e) => e.kind === 'secession').map((e) => `${e.year}:${e.province}>${e.capital}`).join(',');
    expect(caps(a)).toBe(caps(b));
    expect(caps(a).length).toBeGreaterThan(0);
  });
});

describe('首都の選び方の規則の文: 歴史の版の区別（Codex P2）', () => {
  const h = hist('isekai');
  // 旧版の記録の形を作る（版の番号のない歴史）。v22 = 適合度で選んだ遷都の記録あり、v21 = 人口で選んだ遷都の記録、unknown = どちらもない
  const strip = (x: History): History => ({ ...x, engineVersion: undefined });
  const v22 = strip(h);
  const v21: History = { ...strip(h), events: h.events.filter((e) => e.kind !== 'relocate').concat([{ ...h.events.find((e) => e.kind === 'relocate' && e.relocation !== 'chosen')!, relocation: undefined, facts: [{ label: '遷都先の州の人口（残る州で最大）', value: 1 } as Fact] }]) };
  const unk: History = { ...strip(h), events: h.events.filter((e) => e.kind !== 'relocate') };

  it('版の判定: engineVersion があれば版 24 / 版 23、なければ遷都の記録から版 22・版 21 以前、どちらもなければ不明', () => {
    expect(capitalRuleEra(h)).toBe('v24'); // 次の作業 10 周目で版 24（版 23 の記録の判定は nextP10.test.ts）
    expect(capitalRuleEra(v22)).toBe('v22');
    expect(capitalRuleEra(v21)).toBe('v21');
    expect(capitalRuleEra(unk)).toBe('unknown');
  });

  it('独立の首都の規則: 版 23 は独立後の領内・新国の重み、版 22 は核 = 首都・分離元の重み、版 21 以前は人口最大・任意遷都なし、不明は両方を並べる', () => {
    const t = (era: Parameters<typeof capitalRule>[0], how: Parameters<typeof capitalRule>[1]) => capitalRule(era, how).map((c) => c.text).join(' ');
    expect(t('v23', 'secession')).toContain('独立した州の全体を新国の政体の重みで評価');
    expect(t('v23', 'secession')).toContain('遷都の天秤');
    expect(t('v22', 'secession')).toContain('分離元の政体の重みで首都の適合度の最も高い州を選ぶ');
    expect(t('v22', 'secession')).not.toContain('独立した州の全体を新国の政体の重みで評価');
    expect(t('v22', 'secession')).toContain('版 22');
    expect(t('v21', 'secession')).toContain('人口の最も多い州');
    expect(t('v21', 'secession')).toContain('任意の遷都なし');
    expect(t('v21', 'secession')).not.toContain('遷都の天秤（国内');
    expect(t('v21', 'secession')).toContain('参考値');
    expect(t('v21', 'split')).toContain('人口の最も多い州');
    expect(t('unknown', 'secession')).toContain('版 22 なら');
    expect(t('unknown', 'secession')).toContain('版 21 以前なら');
    // 建国は版によらず同じ
    expect(t('v21', 'found')).toContain('国家形成の人口に最初に達した州');
    for (const c of capitalRule('v23', 'secession')) expect(c.nature).toBe('model');
  });

  it('旧版の記録の首都の詳細: 規則の文・適合度・遷都の天秤が、現行の規則を断定しない', () => {
    const year = 2000;
    const s = snapshotAt(h, year);
    const id = [...s.capital.keys()].find((x) => s.capital[x] >= 0 && h.events.some((e) => e.kind === 'secession' && e.polities[0] === x))!;
    const cur = capitalInfo(h, id, year)!;
    const old = capitalInfo(v21, id, year)!;
    expect(cur.rule[0].text).not.toContain('版 2');
    expect(old.rule[0].text).toContain('版 21 以前');
    expect(old.rule[0].text).not.toContain('独立した州の全体を新国の政体の重みで評価');
    expect(old.facts.find((c) => c.text.startsWith('首都の適合度'))!.text).toContain('参考値');
    const bal = old.facts.find((c) => c.text.startsWith('遷都の天秤'));
    if (bal) expect(bal.text).toContain('任意の遷都がない');
    expect(capitalInfo(unk, id, year)!.rule[0].text).toContain('区別できない');
    // 版 22 の記録: 適合度の規則（任意遷都あり）だが、独立は核 = 首都の選び方
    expect(capitalInfo(v22, id, year)!.rule[0].text).toContain('版 22');
  });
});
