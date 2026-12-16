// プロバイダ（Gemini / Anthropic）に共通の部分: 応答の形式・システムプロンプト・提案の根拠検査・エラー。
// どのプロバイダの応答も parseTurn で同じ内部形式に正規化し、同じ checkProposals で検査する。
import { RECORD_FIELDS, RECORD_FIELD_LABEL, type RecordField } from './records';
import { contextToText, meaningBefore, parseQuantities, quantitiesOf, SCOPE_LABEL, THRESHOLD_MARK, type Evidence, type EvidenceGroup, type PointContext, type Quantity, type QuantityRole } from './context';

export interface Proposal {
  field: RecordField;
  value: string;
  why: string;
  evidence: string[];
}
export interface CheckedProposal extends Proposal {
  /** 採用できない理由（null = 採用可） */
  rejected: string | null;
  /** 項目に関係しないので検査から除外した引用（あれば） */
  excluded?: string[];
}
export interface AiTurn {
  reply: string;
  proposals: CheckedProposal[];
}

/** エラーの種類。画面ではこれで表示を分ける */
export type AiErrorKind = 'auth' | 'quota' | 'model' | 'safety' | 'other';

export class AiError extends Error {
  constructor(
    message: string,
    readonly kind: AiErrorKind = 'other',
  ) {
    super(message);
  }
}

/** 画面でエラーの前に付ける見出し（種類ごとに区別して表示する） */
export const ERROR_TITLE: Record<AiErrorKind, string> = {
  auth: '【キーの問題】',
  quota: '【無料枠・利用上限】',
  model: '【モデルを使えない】',
  safety: '【応答できない内容】',
  other: '【エラー】',
};

/** 応答の JSON スキーマ（両プロバイダの構造化出力に同じものを渡す） */
export const SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: '利用者への返答（日本語）' },
    proposals: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          field: { type: 'string', enum: [...RECORD_FIELDS] },
          value: { type: 'string', description: '提案の内容' },
          why: { type: 'string', description: 'なぜこの地点でそうなるか。引用した環境データの値を挙げて因果で説明する' },
          evidence: { type: 'array', items: { type: 'string' }, description: '引用した根拠 ID（E1 など）' },
        },
        required: ['field', 'value', 'why', 'evidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['reply', 'proposals'],
  additionalProperties: false,
} as const;

export function systemPrompt(ctx: PointContext): string {
  const fields = RECORD_FIELDS.map((f) => `${f}（${RECORD_FIELD_LABEL[f]}）`).join('、');
  return [
    'あなたは架空世界の地図シミュレーターで、利用者と一緒にひとつの地点の都市・文化・生態系・産業・宗教を考える相談相手です。',
    '世界は地球物理と気候、マナ、魔物、3000年の歴史シミュレーションで作られています。技術水準は中世までです（火薬・蒸気機関・近代科学はない）。',
    '',
    '# 守ること',
    '- 提案は、下の環境データが示す範囲の中だけで行う。データにない資源・気候・地形・川・海・政治状況を前提にしない。',
    '- すべての提案に「なぜここでそうなるのか」を付ける。引用する根拠 ID（E1 など）の値を挙げ、原因 → 結果の連鎖で説明する。',
    '- 根拠 ID は下の一覧にあるものだけを使う。根拠を示せない提案はしない。データから言えないことを聞かれたら、言えないと答え、代わりにデータから言えることを示す。',
    '- 推測を含むときは「推測」と明記する。',
    '- 説明に数値を書くときは、引用した根拠の値をそのまま（丸めるなら書いた桁の範囲で）単位つきで使う。引用していない値や計算していない値を書かない。判定の条件（閾値）の数をその地点の値として書かない。',
    '- 根拠の〔今の対象の成り立ち〕は、今この地点を含む国・民族・宗教の起こりで、当時この地点を含んでいたとは限らない。当時の所属の根拠に使わない。',
    '- 対象範囲や時点の合わない根拠（参照年より後の値、この地点を含まない対象の値）を 1 件でも引用した提案は採用されない。',
    '- 根拠の〔 〕は、対象範囲（地点・州・国・民族・宗教と年）・主張の性質（計算値・モデル・解釈）・架空の対象かを示す。提案の項目に関係する分野の根拠を引用する（都市名なら民族・言語、宗教なら宗教・マナ・因果など）。解釈だけを根拠にしない。',
    `- 提案の項目（field）は ${fields} のいずれか。利用者が求めていない項目まで一度に全部提案しなくてよい。`,
    '- 都市名は、その土地の民族・言語の響き（データの民族名・国名の音）に合わせる。',
    '- reply は簡潔な日本語で。提案の中身は proposals に入れ、reply で繰り返さない。',
    '',
    '# この地点の環境データ',
    contextToText(ctx),
  ].join('\n');
}

