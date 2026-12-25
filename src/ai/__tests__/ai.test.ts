// AI 対話（ロードマップ §1）: 環境データの組み立て・提案の根拠検査・地点の記録・API の往復
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../../engine/world';
import { getGrid } from '../../engine/sphere';
import { HISTORY_YEARS, simulateHistory, snapshotAt } from '../../engine/history';
import { KOPPEN_INFO } from '../../engine/climate';
import { auditCapitalConvertChain, capitalConvertChainGradeLabel } from '../../engine/claimAudit';
import { buildPointContext, contextToText } from '../context';
import { deleteRecord, loadRecords, saveRecord, worldKey, type PointRecord } from '../records';
import { AiError, askClaude, checkProposals, systemPrompt } from '../claude';
import { ERROR_TITLE, parseTurn, type AiErrorKind } from '../common';
import { askGemini } from '../gemini';
import { ask, emptyHistory, getApiKey, getModel, getProvider, setApiKey, setProvider } from '../provider';

const world = generateWorld({ seed: 'isekai', terrainVersion: 3 });
const history = simulateHistory(world);
const g = getGrid();
const year = HISTORY_YEARS;

// 人口が最大の州の州都（国・民族・宗教・交易がそろう地点）
const snap = snapshotAt(history, year);
let best = 0;
for (let p = 1; p < history.map.provinces.length; p++) if (snap.population[p] > snap.population[best]) best = p;
const cell = history.map.provinces[best].center;
const gx = cell % g.W, gy = Math.floor(cell / g.W);
const oceanCell = (() => {
  for (let i = 0; i < g.N; i++) if (world.elevation[i] < -2000) return i;
  return -1;
})();

const val = (ctx: ReturnType<typeof buildPointContext>, label: string) => ctx.evidence.find((e) => e.label === label)?.value;
const idOf = (ctx: ReturnType<typeof buildPointContext>, label: string) => ctx.evidence.find((e) => e.label === label)!.id;

describe('環境データ（AI に渡す地点の情報）', () => {
  const ctx = buildPointContext(world, history, gx, gy, year);

  it('ロードマップの項目がすべて入り、値はシミュレーション値と一致する', () => {
    for (const label of ['緯度・経度', '標高', '年平均気温', '年降水量', 'ケッペン気候区分', '海までの距離', '湖までの距離', '体感マナ', '魔物の脅威', 'この地点の資源', '州の資源', '支配する国', '民族', '言語', '宗教', '魔石の在庫', '塩の収支（州）', '交易路']) {
      expect(val(ctx, label), label).toBeDefined();
    }
    expect(val(ctx, '年平均気温')).toBe(`${world.climate.temperature[cell].toFixed(1)} °C`);
    expect(val(ctx, '年降水量')).toBe(`${Math.round(world.climate.precipitation[cell]).toLocaleString('ja-JP')} mm`);
    expect(val(ctx, 'ケッペン気候区分')).toContain(KOPPEN_INFO[world.climate.koppen[cell]].code);
    expect(val(ctx, '民族')).toBe(history.cultures[snap.culture[best]].name);
    expect(ctx.year).toBe(year);
    expect(ctx.world).toBe(worldKey(world));
  });

  it('関連する因果（地理の成り立ち・国の起源・この州の出来事）が根拠として入る', () => {
    expect(ctx.evidence.some((e) => e.group === '因果' && e.label.startsWith('成り立ち:'))).toBe(true);
    expect(ctx.evidence.some((e) => e.label.startsWith('国の成り立ち:'))).toBe(true);
    const evs = history.events.filter((x) => x.province === best && x.year <= year);
    // 次の作業22周目追補2: 21 周目から、首都の改宗の連鎖の出来事はラベルの末尾に連鎖の最初の段の格付けが付く（context.ts の chainGrade）。
    // 移動の既定オン（版 29）で isekai の最大人口の州の最後の出来事がこの種類になったので、期待するラベルも同じ関数で作る（付かない出来事では空）
    if (evs.length) {
      const last = evs[evs.length - 1];
      const a = auditCapitalConvertChain(history, history.events.indexOf(last));
      const grade = a ? `（首都の改宗の起点の段: ${capitalConvertChainGradeLabel(a)}）` : '';
      expect(ctx.evidence.some((e) => e.label === `この州の出来事: ${last.year}年 ${last.title}${grade}`)).toBe(true);
    }
  });

  it('根拠 ID は E1 からの連番で重複がなく、テキストにすべて現れる', () => {
    const ids = ctx.evidence.map((e) => e.id);
    expect(ids).toEqual(ids.map((_, k) => `E${k + 1}`));
    const text = contextToText(ctx);
    for (const e of ctx.evidence) expect(text).toContain(`${e.id} ${e.label}: ${e.value}`);
    expect(text).not.toContain('→ →');
    expect(new Set(ctx.evidence.map((e) => e.label)).size).toBe(ctx.evidence.length);
  });

  it('歴史が未計算でも地理の環境データだけで組み立てられる（キーなしでも使える）', () => {
    const c0 = buildPointContext(world, null, gx, gy, year);
    expect(c0.year).toBeNull();
    expect(val(c0, '年平均気温')).toBeDefined();
    expect(val(c0, '支配する国')).toBeUndefined();
  });

  it('海のセルは海として扱い、陸の項目を持たない', () => {
    const c = buildPointContext(world, history, oceanCell % g.W, Math.floor(oceanCell / g.W), year);
    expect(c.ocean).toBe(true);
    expect(val(c, '年降水量')).toBeUndefined();
  });

  it('システムプロンプトに規則と環境データ全体が入る', () => {
    const sp = systemPrompt(ctx);
    expect(sp).toContain('環境データが示す範囲の中だけ');
    expect(sp).toContain('なぜここでそうなるのか');
    expect(sp).toContain(contextToText(ctx));
  });
});

