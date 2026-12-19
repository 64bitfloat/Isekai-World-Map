// 首都の改宗（出来事 convert・variant capitalConverts）の連鎖の最初の段を、起点の記録（History.faithOrigins）で書き分ける（次の作業 21 周目）。
//
// 20 周目までは、この段を起点を見ずに「{宗教}が交易路・隣の州から首都に広まる」と書いていた（推測）。記録と照合すると、
// 6 シードで 19 件が交易路ではなく首都そのものでの宗教・改革派の成立だった。21 周目から、歴史の計算の中で首都の改宗を記録する時に、
// そのターンに首都の宗教を決めた起点の記録（同じターンに既に積まれている）を読み、記録の経路の種類・起点の州に沿って文を作る。
// 記録を読むだけで、乱数・判定・出来事の発生・年・記録の件数には触れない（エンジン版・乱数版は据え置き）。
//
// 文は生成（history.ts）と検査（claimAudit.ts auditCapitalConvertChain）で同じこの関数から作る（検査は記録から作り直して文の一致を確かめる）。
// このモジュールはほかのモジュールを import しない（history.ts と claimAudit.ts の両方から使うため。値はすべて引数で受ける）。
//
// 段の性質は解釈のまま（連鎖の文字列の段。計算値の段の定型文 claimTemplates の対象ではない）。記録どおりかどうかは
// auditCapitalConvertChain の照合で決め、照合を通ったものだけ「起点の記録どおり」と格付けする（検査の条件は緩めていない）。
// 解釈の段には数を書かない既存の検査（claimAudit.ts auditEvent「解釈の段に数値」）を守るため、文に年・記録の番号は書かない
// （年は出来事の年と同じ。記録の番号は照合の結果（格付け「起点の記録どおり・fo:N」）に出す。州の呼び名の緯度は検査で伏せる）。

/** 段の文を作るのに要る起点の記録の値（FaithOriginRecord の部分） */
export interface CapitalConvertRecordView {
  kind: 'trade' | 'state' | 'founded' | 'reform' | 'adopt';
  year: number;
  province: number;
  from: number;
}

/** 従来（20 周目まで）の推測の文の言い回し。記録がない写し・古い文の見分けに使う */
export const CAPITAL_CONVERTS_LEGACY_GUESS = '交易路・隣の州から首都に広まる';
/** 起点の記録が見つからない時の文の印（推測であることを文面で示す） */
export const CAPITAL_CONVERTS_NO_RECORD = '起点の記録が見つからない';
/** 記録で書き分けた文の印 */
export const CAPITAL_CONVERTS_RECORDED = '起点の記録による';

/**
 * 首都の改宗の連鎖の最初の段。
 *  rel: 宗教の名前、doctrine: 教義の名前、rec: 首都の州のその年の最後の起点の記録（なければ null）、k: その記録の番号（−1 = なし）、
 *  label: 州の呼び名（regionLabel）、polityName / polity: 国教の影響の時の国
 * 経路ごと:
 *  trade   … 「{宗教}（{教義}）が{起点の州}から交易路の伝播で首都に広まる（起点の記録による）」
 *  founded … 「{宗教}（{教義}）は首都の{州}で成立した（起点なし: ほかの州からの伝播ではない。起点の記録による）」
 *  reform  … 「{宗教}（{教義}）は首都の{州}で改革派として成立した（起点なし: …）」
 *  state   … 「{宗教}（{教義}）が{国}の国教の影響で首都に広まる（起点は{州}。起点の記録による）」（首都では起きない形。念のため）
 *  adopt   … 「国家の選択で首都の宗教が{宗教}（{教義}）に改められた（起点なし: …）」（国教化の出来事になる形。念のため）
 *  記録なし … 「{宗教}（{教義}）が首都に広まる（起点の記録が見つからない: 伝わった元は推測で書かない）」
 */
export function capitalConvertLead(
  rel: string, doctrine: string, rec: CapitalConvertRecordView | null, k: number,
  label: (p: number) => string, polityName: (id: number) => string = () => '?', polity?: number,
): string {
  const R = `${rel}（${doctrine}）`;
  if (!rec || k < 0) return `${R}が首都に広まる（${CAPITAL_CONVERTS_NO_RECORD}: 伝わった元は推測で書かない）`;
  const tag = CAPITAL_CONVERTS_RECORDED;
  const root = 'ほかの州からの伝播ではない';
  switch (rec.kind) {
    case 'trade': return `${R}が${label(rec.from)}から交易路の伝播で首都に広まる（${tag}）`;
    case 'founded': return `${R}は首都の${label(rec.province)}で成立した（起点なし: ${root}。${tag}）`;
    case 'reform': return `${R}は首都の${label(rec.province)}で改革派として成立した（起点なし: ${root}。${tag}）`;
    case 'state': return `${R}が${polity !== undefined && polity >= 0 ? polityName(polity) : '?'}の国教の影響で首都に広まる（起点は${label(rec.from)}。${tag}）`;
    case 'adopt': return `国家の選択で首都の宗教が${R}に改められた（起点なし: 領内の多数派の信仰に合わせた選択で、特定の州からの伝播ではない。${tag}）`;
  }
}

/** 最初の段の経路の種類（文から読む。集計・表示の見分け用で、照合は文の作り直しで行う） */
export type CapitalConvertLeadVia = 'trade' | 'state' | 'founded' | 'reform' | 'adopt' | 'norecord' | 'legacy' | 'other';
export function capitalConvertLeadVia(step: string): CapitalConvertLeadVia {
  if (step.includes(CAPITAL_CONVERTS_LEGACY_GUESS)) return 'legacy';
  if (step.includes(CAPITAL_CONVERTS_NO_RECORD)) return 'norecord';
  if (step.includes(`${CAPITAL_CONVERTS_RECORDED}）`)) {
    if (step.includes('から交易路の伝播で首都に広まる')) return 'trade';
    if (step.includes('で改革派として成立した')) return 'reform';
    if (step.includes('で成立した')) return 'founded';
    if (step.includes('の国教の影響で首都に広まる')) return 'state';
    if (step.includes('国家の選択で首都の宗教が')) return 'adopt';
  }
  return 'other';
}
