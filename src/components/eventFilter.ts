// 全体の履歴の絞り込み（次の作業 42 周目）: 種類・戦争の結果・期間で、記録した出来事を選ぶだけ（新しい分類や判定はしない）
import type { EventKind, HistEvent } from '../engine/history';

export type EventGroup = 'war' | 'state' | 'inner' | 'capital' | 'faith' | 'culture' | 'food' | 'mana' | 'voyage' | 'eruption' | 'epidemic';
/** 絞り込みの項目と名前（並びは画面の順） */
export const EVENT_GROUPS: readonly (readonly [EventGroup, string])[] = [
  ['war', '戦争'],
  ['state', '建国・独立・併合・滅亡'],
  ['inner', '内戦・中央の崩壊'],
  ['capital', '遷都'],
  ['faith', '宗教'],
  ['culture', '民族の成立'],
  ['food', '農耕の始まり・飢饉'],
  ['mana', '魔石・魔導産業'],
  ['voyage', '外洋の航路'],
  ['eruption', '大噴火'],
  ['epidemic', '疫病の大流行'],
];
/** 記録の種類 → 項目（どの種類も、ちょうど 1 つの項目に入る） */
export const GROUP_OF: Record<EventKind, EventGroup> = {
  war: 'war',
  found: 'state', secession: 'state', annex: 'state', fall: 'state',
  civilwar: 'inner', collapse: 'inner',
  relocate: 'capital',
  religion: 'faith', convert: 'faith',
  culture: 'culture',
  agriculture: 'food', famine: 'food',
  deplete: 'mana', decline: 'mana',
  voyage: 'voyage',
  eruption: 'eruption',
  epidemic: 'epidemic',
};

export interface EventFilter {
  group: EventGroup | 'all';
  /** 戦争の結果（選ぶと戦争だけになる） */
  result: 'all' | 'win' | 'hold';
  /** 期間（その年を含む）。null = 最初 / 表示年 */
  from: number | null;
  to: number | null;
}
export const NO_FILTER: EventFilter = { group: 'all', result: 'all', from: null, to: null };
/** 一度に出す件数（仮置き） */
export const EVENT_PAGE = 20;

/** 表示年までの出来事から選ぶ（記録の順のまま）。すべての種類のときは、従来の「最近の出来事」と同じく農耕の始まりを除く */
export function filterEvents(events: readonly HistEvent[], f: EventFilter, year: number): HistEvent[] {
  const to = Math.min(year, f.to ?? year);
  return events.filter((e) =>
    e.year <= to && e.year >= (f.from ?? 0)
    && (f.group === 'all' ? e.kind !== 'agriculture' : GROUP_OF[e.kind] === f.group)
    && (f.result === 'all' || (e.kind === 'war' && !!e.success === (f.result === 'win'))));
}