describe('提案の根拠検査', () => {
  const ctx = buildPointContext(world, history, gx, gy, year);
  it('根拠のない提案・存在しない ID・説明のない提案は採用しない', () => {
    const out = checkProposals(ctx, [
      { field: 'industry', value: '製塩', why: 'E3 の値から', evidence: ['E3'] },
      { field: 'industry', value: '製鉄', why: '鉄がありそう', evidence: [] },
      { field: 'religion', value: '海神', why: '海が近い', evidence: ['E999'] },
      { field: 'name', value: 'アルカ', why: ' ', evidence: ['E1'] },
    ]);
    expect(out.map((p) => p.rejected === null)).toEqual([true, false, false, false]);
    expect(out[2].rejected).toContain('E999');
  });

  it('実在する ID でも、項目に関係しない根拠だけ・解釈だけを引いた提案は採用しない', () => {
    const lang = idOf(ctx, '言語');
    const story = idOf(ctx, '国の特色の説明（解釈）');
    const rel = idOf(ctx, '宗教');
    const out = checkProposals(ctx, [
      { field: 'name', value: 'アルカ', why: '緯度から', evidence: ['E1'] },
      { field: 'name', value: 'アルカ', why: '言語の響きから', evidence: [lang] },
      { field: 'religion', value: '海神', why: '国の特色の説明から', evidence: [story] },
      { field: 'religion', value: '海神', why: '国教と国の特色から', evidence: [rel, story] },
      { field: 'ecosystem', value: '照葉樹林', why: '民族から', evidence: [lang] },
    ]);
    expect(out.map((p) => p.rejected === null)).toEqual([false, true, false, true, false]);
    expect(out[0].rejected).toContain('関係しない');
    expect(out[2].rejected).toContain('解釈だけ');
  });

  it('根拠には型・対象範囲（地点・州・国・民族と年）・性質・対象の由来が付き、テキストにも出る', () => {
    const e1 = ctx.evidence[0];
    expect(e1.scope.level).toBe('cell');
    expect(e1.scope.year).toBeNull();
    const lang = ctx.evidence.find((e) => e.label === '言語')!;
    expect(lang.scope.level).toBe('culture');
    expect(lang.scope.year).toBe(year);
    expect(ctx.evidence.find((e) => e.label === '支配する国')!.scope.level).toBe('polity');
    expect(ctx.evidence.find((e) => e.label === '体感マナ')!.subject).toBe('fictional');
    expect(ctx.evidence.find((e) => e.label === '年降水量')!.subject).toBe('earth');
    const ev = ctx.evidence.find((e) => e.label.startsWith('この州の出来事'));
    if (ev) {
      expect(ev.ref).toMatch(/^ev:\d+$/);
      const idx = Number(ev.ref!.slice(3));
      expect(ev.label).toContain(history.events[idx].title);
      expect(ev.scope.year).toBe(history.events[idx].year);
    }
    const text = contextToText(ctx);
    expect(text).toContain(`${lang.id} 言語: ${lang.value} 〔民族 #${lang.scope.target}・${year}年・計算値〕`);
  });
});

