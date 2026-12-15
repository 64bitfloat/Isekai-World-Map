// AI 対話（ロードマップ §1）: 環境データの組み立て・提案の根拠検査・地点の記録・API の往復
import { describe, expect, it } from 'vitest';
import { generateWorld } from '../../engine/world';
import { getGrid } from '../../engine/sphere';
import { HISTORY_YEARS, simulateHistory, snapshotAt } from '../../engine/history';
import { KOPPEN_INFO } from '../../engine/climate';
import { buildPointContext, contextToText } from '../context';
import { deleteRecord, loadRecords, saveRecord, worldKey, type PointRecord } from '../records';
import { AiError, askClaude, checkProposals, systemPrompt } from '../claude';

const world = generateWorld({ seed: 'isekai' });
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
    if (evs.length) expect(ctx.evidence.some((e) => e.label === `この州の出来事: ${evs[evs.length - 1].year}年 ${evs[evs.length - 1].title}`)).toBe(true);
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
    expect(worldKey(generateWorld({ seed: 'isekai' }))).toBe(key);
    expect(worldKey(generateWorld({ seed: 'alpha' }))).not.toBe(key);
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
      const text = JSON.stringify({ reply: '提案です', proposals: [{ field: 'name', value: 'ミラ', why: 'E1 の位置から', evidence: ['E1'] }, { field: 'industry', value: '金鉱', why: '', evidence: [] }] });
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
