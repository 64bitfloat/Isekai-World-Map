// プロバイダ（Gemini / Anthropic）に共通の部分: 応答の形式・システムプロンプト・提案の根拠検査・エラー。
// どのプロバイダの応答も parseTurn で同じ内部形式に正規化し、同じ checkProposals で検査する。
import { RECORD_FIELDS, RECORD_FIELD_LABEL, type RecordField } from './records';
import { contextToText, type PointContext } from './context';

export interface Proposal {
  field: RecordField;
  value: string;
  why: string;
  evidence: string[];
}
export interface CheckedProposal extends Proposal {
  /** 採用できない理由（null = 採用可） */
  rejected: string | null;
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
    `- 提案の項目（field）は ${fields} のいずれか。利用者が求めていない項目まで一度に全部提案しなくてよい。`,
    '- 都市名は、その土地の民族・言語の響き（データの民族名・国名の音）に合わせる。',
    '- reply は簡潔な日本語で。提案の中身は proposals に入れ、reply で繰り返さない。',
    '',
    '# この地点の環境データ',
    contextToText(ctx),
  ].join('\n');
}

/** 提案の根拠を検査する: 引用がない・存在しない ID を引用した・説明が空の提案は採用しない */
export function checkProposals(ctx: PointContext, proposals: Proposal[]): CheckedProposal[] {
  const ids = new Set(ctx.evidence.map((e) => e.id));
  return proposals.map((p) => {
    let rejected: string | null = null;
    if (!RECORD_FIELDS.includes(p.field)) rejected = `未知の項目 ${p.field}`;
    else if (!p.value.trim()) rejected = '内容が空';
    else if (!p.why.trim()) rejected = '理由の説明がない';
    else if (p.evidence.length === 0) rejected = '環境データの根拠が引用されていない';
    else {
      const bad = p.evidence.filter((id) => !ids.has(id));
      if (bad.length) rejected = `存在しない根拠 ID を引用: ${bad.join(', ')}`;
    }
    return { ...p, rejected };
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
