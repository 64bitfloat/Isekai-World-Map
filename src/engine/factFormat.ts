// 根拠の値の表示: 比べる閾値との大小が表示からも読み取れる桁まで出す（丸めで検算できなくなるのを防ぐ）
import type { Fact } from './history';

const base = (v: number): [string, number] => {
  const a = Math.abs(v);
  if (a >= 1000) return [Math.round(v).toLocaleString(), 0];
  if (Number.isInteger(v)) return [String(v), 0];
  if (a < 0.01) return [v.toPrecision(3), -1];
  return [v.toFixed(2), 2];
};

/** 閾値の文字列から数を取り出す（「≥ 0.3」「> 2.2」「0.2 + 0.4 × …」など） */
export function thresholdsOf(test: string | undefined): number[] {
  if (!test) return [];
  return [...test.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, ''))).filter(Number.isFinite);
}

/** 値を、閾値との大小（<・=・>）が表示でも保たれる桁で書く */
export function formatValue(v: number, thresholds: number[] = []): string {
  if (!Number.isFinite(v)) return '未計算';
  const [s0, d0] = base(v);
  const sameSide = (s: string) => {
    const r = Number(s.replace(/,/g, ''));
    return thresholds.every((t) => Math.sign(r - t) === Math.sign(v - t));
  };
  if (d0 < 0 || sameSide(s0)) return s0;
  for (let d = Math.max(1, d0 + 1); d <= 8; d++) {
    const s = v.toFixed(d);
    if (sameSide(s)) return s;
  }
  return String(v);
}

export function formatFact(f: Fact): string {
  if (f.infinite) return f.infinite > 0 ? '∞' : '−∞';
  return formatValue(f.value, thresholdsOf(f.test));
}
