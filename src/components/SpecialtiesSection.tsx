// 特産タブ: 気候・土壌・地形・海・地質・交易路から導いた特産物と、その理由。マナ由来の特産は分けて示す。
// 名前は後から変えられる（ブラウザに保存し、計算には影響しない）
import { useState } from 'react';
import { Pencil } from 'lucide-react';
import type { History } from '../engine/history';
import { placeLabel } from '../engine/placeLabel';
import { useWorldStore } from '../store/useWorldStore';
import { cityNameOf } from './names';
import { term } from './terms';
import { CATEGORY_LABEL, SPECIALTY_LQ, aggregateRoundingCheck, ceilSig, setSpecialtyNames, specialtiesOf, type SpecialtyItem } from '../engine/specialties';
import { goodShare, goodShareText } from '../engine/goodsShare';
import { goodPrice, goodPriceText, nationPrices, priceRanges, rangeText } from '../engine/goodsPrice';
import { ClaimLegend, ClaimLine } from './NationTab';
import { InfoTip, SectionTitle } from './ui';

const NAMES_KEY = 'isekai-specialty-names';
function loadNames(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(NAMES_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}
setSpecialtyNames(loadNames());

function Layer({ title, claims }: { title: string; claims: SpecialtyItem['env'] }) {
  return (
    <div className="mt-1">
      <div className="text-[10px] font-semibold text-slate-400">{title}</div>
      <div className="space-y-0.5">{claims.map((c, k) => <ClaimLine key={k} claims={[c]} meta />)}</div>
    </div>
  );
}

/** 特産 1 件の根拠（3 層の計算・集約の監査・指標）。本文から外し、「なぜ特産か」をタップして開く */
function ItemBasis({ x }: { x: SpecialtyItem }) {
  return (
    <>
      <p className="text-slate-400">生産代理指数の特化係数（代理指数の世界シェア / 人口の世界シェア）{x.production.lq.toFixed(1)}・領内の環境適性（0〜1）{x.suitability.toFixed(2)}</p>
      <p className="mt-0.5 text-slate-300"><span className="text-slate-400">生産代理指数: </span>{term(x.summaryParts.output)}。</p>
      <Layer title="1. 環境適性（気候・土壌・地形・地質）" claims={x.env} />
      <div className="mt-0.5 text-[10px] text-slate-400">
        <div>領内の平均の集約の根拠（{x.aggregate.rows.length} 区画・{term(x.aggregate.formula)}）</div>
        <div className="max-h-32 overflow-y-auto font-mono">
          {x.aggregate.rows.map((r) => <div key={r.province}>区画 #{r.province}: 適性 {r.suitability.toFixed(3)} × 面積 {Math.round(r.areaKm2).toLocaleString()} km²</div>)}
          <div className="text-slate-300">= {x.aggregate.value.toFixed(3)}（表示値: 完全精度の区画ごとの値から計算し、小数 3 桁に丸めた）</div>
          <div className="text-slate-400">監査値（丸めない値）: {String(x.aggregate.value)}</div>
          {(() => {
            const rc = aggregateRoundingCheck(x.aggregate.rows);
            const diff = Math.abs(rc.fromDisplayed - x.aggregate.value);
            // 2 つの値は丸めずに出し、上限は安全側（切り上げ）に丸める。差も丸めずに比べた結果を書く
            return <div className="text-slate-500">上の行の表示（適性は小数 3 桁・面積は整数に丸めた値）から計算し直すと {String(rc.fromDisplayed)}（丸めない値）。監査値との差 {diff.toExponential(2)} は、丸めによる差の上限 ±{ceilSig(rc.bound, 2)}（切り上げて表示）{diff <= rc.bound ? '以内' : 'を超える（要確認）'}</div>;
          })()}
        </div>
      </div>
      <Layer title="2. 利用可能性（伝播・技術）" claims={x.access} />
      <Layer title="3. 生産代理指数（適性 × 人口 × 交易路。実際の生産量ではない）" claims={x.output} />
      <ClaimLegend />
    </>
  );
}

/** 次の作業 35 周目: 国内と輸出の割合（goodsShare.ts の結果をそのまま出す。表示専用の計算はしない） */
export function ShareLine({ h, id, year, good }: { h: History; id: number; year: number; good: string }) {
  const s = goodShare(h, id, year, good);
  if (!s) return null;
  const t = goodShareText(h, s);
  return (
    <div className="mt-0.5 text-[10px] text-slate-300" data-testid="specialty-share" data-good={good} data-state={s.state}>
      <InfoTip label={`行き先: ${term(t.label)}`}>
        <p className="text-slate-200">{term(t.text)}</p>
        <div className="mt-1 space-y-0.5 text-slate-400">{t.notes.map((n, i) => <p key={i}>{term(n)}</p>)}</div>
      </InfoTip>
    </div>
  );
}

/** 係数を振ったときの範囲。解き直しが要るので、小窓を開いたときだけ描く */
function GoodRange({ h, id, year, good }: { h: History; id: number; year: number; good: string }) {
  const x = goodPrice(nationPrices(h, id, year)!, good), r = x && priceRanges(h, year).get(id)?.pools.get(x.key);
  return r ? <p className="mt-1 text-slate-300">{rangeText(r, '作る手間に対する倍率')}</p> : null;
}

/** 次の作業 36 周目: 値段の目安（goodsPrice.ts の結果をそのまま出す。表示専用の計算はしない） */
export function PriceLine({ h, id, year, good }: { h: History; id: number; year: number; good: string }) {
  const t = goodPriceText(h, id, year, good);
  if (!t) return null;
  return (
    <div className="mt-0.5 text-[10px] text-slate-300" data-testid="specialty-price" data-good={good}>
      <InfoTip label={`値段の目安: ${term(t.label)}`}>
        <p className="text-slate-200">{term(t.text)}</p>
        <GoodRange h={h} id={id} year={year} good={good} />
        <div className="mt-1 space-y-0.5 text-slate-400">{t.notes.map((n, i) => <p key={i}>{term(n)}</p>)}</div>
      </InfoTip>
    </div>
  );
}

/** 主な産地（次の作業 41 周目）: 地名・緯度と経度・区画の番号で区別し、押すと地図でその区画を灯して中央に出す（もう一度押すと消す） */
export function Places({ h, year, provinces, good }: { h: History; year: number; provinces: readonly number[]; good?: string }) {
  const highlight = useWorldStore((s) => s.highlight);
  const setHighlight = useWorldStore((s) => s.setHighlight);
  const focusProvince = useWorldStore((s) => s.focusProvince);
  return (
    <div className="text-slate-300" data-testid="specialty-places">
      <span className="text-slate-400">主な産地（押すと地図で光る）: </span>
      {provinces.map((p) => {
        const on = highlight?.kind === 'province' && highlight.id === p && highlight.good === good;
        return (
          <button
            key={p}
            type="button"
            aria-pressed={on}
            data-province={p}
            onClick={() => { setHighlight(on ? null : { kind: 'province', id: p, good }); if (!on) focusProvince(p); }}
            className={`mr-1 mt-0.5 rounded border px-1.5 py-0.5 text-left text-[11px] ${on ? 'border-amber-500 bg-amber-900/70 text-amber-100' : 'border-slate-700 text-slate-200 hover:bg-slate-800'}`}
          >
            {placeLabel(h, p, year, cityNameOf)}
          </button>
        );
      })}
    </div>
  );
}

function Item({ x, h, id, year, onRename }: { x: SpecialtyItem; h: History; id: number; year: number; onRename: (id: string, name: string) => void }) {
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState(x.name);
  return (
    <details className="rounded-lg border border-slate-800 bg-slate-950/60 px-2 py-1">
      <summary className="flex cursor-pointer items-center gap-1.5 text-[11px]">
        <span className="shrink-0 rounded-full bg-slate-800 px-1.5 text-[10px] text-slate-300">{CATEGORY_LABEL[x.category]}</span>
        {edit ? (
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onClick={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { onRename(x.id, draft.trim()); setEdit(false); }
              if (e.key === 'Escape') { setDraft(x.name); setEdit(false); }
            }}
            onBlur={() => { onRename(x.id, draft.trim()); setEdit(false); }}
            className="w-32 rounded border border-slate-600 bg-slate-900 px-1 text-[11px] text-slate-100"
            aria-label="特産物の名前"
          />
        ) : (
          <span className="font-bold text-slate-100">{x.name}</span>
        )}
        <button type="button" onClick={(e) => { e.preventDefault(); setEdit(true); }} className="text-slate-500 hover:text-slate-200" aria-label={`${x.name}の名前を変える`} title="名前を変える（この世界での呼び名）">
          <Pencil className="h-3 w-3" />
        </button>
      </summary>
      <div className="mt-1 space-y-0.5 text-[11px] leading-relaxed text-slate-200">
        <p><span className="text-slate-400">風土: </span>{term(x.summaryParts.env)}。</p>
        <p><span className="text-slate-400">利用: </span>{term(x.summaryParts.access)}。</p>
        <Places h={h} year={year} provinces={x.provinces} good={x.id} />
      </div>
      <ShareLine h={h} id={id} year={year} good={x.id} />
      <PriceLine h={h} id={id} year={year} good={x.id} />
      <div className="mt-0.5 text-[10px] text-slate-500">
        <InfoTip label="なぜ特産か">
          <ItemBasis x={x} />
        </InfoTip>
      </div>
    </details>
  );
}

export function SpecialtiesSection({ h, id, year }: { h: History; id: number; year: number }) {
  const [, setRev] = useState(0);
  const rename = (sid: string, name: string) => {
    const names = loadNames();
    if (name) names[sid] = name;
    else delete names[sid];
    localStorage.setItem(NAMES_KEY, JSON.stringify(names));
    setSpecialtyNames(names);
    setRev((r) => r + 1);
  };
  const sp = specialtiesOf(h, id, year);
  return (
    <div className="space-y-3">
      <div>
        <SectionTitle
          info={
            <>
              <p className="text-slate-400">特産物は地球の知見で計算する。</p>
              <p className="mt-0.5 text-[10px] leading-snug text-slate-400">
                3 つを分けて計算する。1. 環境適性: 作物・家畜・魚の生育範囲（気温・生育期の月数・霜・季節の降水・灌漑の水量・土壌・勾配）と、鉱物のモデル上の豊度・成因候補（地球の代表値の概数で仮置き。実際の鉱床は確かめていない）。
                2. 利用可能性: 作物・家畜は栽培化された地から伝わり、絹・陶磁器・鉄器は技術が要る（表示年までの情報だけで決める）。3. 生産代理指数: 利用できる区画で 適性 × 人口（× 交易路）。
                実際の生産量・交易量ではない（産物ごとの「行き先」の量と割合は、この指数に仮置きの必要量を掛けた推定）。世界の代理指数に対する特化係数が {SPECIALTY_LQ} 以上の産物を特産とする。
              </p>
              <ClaimLegend />
            </>
          }
        >
          特産物
        </SectionTitle>
        {sp.items.length === 0 && <p className="text-[11px] text-slate-500">世界の平均より生産代理指数が偏っている産物はない。</p>}
        <div className="space-y-1">
          {sp.items.map((x) => <Item key={x.id} x={x} h={h} id={id} year={year} onRename={rename} />)}
        </div>
      </div>
      {sp.potential.length > 0 && (
        <div>
          <SectionTitle>環境は合うが、まだ利用できない産物</SectionTitle>
          <div className="space-y-1">
            {sp.potential.map((x) => (
              <details key={x.id} className="rounded-lg border border-slate-800 bg-slate-950/40 px-2 py-1">
                <summary className="flex cursor-pointer items-center gap-1.5 text-[11px]">
                  <span className="shrink-0 rounded-full bg-slate-800 px-1.5 text-[10px] text-slate-300">{CATEGORY_LABEL[x.category]}</span>
                  <span className="text-slate-300">{x.name}</span>
                </summary>
                <div className="mt-1 space-y-0.5">{x.why.map((c, k) => <ClaimLine key={k} claims={[c]} />)}</div>
                <div className="text-[10px] text-slate-500">
                  <InfoTip label="指標">
                    <p>環境適性 {x.suitability.toFixed(2)}（0〜1）・世界の平均の {x.advantage.toFixed(1)} 倍</p>
                  </InfoTip>
                </div>
              </details>
            ))}
          </div>
        </div>
      )}
      <div>
        <SectionTitle
          info={
            <p className="text-[10px] leading-snug text-slate-400">架空の要素。地球ではありえない産物は、マナの濃さ・魔石の結晶化・魔性生物・地脈の泉から導く。</p>
          }
        >
          マナ由来の特産
        </SectionTitle>
        {sp.mana.length === 0 && <p className="text-[11px] text-slate-500">マナ由来の目立った産物はない。</p>}
        <div className="space-y-1">
          {sp.mana.map((x) => <Item key={x.id} x={x} h={h} id={id} year={year} onRename={rename} />)}
        </div>
      </div>
    </div>
  );
}
