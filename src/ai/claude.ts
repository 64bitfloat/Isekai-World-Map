// Anthropic（Claude）との対話。有料。API キーは利用者が持ち込む（BYOK）。キーはこのブラウザの localStorage にだけ保存し、
// リクエストは利用者のブラウザから Anthropic API へ直接送る（開発者のサーバーは経由しない）。
import Anthropic from '@anthropic-ai/sdk';
import type { PointContext } from './context';
import { AiError, SCHEMA, parseTurn, redact, systemPrompt, type AiTurn } from './common';

export { AiError, checkProposals, systemPrompt, type CheckedProposal, type Proposal, type AiTurn } from './common';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5（安価）' },
] as const;
export type ModelId = (typeof MODELS)[number]['id'];

export type ChatMessage = Anthropic.Beta.BetaMessageParam;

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
    if (err instanceof Anthropic.AuthenticationError) throw new AiError('Anthropic の API キーが無効です。設定を確認してください。', 'auth');
    if (err instanceof Anthropic.PermissionDeniedError) throw new AiError('この API キーではこのモデルを使えません。', 'model');
    if (err instanceof Anthropic.NotFoundError) throw new AiError(`モデル ${model} は利用できません。別のモデルを選んでください。`, 'model');
    if (err instanceof Anthropic.RateLimitError) throw new AiError('利用上限に達しました。しばらく待ってから再度お試しください。', 'quota');
    if (err instanceof Anthropic.APIConnectionError) throw new AiError('Anthropic API に接続できませんでした。');
    if (err instanceof Anthropic.APIError) throw new AiError(redact(`API エラー ${err.status}: ${err.message}`, apiKey));
    throw err;
  }
  if (res.stop_reason === 'refusal') throw new AiError('この依頼には応答できませんでした（安全上の理由）。言い換えてお試しください。', 'safety');
  if (res.stop_reason === 'max_tokens') throw new AiError('応答が長すぎて途中で切れました。質問を絞ってください。');
  const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  return { turn: parseTurn(ctx, text), assistant: { role: 'assistant', content: res.content } };
}
