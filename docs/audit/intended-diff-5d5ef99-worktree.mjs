// 版間比較の意図した差（ループ 12 の P2-4）: 基準 5d5ef99（歴史エンジン版 15）→ 対象 作業ツリー（版 16）。
// scripts/audit-version-compare.sh の 4 番目の引数に渡す。報告（scripts/audit-version-compare-report.mjs）は、
// 対象の各出来事に normalizeTarget を通して意図した変更だけを元に戻し、基準の出来事とすべての項目が一致するかを 1 件ずつ比べる。
// 元に戻す変換は下の changes に列挙したものだけで、それ以外の値の違いはすべて「意図しない差」として数える。
// 新しい記録（ident）の中身そのものは、消して比べるだけでなく claimAudit.ts の newRecordAudit・groundSlot と loopR12.test.ts で別に検証する。

/** 内訳の鍵 → 意図した理由（鍵名の一覧。値の中身は normalizeTarget で追う） */
export const keys = {
  'claims.claims.deps': '兵力比の段の依存に「加勢した国」の計算値を足した（加勢 0 か国でも依存に入る。加勢があるときは依存の中の順番が変わる）',
  'facts.facts.ident': '資源の鉱床の条件・国境の障壁の計算値に、計算した資源・地形の ID（ident）を足した',
  'facts.evidence.facts.ident': '動機の根拠の資源の鉱床の条件の計算値に、計算した資源の ID（ident）を足した',
  'facts.facts.test': '独立の「国の征服の勢い」の計算値に比較の式（< 0.15）を足した',
};

/** 元に戻す変換の一覧（報告に載せる） */
export const changes = [
  '計算値（facts と動機の根拠 evidence の facts）の ident を消す',
  '独立の出来事の計算値「国の征服の勢い」の比較の式 test（「< 0.15」）を消す',
  '兵力比の段（「能力: 」で始まる段）の依存から「加勢した国」の計算値を消し、加勢が文の数量にあるとき（加勢 1 か国以上）は兵力比の計算値の直後に戻す（基準の依存の順番 = 段の uses の後に数量の計算値の順）',
];

export function normalizeTarget(e) {
  const ev = { ...e };
  const strip = (f) => {
    const x = { ...f };
    delete x.ident;
    if (ev.kind === 'secession' && x.label === '国の征服の勢い' && x.test === '< 0.15') delete x.test;
    return x;
  };
  if (ev.facts) ev.facts = ev.facts.map(strip);
  if (ev.evidence) ev.evidence = ev.evidence.map((m) => ({ ...m, facts: (m.facts ?? []).map(strip) }));
  const allies = [...(ev.facts ?? []), ...(ev.evidence ?? []).flatMap((m) => m.facts ?? [])].find((f) => f.label === '加勢した国');
  if (allies && ev.claims) {
    ev.claims = ev.claims.map((c) => {
      if (typeof c.text !== 'string' || !c.text.startsWith('能力: ') || !(c.deps ?? []).includes(allies.id)) return c;
      const deps = c.deps.filter((d) => d !== allies.id);
      const qs = c.quantities ?? [];
      if (qs.some((q) => q.factId === allies.id)) {
        const ratio = qs.find((q) => q.factId !== allies.id)?.factId;
        const i = deps.indexOf(ratio);
        deps.splice(i >= 0 ? i + 1 : deps.length, 0, allies.id);
      }
      return { ...c, deps };
    });
  }
  return ev;
}
