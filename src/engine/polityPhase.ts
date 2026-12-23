// 国の三つの状態: 成立前・存続中・滅亡後（次の作業 41 周目。表示だけ）。
// 選んだ国は年を動かしても選んだままなので、その年に国がないことがある。「国がない」と「国はあるが記録がない」を、どの画面でも同じ規則で書き分ける。
// 状態は、表示する年の記録に首都があるかで決め、ないときだけ成立年と比べる
import { snapshotAt, type History } from './history';

export type PolityPhase = 'before' | 'alive' | 'after';
export const PHASE_NAME: Record<PolityPhase, string> = { before: '成立前', alive: '存続中', after: '滅亡後' };

export function polityPhase(h: History, id: number, year: number): PolityPhase {
  if ((snapshotAt(h, year).capital[id] ?? -1) >= 0) return 'alive';
  return year < h.polities[id].founded ? 'before' : 'after';
}
/** 状態の説明（存続中なら null）。成立前の国の情報は、表示する年から見て後世の情報であることを書く */
export function phaseText(h: History, id: number, year: number): string | null {
  const p = h.polities[id];
  switch (polityPhase(h, id, year)) {
    case 'alive': return null;
    case 'before': return `${year} 年の時点では、この国はまだ成立していない。${p.founded} 年に成立する国を選んでいるので、国名と建国の経緯は後世の情報`;
    case 'after': return p.fell !== null && p.fell <= year
      ? `この国は ${p.fell} 年に滅んでいる。ここにあるのは ${p.founded}〜${p.fell} 年の記録`
      : `${year} 年の記録には、この国の領土がない`;
  }
}
/** その年に国がないので出せない欄の文（what = 特色・特産・隣国 など。存続中なら null） */
export function phaseEmpty(h: History, id: number, year: number, what: string): string | null {
  switch (polityPhase(h, id, year)) {
    case 'alive': return null;
    case 'before': return `まだ成立していない国なので、${year} 年の${what}はない（記録の欠けではない）`;
    case 'after': return `滅亡した後なので、${year} 年の${what}はない（記録の欠けではない）。年を戻すと見られる`;
  }
}
