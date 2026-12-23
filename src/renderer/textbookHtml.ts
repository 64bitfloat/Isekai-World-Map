// 世界史の教科書の形の記録（engine/textbook.ts）を、1 枚の HTML にする（次の作業 39 周目）。文字列を作るだけで、計算はしない。
// 本文の文は data-b の要素、年代記の根拠の段は data-e の要素にだけ入れる。書き出した HTML から本文を取り出して、検査を通った文と照合できる。
// 地図と図は、年ごとの記録の持ち主・人口・国の数をそのまま描いた SVG（外部の読み込みなし）
import { HISTORY_STEP, snapshotAt, type History } from '../engine/history';
import { getGrid } from '../engine/sphere';
import { BOOK_VARIANTS, TB, THEMES, THEME_NAME, bookFact, bookName, placeMark, type BookChapter, type Textbook } from '../engine/textbook';

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 章の終わりの年の国の領域。番号は、章の表の国の首都の位置 */
export function bookMapSvg(h: History, year: number, states: readonly number[], tx: (s: string) => string = (s) => s): string {
  const { W, H } = getGrid(), s = snapshotAt(h, year), cell = h.map.cellProvince;
  const at = (x: number, y: number) => { const p = cell[y * W + x]; return p < 0 ? -2 : s.owner[p]; };
  const fill = new Map<number, string>();
  let edge = '';
  for (let y = 0; y < H; y++) for (let x = 0; x < W;) {
    const o = at(x, y), x0 = x;
    while (x < W && at(x, y) === o) x++;
    if (o >= -1) fill.set(o, `${fill.get(o) ?? ''}M${x0} ${y}h${x - x0}v1h${x0 - x}z`);
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = at(x, y);
    if (o < -1) continue;
    if (x + 1 < W && at(x + 1, y) >= -1 && at(x + 1, y) !== o) edge += `M${x + 1} ${y}v1`;
    if (y + 1 < H && at(x, y + 1) >= -1 && at(x, y + 1) !== o) edge += `M${x} ${y + 1}h1`;
  }
  const lands = [...fill].map(([o, d]) => `<path d="${d}" fill="${o < 0 ? '#d9d6cc' : `rgb(${h.polities[o].color.join(',')})`}"/>`).join('');
  const marks = states.map((id, k) => {
    const c = s.capital[id];
    if (!(c >= 0)) return '';
    const i = h.map.provinces[c].center, x = Math.min(W - 4, Math.max(4, (i % W) + 0.5)), y = Math.floor(i / W) + 0.5;
    return `<g><title>${escapeHtml(tx(h.polities[id].name))}</title><circle cx="${x}" cy="${y}" r="3.4" fill="#fff" stroke="#191919" stroke-width=".5"/><text x="${x}" y="${y + 1.6}" font-size="4.6" text-anchor="middle" fill="#191919">${k + 1}</text></g>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${s.year}年の国の領域"><rect width="${W}" height="${H}" fill="#e8f0f5"/><g shape-rendering="crispEdges">${lands}</g><path d="${edge}" stroke="#fff" stroke-width=".35" fill="none"/>${marks}</svg>`;
}

/** 大陸の番号の地図（次の作業 46 周目）。番号は、その大陸の中ほどの州の位置 */
export function bookLandSvg(h: History, lands: Textbook['lands']): string {
  const { W, H } = getGrid(), cell = h.map.cellProvince;
  let d = '';
  for (let y = 0; y < H; y++) for (let x = 0; x < W;) { const on = cell[y * W + x] >= 0, x0 = x; while (x < W && cell[y * W + x] >= 0 === on) x++; if (on) d += `M${x0} ${y}h${x - x0}v1h${x0 - x}z`; }
  const marks = lands.map((l, k) => { const i = h.map.provinces[l.province].center, x = Math.min(W - 6, Math.max(6, (i % W) + 0.5)), y = Math.floor(i / W) + 0.5; return `<circle cx="${x}" cy="${y}" r="5" fill="#fff" stroke="#191919" stroke-width=".5"/><text x="${x}" y="${y + 2.4}" font-size="7" text-anchor="middle" fill="#191919">${k + 1}</text>`; }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="大陸の番号"><rect width="${W}" height="${H}" fill="#e8f0f5"/><path d="${d}" fill="#d9d6cc" shape-rendering="crispEdges"/>${marks}</svg>`;
}

/** 1 系列の折れ線（年ごとの記録）。縦線は章の始まり */
function lineSvg(name: string, unit: string, pts: readonly { year: number; v: number }[], starts: readonly number[], until: number, fmt: (v: number) => string): string {
  const W = 640, H = 190, L = 52, B = 24, T = 18, max = Math.max(1, ...pts.map((p) => p.v));
  const step = [1, 2, 5, 10].map((m) => m * 10 ** Math.floor(Math.log10(max / 4))).find((v) => max / v <= 5) ?? max, top = Math.ceil(max / step) * step;
  const X = (y: number) => L + ((W - L - 12) * y) / Math.max(1, until), Yv = (v: number) => H - B - ((H - B - T) * v) / top;
  const f = (v: number) => v.toFixed(1);
  let g = '';
  for (let v = 0; v <= top + step / 2; v += step) g += `<line x1="${L}" x2="${W - 12}" y1="${f(Yv(v))}" y2="${f(Yv(v))}" stroke="#e4e4e4"/><text x="${L - 6}" y="${f(Yv(v) + 3.5)}" text-anchor="end">${fmt(v)}</text>`;
  for (let y = 0; y <= until; y += 500) g += `<text x="${f(X(y))}" y="${H - 8}" text-anchor="middle">${y}</text>`;
  starts.forEach((y, k) => { if (k) g += `<line x1="${f(X(y))}" x2="${f(X(y))}" y1="${T}" y2="${H - B}" stroke="#9c9c9c" stroke-dasharray="2 3"/>`; g += `<text x="${f(X(y) + 3)}" y="${T - 5}">${k + 1}章</text>`; });
  const line = pts.map((p, k) => `${k ? 'L' : 'M'}${f(X(p.year))} ${f(Yv(p.v))}`).join('');
  const w = X(HISTORY_STEP * 5) - X(0);
  const hover = pts.filter((p) => p.year % (HISTORY_STEP * 5) === 0).map((p) => `<rect x="${f(X(p.year) - w / 2)}" y="${T}" width="${f(w)}" height="${H - B - T}" fill="transparent"><title>${p.year}年 ${fmt(p.v)}${unit}</title></rect>`).join('');
  return `<svg class="l" viewBox="0 0 ${W} ${H}" role="img" aria-label="${name}の推移" font-size="10.5" fill="#666">${g}<path d="${line}" fill="none" stroke="#257de0" stroke-width="2" stroke-linejoin="round"/>${hover}</svg>`;
}

const CSS = `body{margin:0;background:#fff;color:#191919;font:16px/1.85 "Hiragino Mincho ProN","Yu Mincho","Noto Serif JP",serif}
main{max-width:760px;margin:0 auto;padding:40px 20px 80px}h1{font-size:30px;line-height:1.4;margin:0 0 8px}h2{font-size:22px;line-height:1.5;margin:64px 0 4px;border-top:2px solid #191919;padding-top:16px}h3{font-size:17px;margin:28px 0 6px}
.y,.n,figcaption,summary,.e{font-family:system-ui,sans-serif;font-size:13px;line-height:1.7;color:#555}.y{margin:0 0 12px}p{margin:8px 0}ul{padding-left:1.2em;margin:6px 0}li{margin:6px 0}
svg{display:block;width:100%;height:auto;font-family:system-ui,sans-serif}figure{margin:20px 0;break-inside:avoid;overflow-x:auto}.l{min-width:520px}.t{overflow-x:auto}table{border-collapse:collapse;font:13px/1.6 system-ui,sans-serif;width:100%;margin:8px 0}
th,td{border-bottom:1px solid #ddd;padding:5px 8px;text-align:left;white-space:nowrap}th{color:#555;font-weight:600}nav ol{padding-left:0;list-style:none}a{color:#1a5fb0}.w{font:12px/1.6 system-ui,sans-serif;color:#666;overflow-wrap:anywhere}.c td+td,.c th+th{text-align:right}.c td:first-child{white-space:normal}@media print{main{padding:0}h2{break-before:page}h3{break-after:avoid}}`;
const HEAD = ['', '国', '政体', '成立', '滅亡', '章の初め', '最大', '章の終わり'];

export interface BookHtmlOptions {
  /** 世界の名前（シード） */
  world: string;
  /** 画面と同じ言葉の差し替え（州 → 区画、改名した国名）。文を照合するときは省く */
  tx?: (s: string) => string;
}
export function textbookHtml(h: History, b: Textbook, opt: BookHtmlOptions): string {
  const t = (s: string) => escapeHtml((opt.tx ?? ((x) => x))(s)), body = (tag: string, s: string) => `<${tag} data-b>${t(s)}</${tag}>`;
  const starts = b.chapters.map((c) => c.from), years = h.snapshots.filter((s) => s.year <= b.until).map((s) => s.year);
  const series = (key: string) => years.map((y) => ({ year: y, v: bookFact(h, `${key}@${y}`).value }));
  const title = `世界史 — ${opt.world} の世界、0年から${b.until}年まで`;
  const chapter = (c: BookChapter) => {
    const edge = c.boundary ? `<p class="n">章の始まりの決め方: ${c.boundary.basis === 'first' ? '種類の最初の記録' : `国が変わった土地の人間の人口が世界の${(c.boundary.share * 100).toFixed(1)}%の出来事`}。係数を振った${BOOK_VARIANTS.length}通りのうち${c.boundary.kept}通りで、同じ境目が残る。</p>` : '';
    const x = c.changes, changes = `<h3>前の章の終わりから変わったもの</h3><p class="n">${x.before}年の記録と${x.to}年の記録を比べる。</p><p>${x.nations.map((v) => body('span', v.text)).join('')}</p>
<div class="t c"><table><thead><tr><th>人間の人口の割合</th><th>${x.before}年</th><th>${x.to}年</th><th>変化</th></tr></thead><tbody>${x.lands.map((v) => `<tr>${v.cells.map((q) => body('td', q.text)).join('')}</tr>`).join('')}</tbody></table></div><p class="n">合計と変化は、表の割合を足し引きした数。1つずつ丸めているので、合計が100%にならないことがある。</p>
<p>${x.seats.map((v) => body('span', v.text)).join('')}</p>${x.examples.length ? `<ul>${x.examples.map((v) => `<li>${body('span', v.text)}</li>`).join('')}</ul>` : ''}${x.moreExamples ? `<p class="n">ほかに${x.moreExamples}か国の例がある。</p>` : ''}`;
    const themes = THEMES.map((k) => {
      const xs = c.themes[k];
      return `<h3>${THEME_NAME[k]}</h3>${xs.length ? `<ul>${xs.map((x) => `<li>${body('span', x.text)} <span class="w">〔地図: ${t(placeMark(h, h.events[x.event].province))}〕</span>${x.evidence.length ? `<details><summary>年代記の記録（検査を通った計算値）</summary><ul class="e">${x.evidence.map((e) => `<li data-e>${t(e.replace(/^→\s*/, ''))}</li>`).join('')}</ul></details>` : ''}</li>`).join('')}</ul>` : '<p class="n">この章に当たる記録はない。</p>'}${c.omitted[k] ? `<p class="n">ほかに${c.omitted[k]}件の記録がある。</p>` : ''}`;
    }).join('');
    const table = c.states.length ? `<h3>この章の大きな国</h3><p class="n">世界の人間の人口に占める割合。章の間の平均が大きい順。</p><div class="t"><table><thead><tr>${HEAD.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${c.states.map((s, k) => `<tr><td>${k + 1}</td>${body('td', s.name.text)}${s.cells.map((x) => body('td', x.text)).join('')}</tr>`).join('')}</tbody></table></div>` : '';
    return `<section id="c${c.number}"><h2>第${c.number}章 ${body('span', c.title.text)}</h2><p class="y">${c.from}年〜${c.to}年</p>${edge}<p>${c.overview.map((x) => body('span', x.text)).join('')}</p>${changes}${themes}${table}<figure>${bookMapSvg(h, c.to, c.states.map((s) => s.polity), opt.tx)}<figcaption>${c.to}年の国の領域。番号は表の国の首都の位置。灰色は国に属さない土地。</figcaption></figure></section>`;
  };
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${CSS}</style></head><body><main>
<h1>${escapeHtml(title)}</h1><p class="n">計算した架空の世界の歴史の記録。時代の分け方は推定で、係数は仮置き（境目の間隔${TB.gap}年以上、規模は世界の人間の人口の${TB.share * 100}%以上）。係数を半分から2倍に振ると、章の数は${b.chapterRange[0] === b.chapterRange[1] ? '変わらない' : `${b.chapterRange[0]}〜${b.chapterRange[1]}の間で変わる`}。</p>
<p class="n">このファイルは単体で読める。地図へ移る機能はないので、場所は年・${t('州')}の番号・緯度と経度で示す。アプリの履歴の欄にある教科書からは、同じ年の地図へ移れる。</p>
<nav><h3>目次</h3><ol>${b.chapters.map((c) => `<li><a href="#c${c.number}">第${c.number}章 ${t(c.title.text)}</a> <span class="n">${c.from}〜${c.to}年</span></li>`).join('')}</ol></nav>
<figure>${lineSvg('世界の人間の人口', '百万人', series('pop').map((p) => ({ ...p, v: p.v / 1e6 })), starts, b.until, (v) => String(Math.round(v * 10) / 10))}<figcaption>世界の人間の人口（百万人。魔族は含まない）</figcaption></figure>
<figure>${lineSvg('国の数', 'か国', series('states'), starts, b.until, (v) => String(Math.round(v * 10) / 10))}<figcaption>国の数</figcaption></figure>
<figure>${bookLandSvg(h, b.lands)}<figcaption>大陸の番号（陸地の面積の大きい順）: ${b.lands.map((l, k) => `${t(bookName(h, `land:${k}`)!)} 陸地の${(l.share * 100).toFixed(1)}%`).join('、')}。海を渡らずにたどれる陸地を1つと数える。</figcaption></figure>
${b.chapters.map(chapter).join('\n')}
<section><h2>この記録の読み方</h2><ul class="n">${b.notes.map((n) => `<li>${t(n)}</li>`).join('')}${b.rejected.length ? `<li>主張検査を通らず本文から外した出来事が${b.rejected.length}件ある。</li>` : ''}</ul></section>
</main></body></html>`;
}
