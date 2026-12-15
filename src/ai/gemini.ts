// Google Gemini API との対話（既定のプロバイダ）。無料枠で使える。
// API キーは利用者が持ち込む（BYOK）。キーはこのブラウザの localStorage にだけ保存し、
// リクエストは利用者のブラウザから Gemini API（generateContent）へ直接送る。キーは URL ではなくヘッダーで送る。
//
// 仕様の出典（2026-12-15 に確認）:
// - エンドポイント・リクエスト/レスポンス: https://aistudio.google.com/api-reference/generate-content/generate-content
// - 構造化出力（JSON スキーマ）: https://aistudio.google.com/docs/structured-output
// - モデルと無料枠: https://aistudio.google.com/docs/models / https://aistudio.google.com/docs/pricing
// - レート制限（429、RPD は太平洋時間の午前 0 時にリセット）: https://aistudio.google.com/docs/rate-limits
import type { PointContext } from './context';
import { AiError, SCHEMA, parseTurn, redact, systemPrompt, type AiTurn } from './common';

/** 無料枠（Free Tier）がある現行モデルだけを並べる */
export const GEMINI_MODELS = [
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' },
] as const;
export type GeminiModelId = (typeof GEMINI_MODELS)[number]['id'];

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
}
export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

interface GeminiResponse {
  candidates?: { content?: GeminiContent; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
}
interface GeminiErrorBody {
  error?: { code?: number; message?: string; status?: string; details?: { reason?: string }[] };
}

const SAFETY_REASONS = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION', 'IMAGE_SAFETY', 'LANGUAGE']);

/** HTTP エラーを、キー不正 / 無料枠の上限 / モデル利用不可 / その他 に分ける。
 *  上限に達しても有料のプロバイダへは切り替えない（意図しない課金を防ぐ） */
export function geminiError(status: number, body: GeminiErrorBody | null, model: string, apiKey: string): AiError {
  const e = body?.error;
  const reasons = (e?.details ?? []).map((d) => d.reason ?? '');
  const msg = redact(e?.message ?? '', apiKey);
  if (status === 401 || reasons.includes('API_KEY_INVALID') || /API key not valid/i.test(msg))
    return new AiError('Gemini の API キーが無効です。Google AI Studio で発行したキーか確認してください。', 'auth');
  if (status === 403)
    return new AiError('この API キーでは Gemini API を使えません（キーの制限設定、またはプロジェクトのアクセスが拒否されています）。Google AI Studio でキーを確認してください。', 'auth');
  if (status === 429)
    return new AiError(
      'Gemini の無料枠の上限に達しました（1 分あたり、または 1 日あたりの回数・トークン数）。1 分ほど待って再度お試しください。1 日の上限は太平洋時間の午前 0 時（日本時間の 17 時、夏時間中は 16 時）にリセットされます。有料のプロバイダへ自動で切り替えることはしません。',
      'quota',
    );
  if (status === 404) return new AiError(`モデル ${model} は利用できません（提供終了・名前の変更の可能性があります）。別のモデルを選んでください。`, 'model');
  return new AiError(`Gemini API エラー ${status}${e?.status ? ` ${e.status}` : ''}${msg ? `: ${msg}` : ''}`);
}

/** 1 往復。contents は利用者の最新の発言まで含む。戻り値の assistant はそのまま履歴に追加する */
export async function askGemini(
  apiKey: string,
  model: GeminiModelId,
  ctx: PointContext,
  contents: GeminiContent[],
  /** テスト用: 通信を差し替える */
  fetchImpl: typeof fetch = fetch,
): Promise<{ turn: AiTurn; assistant: GeminiContent }> {
  let res: Response;
  try {
    res = await fetchImpl(`${ENDPOINT}/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt(ctx) }] },
        contents,
        generationConfig: { responseMimeType: 'application/json', responseJsonSchema: SCHEMA, maxOutputTokens: 16000 },
      }),
    });
  } catch {
    throw new AiError('Gemini API に接続できませんでした。');
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok) throw geminiError(res.status, body as GeminiErrorBody | null, model, apiKey);

  const data = (body ?? {}) as GeminiResponse;
  if (data.promptFeedback?.blockReason) throw new AiError('この依頼には応答できませんでした（安全上の理由）。言い換えてお試しください。', 'safety');
  const cand = data.candidates?.[0];
  const reason = cand?.finishReason ?? '';
  if (reason === 'MAX_TOKENS') throw new AiError('応答が長すぎて途中で切れました。質問を絞ってください。');
  if (SAFETY_REASONS.has(reason)) throw new AiError('この依頼には応答できませんでした（安全上の理由）。言い換えてお試しください。', 'safety');
  const parts = cand?.content?.parts ?? [];
  // 思考の部分（thought: true）は除き、回答のテキストだけを使う
  const text = parts.filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('');
  if (!text) throw new AiError('応答が空でした。もう一度お試しください。');
  return { turn: parseTurn(ctx, text), assistant: { role: 'model', parts } };
}