/** 提案の項目ごとに、根拠になりうる分野（型）。都市名は民族・言語・国の根拠が要る */
export const FIELD_GROUPS: Record<RecordField, EvidenceGroup[]> = {
  name: ['人の営み'],
  climateCulture: ['位置', '地形', '気候', '水', '人の営み', '因果'],
  ecosystem: ['位置', '地形', '気候', '水', 'マナ・魔物', '因果'],
  industry: ['地形', '気候', '水', '資源', '交易', '国の特色', 'マナ・魔物', '人の営み', '因果'],
  religion: ['人の営み', 'マナ・魔物', '因果', '国の特色', '気候', '水'],
};
const NAME_LABELS = /^(民族|言語|支配する国|国の成り立ち|民族の成り立ち)/;
/** 根拠がその項目に関係するか（型と対象で判定） */
export function relevant(field: RecordField, e: Evidence): boolean {
  if (!FIELD_GROUPS[field].includes(e.group) && !(field === 'name' && e.group === '因果' && NAME_LABELS.test(e.label))) return false;
  if (field === 'name') return NAME_LABELS.test(e.label);
  if (field === 'religion' && e.group === '人の営み') return /宗教|民族|言語/.test(e.label);
  return true;
}

/**
 * 根拠の対象範囲・時点がこの地点・参照年と合うか。
 *  - 時点: 参照年より後の値（将来の情報）は使えない。今の状態を表す根拠（州・国・民族・宗教の値）は参照年の値に限る。
 *    過去の出来事・成り立ち（因果）は参照年以前ならよい
 *  - 対象: 地点はこの地点、州・国・民族・宗教は参照年にこの地点を含むもの
 */
export function scopeMatches(ctx: PointContext, e: Evidence): string | null {
  const s = e.scope;
  if (s.year != null) {
    if (ctx.year == null) return `参照年がないのに ${s.year} 年の値`;
    if (s.year > ctx.year) return `参照年 ${ctx.year} 年より後（${s.year} 年）の値`;
    if (e.group !== '因果' && s.level !== 'cell' && s.year !== ctx.year) return `${s.year} 年の値で、参照年 ${ctx.year} 年の状態ではない`;
  }
  if (s.level === 'cell') return s.target === ctx.cell ? null : `地点 #${s.target} はこの地点ではない`;
  const now = ctx.anchor[s.level];
  if (s.year != null && ctx.year != null && s.year < ctx.year) {
    // 今の対象の成り立ち（relation で明示したものだけ）: 今この地点を含む対象なら使える。当時の所属の根拠にはならない
    if (s.relation === 'currentEntityHistory') {
      return s.target === now ? null : `${SCOPE_LABEL[s.level]} #${s.target} は今この地点を含む対象ではない（成り立ちは今の対象のものだけ引ける）`;
    }
    // 過去の状態・所属: その年のスナップショットでこの地点を含んでいた対象（anchorAt[year]）だけ。今の対象でも、当時含んでいなければ通さない
    const then = ctx.anchorAt?.[s.year]?.[s.level];
    if (then === undefined) return `${s.year} 年にこの地点を含んでいたかを照合できない（${SCOPE_LABEL[s.level]} #${s.target}）`;
    if (s.target === then) return null;
    return `${SCOPE_LABEL[s.level]} #${s.target} は ${s.year} 年にこの地点を含まない${s.target === now ? '（今の対象だが、当時の所属・状態の根拠にはならない）' : ''}`;
  }
  if (now == null || s.target !== now) return `${SCOPE_LABEL[s.level]} #${s.target} はこの地点を含まない`;
  return null;
}

/** 説明の数値の根拠になる数量の役割（閾値・番号は、その対象の値ではないので根拠にしない） */
const SUPPORTING: ReadonlySet<QuantityRole> = new Set<QuantityRole>(['measured', 'probability', 'year']);
/**
 * 根拠のうち、説明の数値の根拠にできる数量。
 *  - 役割が値（計算値・実測値・確率・年）のもの
 *  - 役割未確認（生成時に数量を設定していない根拠から取り出したもの）は、根拠の文字列に閾値・条件の印がないときだけ
 *    （印があれば、どの数が閾値かを区別できないので根拠にしない）
 */
