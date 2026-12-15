// AI プロバイダの切り替え。既定は Gemini（無料枠）。Anthropic は有料の選択肢として残す。
// キーとモデルはプロバイダごとに分けて、このブラウザの localStorage にだけ保存する。
// 片方が失敗しても、もう片方へ自動で切り替えることはしない（意図しない課金を防ぐ）。
import type { PointContext } from './context';
import type { AiTurn } from './common';
import { MODELS, askClaude, type ChatMessage, type ModelId } from './claude';
import { GEMINI_MODELS, askGemini, type GeminiContent, type GeminiModelId } from './gemini';

export const PROVIDERS = [
  { id: 'gemini', label: 'Gemini（無料枠）' },
  { id: 'anthropic', label: 'Claude（有料）' },
] as const;
export type ProviderId = (typeof PROVIDERS)[number]['id'];
export const DEFAULT_PROVIDER: ProviderId = 'gemini';

export const PROVIDER_MODELS: Record<ProviderId, readonly { id: string; label: string }[]> = {
  gemini: GEMINI_MODELS,
  anthropic: MODELS,
};

const P = 'isekai-world-map:';
const STORAGE = {
  provider: `${P}ai-provider`,
  key: { gemini: `${P}gemini-key`, anthropic: `${P}anthropic-key` },
  model: { gemini: `${P}gemini-model`, anthropic: `${P}anthropic-model` },
} as const;

type KV = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
function ls(): KV | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export const getProvider = (st: KV | null = ls()): ProviderId => {
  const v = st?.getItem(STORAGE.provider);
  return PROVIDERS.some((p) => p.id === v) ? (v as ProviderId) : DEFAULT_PROVIDER;
};
export const setProvider = (p: ProviderId, st: KV | null = ls()) => st?.setItem(STORAGE.provider, p);

export const getApiKey = (p: ProviderId, st: KV | null = ls()) => st?.getItem(STORAGE.key[p]) ?? '';
export const setApiKey = (p: ProviderId, k: string, st: KV | null = ls()) => (k ? st?.setItem(STORAGE.key[p], k) : st?.removeItem(STORAGE.key[p]));

export const getModel = (p: ProviderId, st: KV | null = ls()): string => {
  const m = st?.getItem(STORAGE.model[p]);
  const list = PROVIDER_MODELS[p];
  return list.some((x) => x.id === m) ? (m as string) : list[0].id;
};
export const setModel = (p: ProviderId, m: string, st: KV | null = ls()) => st?.setItem(STORAGE.model[p], m);

/** プロバイダごとの会話履歴（形式はプロバイダ固有。プロバイダを変えたら履歴は捨てる） */
export type History = { provider: 'gemini'; items: GeminiContent[] } | { provider: 'anthropic'; items: ChatMessage[] };

export const emptyHistory = (p: ProviderId): History => (p === 'gemini' ? { provider: 'gemini', items: [] } : { provider: 'anthropic', items: [] });

/** 利用者の発言を履歴に足して 1 往復する。戻り値の history は応答まで含む */
export async function ask(apiKey: string, model: string, ctx: PointContext, history: History, text: string, fetchImpl?: typeof fetch): Promise<{ turn: AiTurn; history: History }> {
  if (history.provider === 'gemini') {
    const next: GeminiContent[] = [...history.items, { role: 'user', parts: [{ text }] }];
    const { turn, assistant } = await askGemini(apiKey, model as GeminiModelId, ctx, next, fetchImpl);
    return { turn, history: { provider: 'gemini', items: [...next, assistant] } };
  }
  const next: ChatMessage[] = [...history.items, { role: 'user', content: text }];
  const { turn, assistant } = await askClaude(apiKey, model as ModelId, ctx, next, fetchImpl);
  return { turn, history: { provider: 'anthropic', items: [...next, assistant] } };
}
