// 内訳の割合の表示（次の作業 47 周目）: 0.1% 刻みに丸めても、足すとちょうど 100.0% になるように配る（切り捨てた分を、端数の大きい順に 0.1% ずつ足す）
/** 内訳 → 0.1% 単位の整数。合計は 1000（全体が 0 なら全部 0） */
export function splitTenths(parts: readonly number[]): number[] {
  const all = parts.reduce((a, b) => a + b, 0);
  if (!(all > 0)) return parts.map(() => 0);
  const raw = parts.map((v) => (v / all) * 1000), out = raw.map((v) => Math.floor(v + 1e-9));
  const order = [...raw.keys()].sort((a, b) => raw[b] - out[b] - (raw[a] - out[a]) || a - b);
  for (let left = 1000 - out.reduce((a, b) => a + b, 0), k = 0; left > 0; left--, k++) out[order[k]]++;
  return out;
}
/** 0.1% 単位の整数 → 文字。中身があるのに 0.0%、残りがあるのに 100.0% とは書かない */
export const tenthsText = (tenths: number, some: boolean, rest: boolean): string =>
  (!some ? '0%' : tenths <= 0 ? '0.1% 未満' : tenths >= 1000 && rest ? '99.9% 以上' : `${(tenths / 10).toFixed(1)}%`);
export const SPLIT_NOTE = '割合は小数第 1 位に丸め、足すと 100.0% になるように端数を配っている。1 つずつの値は最大で 0.1 ポイントずれる';
