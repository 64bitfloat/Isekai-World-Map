// 統計タブ: 戦争と大国の分布（次の作業 44 周目。測定だけ。値は engine/warStats.ts）。この世界の、表示する年までの記録を数える。
// 開いたときだけ計算する。勝つほど強くなるかどうかの判断は書かず、分母つきの数だけを並べる
import { useMemo, useState } from 'react';
import { LARGE_STATE, type History } from '../engine/history';
import { WS, medianLife, quantile, warDistribution, type Life, type Rate } from '../engine/warStats';
import { useWorldStore } from '../store/useWorldStore';
import { polityNameOf } from './names';
import { SectionTitle } from './ui';

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const rate = (r: Rate) => (r.n ? `${pct(r.win / r.n)}（${r.win}/${r.n}）` : '—（0 件）');
const life = (ls: readonly Life[]) => {
  if (!ls.length) return '—（0 件）';
  const m = medianLife(ls), going = ls.filter((l) => l.end === null).length;
  return `中央値 ${m === null ? '出せない（半分以上が続いている）' : `${m} 年`}（${ls.length} 件・継続中 ${going}）`;
};

export function WarStatsBody({ h, year }: { h: History; year: number }) {
  const d = useMemo(() => warDistribution(h, year), [h, year, h.snapshots.length]);
  const top = d.tops[d.tops.length - 1], most = d.tops.reduce((a, b) => (b.share > a.share ? b : a), top), wars = d.busiest.map((b) => b.wars);
  const rows: [string, string][] = [
    ['攻撃側の勝率', rate(d.attack)],
    ['記録にある勝利確率の平均', d.wars.length ? pct(d.expected) : '—'],
    ...(['直前まで連勝なし', '1 連勝の後', '2 連勝の後', '3 連勝以上の後'].map((k, i): [string, string] => [`勝率: ${k}`, rate(d.byStreak[i])])),
    ['最大の国の面積', top.id >= 0 ? `陸の ${pct(top.share)}（${polityNameOf(h, top.id)}）` : '国がない'],
    ['これまでの最大', most.id >= 0 ? `陸の ${pct(most.share)}（${most.year} 年・${polityNameOf(h, most.id)}）` : '—'],
    [`${LARGE_STATE} 区画以上になった国の寿命`, life(d.largeLives)],
    [`${LARGE_STATE} 区画以上でいた期間`, life(d.largeSpells)],
    [`${WS.window} 年間の戦争の最多（国ごと）`, wars.length ? `中央値 ${quantile(wars, 0.5)} 回・最多 ${Math.max(...wars)} 回（${wars.length} か国）` : '—'],
    [`連戦の長さ（${WS.chainGap} 年以内に次の戦争）`, d.chains.length ? `中央値 ${quantile(d.chains, 0.5)}・上位 1 割 ${quantile(d.chains, 0.9)} 以上・最長 ${Math.max(...d.chains)} 回` : '—'],
  ];
  return (
    <div className="space-y-1 text-[11px]" data-testid="war-stats">
      <dl>
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-2 border-b border-slate-800/70 py-0.5"><dt className="text-slate-400">{k}</dt><dd className="text-right text-slate-200">{v}</dd></div>
        ))}
      </dl>
      <p className="text-[10px] leading-relaxed text-slate-500">
        1 つの戦争を 1 件と数え、同じ戦争の結果の記録（講和の後の併合 {d.excluded.peaceAnnex}・服属 {d.excluded.submit}）は戦争に入れない。攻める国は、争う土地での兵力比が 1.1 以上のときだけ開戦するので、勝率は初めから半分を超える。寿命の中央値は、続いている国を「それ以上」として推定した値。区切りの年数は仮置き。
      </p>
    </div>
  );
}

export function WarStatsSection() {
  const h = useWorldStore((s) => s.history), world = useWorldStore((s) => s.world), year = useWorldStore((s) => s.year);
  const [open, setOpen] = useState(false);
  if (!h || h.world !== world) return null;
  return (
    <section>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="cursor-pointer max-sm:py-2"><span className="inline-block align-middle"><SectionTitle>戦争と大国の分布（{year} 年まで）</SectionTitle></span></summary>
        {open && <WarStatsBody h={h} year={year} />}
      </details>
    </section>
  );
}
