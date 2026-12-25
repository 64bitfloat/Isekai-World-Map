// 次の作業 22 周目追補（docs/fix-report.md 次の作業 22 周目 §9〜）:
//  1. loopR8 の照合できない段の残り（版 28 の isekai で 11 件 / 上限 10）の根拠の追加。上限・検査の条件は変えない:
//     (a) 戦争の動機の民族・国教の差し込み値（相手国の支配民族・国教）は、戦争を攻撃側ごとに順に判定する時点の首都で決まる。
//         同じターンの前の戦争で首都を失って遷都した国・このターンに成立した国は、前のターンとこの年の記録の首都のどちらでもない首都で決まるので、
//         前のターンの記録（か国の成立）と同じターンの前の遷都・中央崩壊の出来事から出来事の時点の首都を辿り（claimAudit.ts capitalAtEvent）、
//         その州のこの年の記録の民族・宗教と照合する
//     (b) 首都を失った遷都の遷都先が、同じターンの後の出来事で国がなくなった・また首都が動いたために照合できず、分岐の結果を出来事の単位で扱う
//         規則で占領・崩壊しなかった判定の段まで外れていた。次に首都を失わせた出来事の記録（遷都・中央崩壊の占領の計算値の州、
//         滅亡・併合の lostCapital。版 29 で追加）と同じターンの移転で、遷都先が次に失った首都だったことを照合する（nextCapitalLoss）
//  2. 反例: 辿った記録（前の遷都の州・国の成立の年・次の出来事の失った首都）を書き換えると、照合は通らない（照合できない側に戻る）
//  3. 辿り方の前提: 首都は遷都・中央崩壊・滅亡・併合の出来事でだけ動く（同じターンの後に首都を動かす出来事がない国は、辿った首都 = この年の記録の首都）
//  4. 版 29・乱数版 4、移動の既定オン（HistorySession は options を渡さないので既定の歴史 = 移動あり）
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { generateWorld } from '../world';
import { HISTORY_ENGINE_VERSION, HISTORY_RNG_VERSION, HISTORY_STEP, simulateHistory, snapshotAt, type Fact, type HistEvent, type History } from '../history';
import { auditSlots, branchIssues, capitalAtEvent, nextCapitalLoss } from '../claimAudit';

const histories = new Map<string, History>();
const hist = (seed: string) => {
  if (!histories.has(seed)) histories.set(seed, simulateHistory(generateWorld({ seed, terrainVersion: 3 })));
  return histories.get(seed)!;
};
const SEEDS = ['isekai', 'alpha', 'bravo'];
const byIdOf = (e: HistEvent) => new Map<string, Fact>([...(e.facts ?? []), ...(e.evidence ?? []).flatMap((m) => m.facts)].filter((f) => f.id).map((f) => [f.id!, f]));
const nameOf = (h: History) => (p: number) => h.polities[p]?.name ?? '';
const withEvent = (h: History, k: number, ev: HistEvent): History => ({ ...h, events: h.events.map((x, j) => (j === k ? ev : x)) });
/** 同じターンで k より後に、国 p の首都・存続に関わる出来事があるか */
const laterTouches = (h: History, k: number, p: number) => h.events.some((x, j) => j > k && x.year === h.events[k].year && x.polities.includes(p)
  && (x.kind === 'relocate' || x.kind === 'collapse' || x.kind === 'fall' || x.kind === 'annex' || x.kind === 'secession' || x.kind === 'civilwar'));

/** 戦争の出来事の差し込み値のうち、出来事の時点の首都を辿って照合したもの（capitalTrace） */
function tracedSlots(h: History) {
  const out: { k: number; step: number; ref: string; about: string }[] = [];
  h.events.forEach((e, k) => {
    if (e.kind !== 'war' || !e.claims) return;
    const byId = byIdOf(e);
    e.claims.forEach((c, step) => {
      if (!c.slots?.length) return;
      for (const g of auditSlots(h, e, c, byId, nameOf(h)).grounds) {
        if (!g.by.includes('capitalTrace')) continue;
        const x = c.slots.find((s) => s.ref === g.ref && s.label === g.label)!;
        out.push({ k, step, ref: x.ref, about: x.about });
      }
    });
  });
  return out;
}
/** 首都を失った遷都のうち、遷都先を次に首都を失わせた出来事の記録で照合したもの */
function confirmedRelocations(h: History) {
  const out: { k: number; next: NonNullable<ReturnType<typeof nextCapitalLoss>> }[] = [];
  h.events.forEach((e, k) => {
    if (e.kind !== 'relocate' || e.relocation === 'chosen') return;
    const b = e.polities[0];
    if (snapshotAt(h, e.year).capital[b] === e.province) return;
    const nx = nextCapitalLoss(h, k, b);
    if (nx && nx.province === e.province) out.push({ k, next: nx });
  });
  return out;
}

