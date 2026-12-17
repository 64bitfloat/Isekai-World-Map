// 版間比較の意図した差（ループ 11 の P2-4）: 基準 a4bc09e（歴史エンジン版 14）→ 対象 作業ツリー（版 15）。
// scripts/audit-version-compare.sh の 4 番目の引数に渡す。報告（scripts/audit-version-compare-report.mjs）は、
// 対象の各出来事に normalizeTarget を通して意図した変更だけを元に戻し、基準の出来事とすべての項目が一致するかを 1 件ずつ比べる。
// 元に戻す変換は下の changes に列挙したものだけで、それ以外の値の違いはすべて「意図しない差」として数える。

/** 内訳の鍵 → 意図した理由（鍵名の一覧。値の中身は normalizeTarget で追う） */
export const keys = {
  'claims.chain': '因果・規則を含む段の文を分けた（征服の勢い・勝利の後の服属・凶作・魔石の充足率）。モデルの規則の段を 2 つ足した',
  'claims.claims.text': '同上（段の文）',
  'claims.claims.nature': '段を足したので、同じ位置の段の型がずれる',
  'claims.claims.subject': '段を足したので、同じ位置の段の主体がずれる',
  'claims.claims.deps': '差し込み値の同定の計算値を依存に足した。同定の計算値を足したので、後ろの計算値の ID がずれる',
  'claims.claims.quantities': '文を変えた段の数量の位置（at）がずれる。計算値の ID がずれる',
  'claims.claims.regions': '文を変えた段の州の位置（at）がずれる',
  'claims.claims.slots': '段の差し込み値（ID・主体・根拠の計算値・時点）を足した',
  'facts.facts.id': '同定の計算値を足したので、後ろの計算値の ID がずれる',
  'facts.facts.label': '同定の計算値を足した',
  'facts.facts.value': '同定の計算値を足した',
  'facts.facts.target': '同定の計算値を足した',
  'facts.facts.members': '同定の計算値を足した',
  'facts.facts.meaning': '同定の計算値を足した',
  'facts.facts.year': '同定の計算値を足した',
  'facts.facts.recordedYear': '同定の計算値を足した',
  'facts.facts.unit': '同定の計算値を足した',
  'facts.facts.test': '同定の計算値を足した',
  'facts.facts.met': '同定の計算値を足した',
  'facts.facts.formula': '同定の計算値を足した',
  'facts.facts.threshold': '同定の計算値を足した',
  'facts.facts.infinite': '同定の計算値を足した',
  'facts.facts.targetFromEvent': '同定の計算値を足した',
  'facts.facts.branchUnused': '同定の計算値を足した',
  'facts.facts.subject': '同定の計算値を足した（計算値の主体の項目）',
  'facts.evidence.facts.id': '動機の根拠に同定の計算値を足したので ID がずれる',
  'facts.evidence.facts.label': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.value': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.target': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.members': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.meaning': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.year': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.recordedYear': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.unit': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.test': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.met': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.formula': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.threshold': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.infinite': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.targetFromEvent': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.branchUnused': '動機の根拠に同定の計算値を足した',
  'facts.evidence.facts.subject': '動機の根拠に同定の計算値を足した（計算値の主体の項目）',
  'links.moves': '出来事ごとの州の移転（前後の国と順番）を足した',
  'extra.expansions': '出来事として記録しない州の移転（無主の州の取り込み）を歴史に足した（基準にはない項目。項目ごと新しい）',
};

/** 元に戻す変換の一覧（報告に載せる） */
export const changes = [
  '出来事の moves（州の移転の記録）を消す',
  '段の slots（差し込み値）を消す',
  '計算値（facts と動機の根拠 evidence の facts）のうち meaning が「同定: 」で始まるもの（差し込み値の同定の計算値）を消し、残りの計算値の ID（ev:<出来事>/f<番号>）を記録の順に振り直す。段の依存（deps）からも消し、すべての ID の参照を振り直した ID に置き換える',
  '段「→ モデルの規則: 征服の勢いは勝つたびに増え、10 年ごとに ×0.94 で冷める（仮置き）」と「→ モデルの規則: 勝者の征服の勢いが 0.5 以上なら、…服属する（…仮置き）」を消す（chain と claims の同じ位置）',
  '文を元に戻す: 「X の征服の勢いは V（征服の動機になる基準 T 以上）」→「…以上。勝つたびに増え、時とともに冷める）」、「X の征服の勢い V（服属が起きる基準 T 以上）」→「X は勝ち続けている（征服の勢い V。服属が起きる基準 T 以上）」、' +
    '「→ 勝利の後、同じターンに服属した国: L（服属先は W。判定は同じ年の「服属」の記録）」→「→ 勝ちの勢いに押され、L が服属」、「X の人口の … を占める州が凶作。…」→「干ばつで X の人口の …」、' +
    '「→ 産業への魔石の配分の充足率が」→「→ 国の備蓄に入る魔石が減り、産業への配分の充足率が」',
  '文を元に戻した段の数量・州の位置（at）を、文の中で表示の文字列を前から順に探して付け直す',
];