export function supportingQuantities(e: Evidence): Quantity[] {
  const unverifiedOk = !THRESHOLD_MARK.test(e.value);
  return quantitiesOf(e).filter((q) => q.unit && (SUPPORTING.has(q.role) || (q.role === 'unverified' && unverifiedOk)));
}
/**
 * 説明に書かれた単位つきの量のうち、引用した根拠の数量に見当たらないもの。
 *  - 単位を正規化し（℃ → °C、万人 → 人 …）、同じ単位の数量とだけ比べる（12°C を 12 km の根拠にしない）
 *  - 根拠の数量のうち、根拠にできるもの（supportingQuantities）とだけ比べる（判定の閾値を地点の値として書いても通さない）
 *  - 意味: 説明の数値の直前に量の名前（MEANING_TERMS）があり、根拠の数量にも意味 ID があるなら、同じ意味 ID の数量とだけ比べる
 *    （年降水量 800 mm を「夏半年の降水量 800 mm」の根拠にしない）。どちらかに意味がなければ、単位と値だけで比べる
 *  - 同じ値とみなす幅は、根拠の表示の丸めの幅（生成時に渡したもの）と説明の数の幅の大きいほうの半分。
 *    説明の数の幅は小数の桁から決め、「約」と書いた数だけ末尾の 0 を丸めとして読む（約 1,200 → 100 の幅）
 *  - 単位のない数は照合しない。大小関係（高い / 低い）は照合しない
 */