describe('4. 版 29・乱数版 4、移動の既定オン', () => {
  it('歴史エンジン版 29・乱数版 4（移動は乱数を引かない）。既定の歴史は移動を計算し、明示の false だけが計算しない', () => {
    expect(HISTORY_ENGINE_VERSION).toBeGreaterThanOrEqual(29); // 次の作業 23 周目で 30（nextP23.test.ts で確かめる）
    expect(HISTORY_RNG_VERSION).toBe(4);
    const src = readFileSync(new URL('../history.ts', import.meta.url), 'utf8');
    expect(src).toContain("const useMigration = options.migration !== false;");
    // 保存・再生（HistorySession）は options に移動の選択を渡さない（既定の歴史 = 移動あり。古い保存は版の違いの警告つきで今の版で計算し直す）
    const ss = readFileSync(new URL('../historySession.ts', import.meta.url), 'utf8');
    expect(ss).not.toMatch(/migration\s*:/);
  });

  it('isekai の既定の歴史は移動の記録を持ち、滅亡・講和の後の併合の出来事は失った首都の州（lostCapital）を持つ', () => {
    const h = hist('isekai');
    expect(h.engineVersion).toBe(HISTORY_ENGINE_VERSION);
    expect(h.migration).toBe(true);
    expect(h.migrations!.length).toBeGreaterThan(0);
    let n = 0, traced = 0;
    h.events.forEach((e, k) => {
      if (!((e.kind === 'fall' && e.outcome?.how === 'fall') || (e.kind === 'annex' && e.outcome?.how === 'peaceAnnex'))) return;
      n++;
      expect(e.lostCapital, e.title).toBeGreaterThanOrEqual(0);
      // 記録の首都を辿った出来事の時点の首都と同じ（辿れるとき）
      const t = capitalAtEvent(h, k, e.outcome!.loser);
      if (t) { traced++; expect(e.lostCapital, `${e.title}: ${t.via.join(' → ')}`).toBe(t.province); }
    });
    expect(n).toBeGreaterThan(0);
    expect(traced).toBeGreaterThan(0);
  }, 600_000);
});

describe('3. 辿り方の前提: 首都は遷都・中央崩壊・滅亡・併合の出来事でだけ動く', () => {
  it.each(SEEDS)('%s: 戦争の両国で、同じターンの後に首都・存続に関わる出来事がなければ、辿った首都 = この年の記録の首都', (seed) => {
    const h = hist(seed);
    let checked = 0;
    const bad: string[] = [];
    h.events.forEach((e, k) => {
      if (e.kind !== 'war') return;
      for (const p of [e.roles?.attacker ?? e.polities[0], e.roles?.defender ?? e.polities[1]]) {
        if (p === undefined || laterTouches(h, k, p)) continue;
        const t = capitalAtEvent(h, k, p);
        const after = snapshotAt(h, e.year).capital[p];
        if (!t || !(after >= 0)) continue;
        checked++;
        if (t.province !== after) bad.push(`#${k} ${e.title} polity:${p}: 辿った首都 province:${t.province}（${t.via.join(' → ')}）・記録の首都 province:${after}`);
      }
    });
    expect(bad.slice(0, 10)).toEqual([]);
    expect(checked).toBeGreaterThan(100);
  }, 600_000);
});