const MODEL_STEPS = new Set([
  '→ モデルの規則: 征服の勢いは勝つたびに増え、10 年ごとに ×0.94 で冷める（仮置き）',
  '→ モデルの規則: 勝者の征服の勢いが 0.5 以上なら、隣の小国は確率 0.3 × 勢い で服属する（勝つたびに勢いが増える。仮置き）',
]);
const REWRITES = [
  [/^(.+)の征服の勢いは (\S+)（征服の動機になる基準 (\S+) 以上）$/, '$1の征服の勢いは $2（征服の動機になる基準 $3 以上。勝つたびに増え、時とともに冷める）'],
  [/^(.+)の征服の勢い (\S+)（服属が起きる基準 (\S+) 以上）$/, '$1は勝ち続けている（征服の勢い $2。服属が起きる基準 $3 以上）'],
  [/^→ 勝利の後、同じターンに服属した国: (.+)（服属先は(.+)。判定は同じ年の「服属」の記録）$/, '→ 勝ちの勢いに押され、$1が服属'],
  [/^(.+)の人口の (\S+) を占める州が凶作。隣の(.+)は凶作でない$/, '干ばつで$1の人口の $2 を占める州が凶作。隣の$3は凶作でない'],
  [/^→ 産業への魔石の配分の充足率が /, '→ 国の備蓄に入る魔石が減り、産業への配分の充足率が '],
];
const ID_RE = /^ev:\d+\/f\d+$/;

/** 表示の文字列を前から順に探して位置を付け直す */
function relocate(text, xs, key) {
  if (!xs) return xs;
  let cur = 0;
  const at = new Map();
  for (const x of [...xs].sort((a, b) => a.at - b.at)) {
    const i = text.indexOf(x[key], cur);
    at.set(x, i);
    cur = i >= 0 ? i + x[key].length : cur;
  }
  return xs.map((x) => ({ ...x, at: at.get(x) }));
}

export function normalizeTarget(e) {
  const ev = { ...e };
  delete ev.moves;
  // 同定の計算値を消し、ID を記録の順に振り直す（記録の順 = facts、次に evidence の facts）
  const all = [...(ev.facts ?? []), ...(ev.evidence ?? []).flatMap((m) => m.facts ?? [])];
  const map = new Map();
  const removed = new Set();
  let k = 0;
  for (const f of all) {
    const prefix = f.id.slice(0, f.id.indexOf('/f'));
    if (typeof f.meaning === 'string' && f.meaning.startsWith('同定: ')) removed.add(f.id);
    else map.set(f.id, `${prefix}/f${k++}`);
  }
  const remap = (v) => {
    if (typeof v === 'string') return ID_RE.test(v) && map.has(v) ? map.get(v) : v;
    if (Array.isArray(v)) return v.filter((x) => !(typeof x === 'string' && removed.has(x))).map(remap);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([kk, x]) => [kk, remap(x)]));
    return v;
  };
  const keepFact = (f) => !removed.has(f.id);
  if (ev.facts) ev.facts = ev.facts.filter(keepFact);
  if (ev.evidence) ev.evidence = ev.evidence.map((m) => ({ ...m, facts: (m.facts ?? []).filter(keepFact) }));
  // 段: 足したモデルの規則の段を消し、文を元に戻す
  if (ev.claims && ev.chain) {
    const keep = ev.chain.map((t) => !MODEL_STEPS.has(t));
    ev.chain = ev.chain.filter((_, i) => keep[i]);
    ev.claims = ev.claims.filter((_, i) => keep[i]).map((c) => {
      const x = { ...c };
      delete x.slots;
      let text = x.text;
      for (const [re, to] of REWRITES) text = text.replace(re, to);
      if (text !== x.text) {
        x.text = text;
        if (x.quantities) x.quantities = relocate(text, x.quantities, 'display');
        if (x.regions) x.regions = relocate(text, x.regions, 'label');
      }
      return x;
    });
    ev.chain = ev.chain.map((t) => REWRITES.reduce((s, [re, to]) => s.replace(re, to), t));
  }
  return remap(ev);
}