/** メモリ上の Storage */
function memStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), raw: m };
}

describe('地点の記録（保存 → 再訪で再表示）', () => {
  const key = worldKey(world);
  const rec = (fields: PointRecord['fields']): PointRecord => ({ world: key, cell, gx, gy, fields, savedAt: '2026-12-15T00:00:00Z' });

  it('保存した記録は同じ世界で読み戻せ、項目単位で追記される', () => {
    const st = memStorage();
    saveRecord(rec({ name: { value: 'アルカディア', why: 'E5 から', evidence: ['E5'] } }), st);
    saveRecord(rec({ industry: { value: '製塩', why: 'E20 から', evidence: ['E20'] } }), st);
    const back = loadRecords(key, st)[cell];
    expect(back.fields.name?.value).toBe('アルカディア');
    expect(back.fields.industry?.evidence).toEqual(['E20']);
  });

  it('同じ条件で生成し直した世界は同じ識別子になり、別の世界の記録とは混ざらない', () => {
    expect(worldKey(generateWorld({ seed: 'isekai', terrainVersion: 3 }))).toBe(key);
    expect(worldKey(generateWorld({ seed: 'alpha', terrainVersion: 3 }))).not.toBe(key);
    const st = memStorage();
    saveRecord(rec({ name: { value: 'X', why: '', evidence: [] } }), st);
    expect(loadRecords('別の世界', st)).toEqual({});
  });

  it('削除でき、壊れたデータは空として扱う', () => {
    const st = memStorage();
    saveRecord(rec({ name: { value: 'X', why: '', evidence: [] } }), st);
    expect(Object.keys(deleteRecord(key, cell, st))).toHaveLength(0);
    st.raw.set('isekai-world-map:records:v1:' + key, '{壊れた');
    expect(loadRecords(key, st)).toEqual({});
  });
});