describe('1-2. 根拠の追加と反例', () => {
  it('(a) 出来事の時点の首都を辿って照合した差し込み値は、辿った記録を書き換えると照合を通らない（照合できない側に戻る）', () => {
    let found: { h: History; s: ReturnType<typeof tracedSlots>[number] } | null = null;
    for (const seed of SEEDS) {
      const h = hist(seed);
      const ts = tracedSlots(h);
      console.info(`[nextP22b] ${seed}: 出来事の時点の首都を辿って照合した戦争の差し込み値 ${ts.length} 件`);
      if (!found && ts.length) found = { h, s: ts[0] };
    }
    expect(found, `${SEEDS.join('・')} のどの歴史にも、出来事の時点の首都を辿って照合した差し込み値がない`).toBeTruthy();
    const { h, s } = found!;
    const e = h.events[s.k];
    const p = Number(s.about.slice(7));
    const t = capitalAtEvent(h, s.k, p)!;
    expect(t).toBeTruthy();
    const slotOf = (hh: History) => auditSlots(hh, hh.events[s.k], hh.events[s.k].claims![s.step], byIdOf(hh.events[s.k]), nameOf(hh));
    const g0 = slotOf(h).grounds.find((g) => g.ref === s.ref)!;
    expect(g0.by).toContain('capitalTrace');
    // 辿った記録を書き換える: 同じターンの前の遷都・中央崩壊があれば、その出来事を別の国のものにする。なければ国の成立の年をずらす
    const j = h.events.findIndex((x, jj) => jj < s.k && x.year === e.year && ((x.kind === 'relocate' && x.polities[0] === p) || (x.kind === 'collapse' && x.split?.from === p)));
    let tampered: History;
    if (j >= 0) {
      const x = h.events[j];
      const other = h.polities.find((q) => q.id !== p && !e.polities.includes(q.id))!.id;
      tampered = withEvent(h, j, x.kind === 'relocate' ? { ...x, polities: [other, ...x.polities.slice(1)] } : { ...x, split: { ...x.split!, from: other } });
    } else {
      tampered = { ...h, polities: h.polities.map((q) => (q.id === p ? { ...q, founded: q.founded - HISTORY_STEP } : q)) };
    }
    const a = slotOf(tampered);
    expect(a.grounds.find((g) => g.ref === s.ref)?.by ?? []).not.toContain('capitalTrace');
    expect(a.unverifiable.length + a.problems.length).toBeGreaterThan(0);
  }, 600_000);

  it('(b) 遷都先を次に首都を失わせた出来事の記録で照合した遷都は、分岐の結果がすべて照合され、その記録・移転を書き換えると照合できない側に戻る', () => {
    let found: { h: History; c: ReturnType<typeof confirmedRelocations>[number] } | null = null;
    // 次の作業 53 周目（版 35）: 疫病で歴史が変わり、元の 3 シードに例がなくなったので、2 件ある echo を足した（検査は同じ）
    const seeds = [...SEEDS, 'echo'];
    for (const seed of seeds) {
      const h = hist(seed);
      const cs = confirmedRelocations(h);
      console.info(`[nextP22b] ${seed}: 遷都先を次の首都の喪失の記録で照合した遷都 ${cs.length} 件`);
      for (const c of cs) {
        const e = h.events[c.k];
        const br = branchIssues(e, byIdOf(e), nameOf(h), h)!;
        expect(br.problems, e.title).toEqual([]);
        expect(br.unverifiableSteps, e.title).toEqual([]);
        expect(br.checked, e.title).toBe(true);
      }
      if (!found && cs.length) found = { h, c: cs[0] };
    }
    expect(found, `${seeds.join('・')} のどの歴史にも、遷都先を次の首都の喪失の記録で照合した遷都がない`).toBeTruthy();
    const { h, c } = found!;
    const e = h.events[c.k];
    const nx = h.events[c.next.k];
    const other = h.map.provinces.findIndex((_, i) => i !== e.province);
    // 次の出来事の失った首都の記録を別の州にする
    const moved: HistEvent = nx.kind === 'fall' || nx.kind === 'annex'
      ? { ...nx, lostCapital: other }
      : { ...nx, facts: nx.facts!.map((f) => (f.label.startsWith('首都（') && f.met === true ? { ...f, target: (f.target ?? '').split(',').map((r) => (r.startsWith('province:') ? `province:${other}` : r)).join(',') } : f)) };
    const br1 = branchIssues(e, byIdOf(e), nameOf(h), withEvent(h, c.next.k, moved))!;
    expect(br1.checked).toBe(false);
    expect((br1.unverifiableSteps ?? []).length + br1.problems.length).toBeGreaterThan(0);
    // 次の出来事の記録を落とす（版 28 以前の滅亡・併合と同じ）
    if (nx.kind === 'fall' || nx.kind === 'annex') {
      const br2 = branchIssues(e, byIdOf(e), nameOf(h), withEvent(h, c.next.k, { ...nx, lostCapital: undefined }))!;
      expect(br2.checked).toBe(false);
    }
    // 遷都先の移転の記録を消す（遷都先がこの国から占領した国へ移ったことを確かめられない）
    const strip = (x: HistEvent): HistEvent => ({ ...x, moves: (x.moves ?? []).filter((m) => m.p !== e.province) });
    const br3 = branchIssues(e, byIdOf(e), nameOf(h), { ...h, events: h.events.map((x) => (x.year === e.year ? strip(x) : x)), expansions: (h.expansions ?? []).filter((m) => !(m.year === e.year && m.p === e.province)) })!;
    expect(br3.checked).toBe(false);
  }, 600_000);
});
