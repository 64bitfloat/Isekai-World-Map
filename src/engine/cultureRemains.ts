// 次の作業 47 周目（docs/fix-report.md 次の作業 47 周目）: 滅んだ国の旧領土・言語・宗教・旧首都の、その後の記録（読み取り関数）。画面・試験・監査が同じ関数を使う。
// 歴史の計算・乱数・保存には使わない。10 年ごとの記録を 2 つ（滅亡前の最後の記録と、表示する年）比べるだけで、間の年は見ない。
//
//   旧領土 = 滅亡前に首都が記録された最後の年 seen に、その国の領土だった区画（いちばん広かった時の領土ではない）
//   代表の言語・宗教 = seen の記録で首都だった区画の、民族（の言語）と宗教。区画の代表も、記録が区画ごとに 1 つだけ持つ民族と宗教
//   残る = 表示する年の記録で、旧領土の区画の代表が同じ番号の民族・宗教。そこから分かれた民族・宗教は別に数える
// 帰属の意識・民族の意識が続いたかは計算していないので、どの文にも書かない。
import { faithLabel } from './faithNames';
import { snapshotAt, type History } from './history';
import { languageName } from './language';
import { placeLabel } from './placeLabel';
import { polityLabel } from './polityNames';
import { polityPhase } from './polityPhase';
import { SPLIT_NOTE, splitTenths, tenthsText } from './shareSplit';
import { lastSeat } from './textbook';

export interface OwnerRow { /** 持ち主の国（−1 = 無主地） */ id: number; provinces: number; /** 表に出す割合 [0.1%] */ tenths: number }
/** 代表の言語か宗教の区画の数 */
export interface TraceCount { id: number; /** seen の記録 */ then: number; /** 表示する年の記録 */ now: number; /** そのうち seen の記録でも代表だった区画 */ kept: number; /** 表示する年に、ここから分かれた民族・宗教が代表の区画 */ branch: number }
export interface Remains {
  id: number;
  year: number;
  fell: number;
  seen: number;
  /** 旧領土の区画 */
  land: number[];
  /** 国は区画の多い順、最後に無主地（0 でも必ず入れる） */
  owners: OwnerRow[];
  language: TraceCount;
  faith: TraceCount;
  /** 旧首都の区画・今の持ち主（−1 = 無主地）・今の持ち主の首都か */
  seat: { province: number; holder: number; capital: boolean };
}
/** 滅亡後でなければ null。滅亡前の首都と領土が記録になければ 'unknown' */
export function cultureRemains(h: History, id: number, year: number): Remains | 'unknown' | null {
  const s = snapshotAt(h, year), p = h.polities[id];
  if (p.fell === null || polityPhase(h, id, s.year) !== 'after' || s.year < p.fell) return null;
  const last = lastSeat(h, id);
  if (!last) return 'unknown';
  const old = snapshotAt(h, last.seen), land = [...old.owner.keys()].filter((i) => old.owner[i] === id);
  if (!land.length) return 'unknown';
  const by = new Map<number, number>();
  for (const i of land) by.set(s.owner[i], (by.get(s.owner[i]) ?? 0) + 1);
  const free = by.get(-1) ?? 0;
  by.delete(-1);
  const rows = [...[...by].sort((a, b) => b[1] - a[1] || a[0] - b[0]), [-1, free] as [number, number]], tenths = splitTenths(rows.map((r) => r[1]));
  const count = (key: 'culture' | 'religion', parentOf: (k: number) => number): TraceCount => {
    const k = old[key][last.province], out = { id: k, then: 0, now: 0, kept: 0, branch: 0 };
    const from = (x: number) => { for (let q = x >= 0 ? parentOf(x) : -1, n = 0; q >= 0 && n < 100; q = parentOf(q), n++) if (q === k) return true; return false; };
    for (const i of land) {
      const was = old[key][i] === k, is = s[key][i] === k;
      out.then += Number(was); out.now += Number(is); out.kept += Number(was && is);
      if (k >= 0 && from(s[key][i])) out.branch++;
    }
    return out;
  };
  const holder = s.owner[last.province];
  return {
    id, year: s.year, fell: p.fell, seen: last.seen, land,
    owners: rows.map(([o, n], k) => ({ id: o, provinces: n, tenths: tenths[k] })),
    language: count('culture', (k) => h.cultures[k].parent), faith: count('religion', (k) => h.religions[k].parent ?? -1),
    seat: { province: last.province, holder, capital: holder >= 0 && s.capital[holder] === last.province },
  };
}

export const RM_SCOPE = 'ここでの「残り方」は、土地の持ち主・代表の言語・代表の宗教・旧首都の州の記録だけを指す。帰属の意識や民族の意識が続いたかは計算していない';
export const RM_UNKNOWN = '滅亡前の領土が 10 年ごとの記録に載っていないので、残り方は出せない';
export const RM_NOTES: readonly string[] = [
  '代表の言語は、滅亡前の最後の記録で首都だった州の民族の言語。代表の宗教は、同じ州の宗教。州ごとの代表も、記録が州ごとに 1 つだけ持つ民族と宗教で、話す人や信じる人の数ではない',
  '比べたのは、滅亡前の最後の記録と、表示している年の記録の 2 つだけ。間の年に入れ替わったかは見ていない',
  '旧首都は、州が同じかだけを見た。建物や都市が続いたかは計算していない',
  SPLIT_NOTE,
];
export const ownerShare = (c: Remains, r: OwnerRow): string => tenthsText(r.tenths, r.provinces > 0, r.provinces < c.land.length);
/** 旧領土に対する割合（言語と宗教。内訳ではないので、1 つずつ丸める） */
export const landShare = (c: Remains, n: number): string => tenthsText(Math.round((n / c.land.length) * 1000), n > 0, n < c.land.length);

export interface RemainsText { lead: string; languageName: string; faithName: string; language: string; faith: string; seat: string }
export function remainsText(h: History, c: Remains): RemainsText {
  const L = c.language.id >= 0 ? languageName(h, c.language.id) : '民族の記録がない州', F = faithLabel(h, c.faith.id, c.year);
  const trace = (t: TraceCount, what: string, name: string) => `${what}: ${t.now === 0 ? `${c.year} 年の記録で${name}が代表の州は、旧領土にない` : `${c.year} 年の ${t.now} 州のうち ${t.kept} 州は、${c.seen} 年の記録でも${name}が代表${t.now > t.kept ? `。残る ${t.now - t.kept} 州は、その後に${name}が代表になった` : ''}`}${t.branch ? `。ほかに、${name}から分かれた${what}が代表の州が ${t.branch} 州ある（上の数には入れない）` : ''}`;
  const { province, holder, capital } = c.seat;
  return {
    lead: `旧領土は、滅亡前に最後に記録された ${c.seen} 年の領土 ${c.land.length} 州。いちばん広かった時の領土とは限らない`,
    languageName: L, faithName: F, language: trace(c.language, '言語', L), faith: trace(c.faith, '宗教', F),
    seat: `${c.seen} 年の記録で首都だった州は、${placeLabel(h, province, c.year)}。${c.year} 年の記録では、${holder < 0 ? 'どの国の領土でもない（無主地）' : `${polityLabel(h, holder, c.year)}の領土で、${capital ? 'その国の首都の州でもある' : 'その国の首都は別の州'}`}`,
  };
}