export function unsupportedQuantities(why: string, cited: readonly Evidence[]): string[] {
  const pool = cited.flatMap(supportingQuantities);
  const out: string[] = [];
  for (const m of why.matchAll(QUANTITY_IN_TEXT)) {
    const approx = /(約|およそ|ほぼ)\s*$/.test(why.slice(0, m.index));
    const [q] = parseQuantities(`${approx ? '約' : ''}${m[0]}`, 'why');
    if (!q || !q.unit || q.role === 'id') continue;
    const meaning = meaningBefore(why, m.index!);
    if (!pool.some((b) => b.unit === q.unit && Math.abs(q.value - b.value) <= Math.max(q.precision, b.precision) / 2 + 1e-9
      && !(meaning && b.meaningId && b.meaningId !== meaning))) out.push(m[0].trim());
  }
  return out;
}
/** 説明の中の単位つきの量（parseQuantities と同じ単位の並び。単位のない数は拾わない） */
const QUANTITY_IN_TEXT = /(?:#\s*)?-?\d[\d,]*(?:\.\d+)?\s*(?:百万人|万人|億人|人\/km²|m³\/s|km²|km|mm|m(?![a-zA-Z³²/])|°C|℃|t\/年|%|％|か月|か国|州|倍|年|人|日)/g;

/** 根拠検査が確かめること・確かめないこと（画面に出す） */
export const CHECK_SCOPE_NOTE =
  '根拠検査は、引用した ID の実在・項目との関係・対象範囲と時点（過去の所属はその年にこの地点を含んでいた対象だけ。今の国・民族・宗教の成り立ちは「今の対象の成り立ち」として別扱い）・解釈だけでないか・説明の単位つきの数値が、引用した根拠の同じ単位の値（閾値・番号を除く）に表示の丸めの範囲で一致するかを機械的に確かめるだけ。' +
  '「今の対象の成り立ち」は今の国・民族・宗教の由来を示す根拠として引けるが、説明の文がある年にこの地点がどこに属したかを主張していても、その文を判定できない（引用の対象と時点は照合するが、文の中の所属の主張は照合しない。他の適切な根拠と一緒に引けば、誤った所属の文が通りうる）。所属の根拠には「過去にこの地点を支配した国」を引く。' +
  '数値の意味は、数値の直前に書かれた量の名前（年降水量・最暖月など）と、根拠に付けた意味が両方あるときだけ照合する（どちらかになければ単位と値だけ）。' +
  '根拠の文字列から取り出しただけの数（役割未確認）は、その文字列に閾値・条件の印があれば根拠にしない。末尾の 0 を丸めとして読むのは「約」と書いた数だけ。' +
  '大小関係（高い / 低いの逆転など）・因果の正しさは検査しないので、数値・単位・量の名前が一致すれば意味が逆でも通りうる。';

/** 提案の根拠を検査する: 引用がない・存在しない ID を引用した・説明が空の提案は採用しない。
 *  - 対象範囲・時点の合わない根拠（この地点を含まない対象・参照年より後・その年にこの地点を含んでいなかった対象）を
 *    1 件でも引用した提案は採用しない（適切な根拠と一緒に引いても通さない）
 *  - 項目に関係しない根拠は除外して（excluded に記録）、残りで検査する。関係する根拠がなければ採用しない
 *  - 解釈（計算していない仮説）は、計算値・モデルの根拠を補う説明としてだけ引ける（それだけでは根拠にならない）
 *  - 説明に書いた量（数値 + 単位）が、関係する引用の値に見当たらなければ採用しない
 *  意味（因果・大小関係）の正しさは検査しない（CHECK_SCOPE_NOTE） */
export function checkProposals(ctx: PointContext, proposals: Proposal[]): CheckedProposal[] {
  const ids = new Set(ctx.evidence.map((e) => e.id));
  const byId = new Map(ctx.evidence.map((e) => [e.id, e]));
  return proposals.map((p) => {
    let rejected: string | null = null;
    let excluded: string[] = [];
    if (!RECORD_FIELDS.includes(p.field)) rejected = `未知の項目 ${p.field}`;
    else if (!p.value.trim()) rejected = '内容が空';
    else if (!p.why.trim()) rejected = '理由の説明がない';
    else if (p.evidence.length === 0) rejected = '環境データの根拠が引用されていない';
    else {
      const bad = p.evidence.filter((id) => !ids.has(id));
      if (bad.length) rejected = `存在しない根拠 ID を引用: ${bad.join(', ')}`;
      else {
        const cited = [...new Set(p.evidence)].map((id) => byId.get(id)!);
        const out = cited.filter((e) => scopeMatches(ctx, e));
        const rel = cited.filter((e) => relevant(p.field, e));
        excluded = cited.filter((e) => !relevant(p.field, e)).map((e) => e.id);
        if (out.length) rejected = `対象範囲・時点の合わない根拠を引用している（1 件でも含む提案は採用しない）: ${out.map((e) => `${e.id}（${scopeMatches(ctx, e)}）`).join(', ')}`;
        else if (!rel.length) rejected = `引用した根拠が項目「${RECORD_FIELD_LABEL[p.field]}」に関係しない: ${cited.map((e) => `${e.id}（${e.group}: ${e.label}）`).join(', ')}`;
        else if (rel.every((e) => e.nature === 'inference')) rejected = `解釈だけを根拠にしている: ${rel.map((e) => e.id).join(', ')}（解釈は計算値の根拠にならない。計算値かモデルの根拠を引用する）`;
        else {
          const unsupported = unsupportedQuantities(p.why, rel);
          if (unsupported.length) rejected = `説明の数値が、引用した根拠の値に見当たらない: ${unsupported.join('、')}`;
        }
      }
    }
    return { ...p, rejected, ...(excluded.length ? { excluded } : {}) };
  });
}

const str = (x: unknown) => (typeof x === 'string' ? x : '');

/** モデルが返した JSON テキストを内部形式に正規化し、根拠検査を通す。
 *  スキーマから外れた値（型違い・欠落）は空として扱うので、検査で必ず不採用になる */
export function parseTurn(ctx: PointContext, text: string): AiTurn {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AiError('応答を解釈できませんでした。');
  }
  if (!raw || typeof raw !== 'object') throw new AiError('応答を解釈できませんでした。');
  const o = raw as { reply?: unknown; proposals?: unknown };
  const list = Array.isArray(o.proposals) ? o.proposals : [];
  const proposals: Proposal[] = list.map((p) => {
    const q = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
    return {
      field: str(q.field) as RecordField,
      value: str(q.value),
      why: str(q.why),
      evidence: Array.isArray(q.evidence) ? q.evidence.filter((x): x is string => typeof x === 'string') : [],
    };
  });
  return { reply: str(o.reply), proposals: checkProposals(ctx, proposals) };
}

/** エラー文からキーを取り除く（念のため。キーを画面やログに出さない） */
export function redact(message: string, apiKey: string): string {
  return apiKey && apiKey.length >= 4 ? message.split(apiKey).join('＊＊＊') : message;
}