describe('API の往復（通信は差し替え）', () => {
  const ctx = buildPointContext(world, history, gx, gy, year);
  const reply = (body: object, status = 200) =>
    (async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
  const message = (text: string, stop = 'end_turn') => ({
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text }],
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  });

  it('利用者のキーで送り、構造化出力の提案を根拠検査して返す', async () => {
    let sent: { headers: Headers; body: Record<string, unknown> } | null = null;
    const f = (async (_url: string, init: RequestInit) => {
      sent = { headers: new Headers(init.headers), body: JSON.parse(String(init.body)) };
      const text = JSON.stringify({ reply: '提案です', proposals: [{ field: 'name', value: 'ミラ', why: '言語の響きから', evidence: [idOf(ctx, '言語')] }, { field: 'industry', value: '金鉱', why: '', evidence: [] }] });
      return new Response(JSON.stringify(message(text)), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const { turn, assistant } = await askClaude('sk-ant-test', 'claude-opus-5-5', ctx, [{ role: 'user', content: '都市を作るなら？' }], f);
    expect(sent!.headers.get('authorization') ?? sent!.headers.get('x-api-key')).toContain('sk-ant-test');
    expect(sent!.headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(sent!.body.model).toBe('claude-opus-5-5');
    expect(JSON.stringify(sent!.body.system)).toContain('E1 緯度・経度');
    expect((sent!.body.output_config as { format: { type: string } }).format.type).toBe('json_schema');
    expect(turn.reply).toBe('提案です');
    expect(turn.proposals.map((p) => p.rejected === null)).toEqual([true, false]);
    expect(assistant.role).toBe('assistant');
  });

  it('無効なキー・安全上の拒否はわかる言葉のエラーにする', async () => {
    await expect(askClaude('bad', 'claude-opus-5-5', ctx, [{ role: 'user', content: 'x' }], reply({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401))).rejects.toThrow(AiError);
    await expect(askClaude('k', 'claude-opus-5-5', ctx, [{ role: 'user', content: 'x' }], reply(message('', 'refusal')))).rejects.toThrow('安全上の理由');
  });
});

describe('Gemini（既定のプロバイダ、通信は差し替え）', () => {
  const ctx = buildPointContext(world, history, gx, gy, year);
  const KEY = 'AIza-test-not-a-real-key';
  const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const candidate = (text: string, finishReason = 'STOP', extra: object[] = []) => ({
    candidates: [{ content: { role: 'model', parts: [...extra, { text }] }, finishReason }],
  });

  it('既定のプロバイダは Gemini で、キーとモデルはプロバイダごとに分けて保存する', () => {
    const m = new Map<string, string>();
    const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    expect(getProvider(st)).toBe('gemini');
    expect(getModel('gemini', st)).toBe('gemini-3.8-flash');
    setApiKey('gemini', 'g-key', st);
    setApiKey('anthropic', 'a-key', st);
    expect(getApiKey('gemini', st)).toBe('g-key');
    expect(getApiKey('anthropic', st)).toBe('a-key');
    setApiKey('gemini', '', st);
    expect(getApiKey('gemini', st)).toBe('');
    expect(getApiKey('anthropic', st)).toBe('a-key');
    setProvider('anthropic', st);
    expect(getProvider(st)).toBe('anthropic');
  });

  it('応答をパースして同じ内部形式に正規化し、存在しない根拠 ID・説明のない提案は採用しない', async () => {
    let sent: { url: string; headers: Headers; body: Record<string, any> } | null = null;
    const f = (async (url: string, init: RequestInit) => {
      sent = { url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) };
      const text = JSON.stringify({
        reply: '提案です',
        proposals: [
          { field: 'name', value: 'ミラ', why: '言語の響きから', evidence: [idOf(ctx, '言語')] },
          { field: 'religion', value: '海神', why: '海が近い', evidence: ['E999'] },
          { field: 'industry', value: '金鉱', why: ' ', evidence: ['E2'] },
          { field: 'industry', value: '製塩', why: 'E2 から', evidence: 'E2' },
        ],
      });
      // 思考の部分（thought: true）は回答に混ぜない
      return json(candidate(text, 'STOP', [{ text: '考え中…', thought: true }]));
    }) as unknown as typeof fetch;
    const { turn, history: h } = await ask(KEY, 'gemini-3.8-flash', ctx, emptyHistory('gemini'), '都市を作るなら？', f);
    expect(sent!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent');
    expect(sent!.url).not.toContain(KEY); // キーは URL に載せない
    expect(sent!.headers.get('x-goog-api-key')).toBe(KEY);
    expect(sent!.body.systemInstruction.parts[0].text).toContain('E1 緯度・経度');
    expect(sent!.body.generationConfig.responseMimeType).toBe('application/json');
    expect(sent!.body.generationConfig.responseJsonSchema.required).toEqual(['reply', 'proposals']);
    expect(sent!.body.contents).toEqual([{ role: 'user', parts: [{ text: '都市を作るなら？' }] }]);
    expect(turn.reply).toBe('提案です');
    expect(turn.proposals.map((p) => p.rejected === null)).toEqual([true, false, false, false]);
    expect(turn.proposals[1].rejected).toContain('E999');
    expect(turn.proposals[2].rejected).toBe('理由の説明がない');
    expect(turn.proposals[3].rejected).toBe('環境データの根拠が引用されていない');
    expect(h.provider).toBe('gemini');
    expect(h.items.map((c) => (c as { role: string }).role)).toEqual(['user', 'model']);
  });

  it('同じ提案は Gemini でも Claude でも同じ判定になる（プロバイダで検査を緩めない）', () => {
    const L = idOf(ctx, '言語');
    const ps = [
      { field: 'name', value: 'ミラ', why: '言語から', evidence: [L] },
      { field: 'name', value: 'ミラ', why: '言語から', evidence: [L, 'E0'] },
      { field: 'unknown', value: 'x', why: 'E1 から', evidence: ['E1'] },
    ];
    const t = parseTurn(ctx, JSON.stringify({ reply: '', proposals: ps }));
    expect(t.proposals.map((p) => p.rejected === null)).toEqual([true, false, false]);
    expect(checkProposals(ctx, ps as never).map((p) => p.rejected)).toEqual(t.proposals.map((p) => p.rejected));
  });

  it('429 は無料枠の上限として表示し、有料のプロバイダへ切り替えない', async () => {
    const urls: string[] = [];
    const f = (async (url: string) => {
      urls.push(url);
      return json({ error: { code: 429, message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED' } }, 429);
    }) as unknown as typeof fetch;
    const err = await ask(KEY, 'gemini-3.8-flash', ctx, emptyHistory('gemini'), 'x', f).catch((e) => e);
    expect(err).toBeInstanceOf(AiError);
    expect(err.kind).toBe('quota');
    expect(ERROR_TITLE[err.kind as AiErrorKind]).toBe('【無料枠・利用上限】');
    expect(err.message).toContain('無料枠の上限');
    expect(err.message).toContain('自動で切り替えることはしません');
    expect(urls).toHaveLength(1);
    expect(urls[0]).toContain('generativelanguage.googleapis.com');
  });

  it('キー不正・モデル利用不可・その他を区別し、エラー表示にキーを出さない', async () => {
    const once = (body: object, status: number) => (async () => json(body, status)) as unknown as typeof fetch;
    // 実際の API が無効なキーに返す形（400 INVALID_ARGUMENT / API_KEY_INVALID）
    const bad = await askGemini(KEY, 'gemini-3.8-flash', ctx, [], once({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }, 400)).catch((e) => e);
    expect(bad.kind).toBe('auth');
    const nf = await askGemini(KEY, 'gemini-3.8-flash', ctx, [], once({ error: { code: 404, message: 'models/x is not found', status: 'NOT_FOUND' } }, 404)).catch((e) => e);
    expect(nf.kind).toBe('model');
    expect(nf.message).toContain('gemini-3.8-flash');
    const other = await askGemini(KEY, 'gemini-3.8-flash', ctx, [], once({ error: { code: 500, message: `internal ${KEY}`, status: 'INTERNAL' } }, 500)).catch((e) => e);
    expect(other.kind).toBe('other');
    for (const e of [bad, nf, other]) expect(e.message).not.toContain(KEY);
    const blocked = await askGemini(KEY, 'gemini-3.8-flash', ctx, [], once({ promptFeedback: { blockReason: 'SAFETY' } }, 200)).catch((e) => e);
    expect(blocked.kind).toBe('safety');
    const cut = await askGemini(KEY, 'gemini-3.8-flash', ctx, [], once(candidate('{"reply":', 'MAX_TOKENS'), 200)).catch((e) => e);
    expect(cut.message).toContain('途中で切れ');
  });
});
