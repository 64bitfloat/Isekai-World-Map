// Claude との対話。API キーは利用者が持ち込む（BYOK）。キーはこのブラウザの localStorage にだけ保存し、
// リクエストは利用者のブラウザから Anthropic API へ直接送る（開発者のサーバーは経由しない）。
import Anthropic from '@anthropic-ai/sdk';
import { RECORD_FIELDS, RECORD_FIELD_LABEL, type RecordField } from './records';
import { contextToText, type PointContext } from './context';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5（既定）' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5（安価）' },
] as const;
export type ModelId = (typeof MODELS)[number]['id'];

const KEY_STORAGE = 'isekai-world-map:anthropic-key';
const MODEL_STORAGE = 'isekai-world-map:anthropic-model';

function ls(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}
export const getApiKey = () => ls()?.getItem(KEY_STORAGE) ?? '';
export const setApiKey = (k: string) => (k ? ls()?.setItem(KEY_STORAGE, k) : ls()?.removeItem(KEY_STORAGE));
export const getModel = (): ModelId => {
  const m = ls()?.getItem(MODEL_STORAGE);
  return MODELS.some((x) => x.id === m) ? (m as ModelId) : MODELS[0].id;
};
export const setModel = (m: ModelId) => ls()?.setItem(MODEL_STORAGE, m);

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

const SCHEMA = {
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

export type ChatMessage = Anthropic.Beta.BetaMessageParam;

export class AiError extends Error {}

/** 1 往復。messages は利用者の最新の発言まで含む。戻り値の assistant はそのまま履歴に追加する */
export async function askClaude(
  apiKey: string,
  model: ModelId,
  ctx: PointContext,
  messages: ChatMessage[],
  /** テスト用: 通信を差し替える */
  fetchImpl?: typeof fetch,
): Promise<{ turn: AiTurn; assistant: ChatMessage }> {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: fetchImpl ? 0 : 2, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  let res: Anthropic.Beta.BetaMessage;
  try {
    res = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: [{ type: 'text', text: systemPrompt(ctx), cache_control: { type: 'ephemeral' } }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
      messages,
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new AiError('API キーが無効です。設定を確認してください。');
    if (err instanceof Anthropic.PermissionDeniedError) throw new AiError('この API キーではこのモデルを使えません。');
    if (err instanceof Anthropic.RateLimitError) throw new AiError('利用上限に達しました。しばらく待ってから再度お試しください。');
    if (err instanceof Anthropic.APIConnectionError) throw new AiError('Anthropic API に接続できませんでした。');
    if (err instanceof Anthropic.APIError) throw new AiError(`API エラー ${err.status}: ${err.message}`);
    throw err;
  }
  if (res.stop_reason === 'refusal') throw new AiError('この依頼には応答できませんでした（安全上の理由）。言い換えてお試しください。');
  if (res.stop_reason === 'max_tokens') throw new AiError('応答が長すぎて途中で切れました。質問を絞ってください。');
  const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  let parsed: { reply: string; proposals: Proposal[] };
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new AiError('応答を解釈できませんでした。');
  }
  return {
    turn: { reply: parsed.reply ?? '', proposals: checkProposals(ctx, parsed.proposals ?? []) },
    assistant: { role: 'assistant', content: res.content },
  };
}
