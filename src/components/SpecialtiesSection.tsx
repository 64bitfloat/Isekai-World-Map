// 特産タブ: 気候・土壌・地形・海・地質・交易路から導いた特産物と、その理由。マナ由来の特産は分けて示す。
// 名前は後から変えられる（ブラウザに保存し、計算には影響しない）
import { useState } from 'react';
import { Pencil } from 'lucide-react';
import type { History } from '../engine/history';
import { getGrid } from '../engine/sphere';
import { CATEGORY_LABEL, setSpecialtyNames, specialtiesOf, type SpecialtyItem } from '../engine/specialties';
import { ClaimLegend, ClaimLine } from './NationTab';
import { SectionTitle } from './ui';

const NAMES_KEY = 'isekai-specialty-names';
function loadNames(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(NAMES_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}
setSpecialtyNames(loadNames());

function Item({ x, h, onRename }: { x: SpecialtyItem; h: History; onRename: (id: string, name: string) => void }) {
  const [edit, setEdit] = useState(false);
  const [draft, setDraft] = useState(x.name);
  const P = h.map.provinces;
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
        <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-400" title="領内の適性（0〜1）と、世界の陸の平均に対する倍率">
          適性 {x.suitability.toFixed(2)}・世界の {x.advantage.toFixed(1)} 倍
        </span>
      </summary>
      <p className="mt-1 text-[11px] leading-relaxed text-slate-200">{x.summary}。</p>
      <div className="mt-1 space-y-0.5">
        {x.reasons.map((c, k) => <ClaimLine key={k} claims={[c]} />)}
      </div>
      <p className="mt-1 text-[10px] text-slate-400">主な産地: {x.provinces.map((i) => {
        const lat = (getGrid().rowLat[Math.floor(P[i].center / getGrid().W)] * 180) / Math.PI;
        return `${P[i].riverMouth ? '河口' : P[i].coastal ? '沿岸' : '内陸'}の州（${Math.abs(Math.round(lat))}°${lat >= 0 ? 'N' : 'S'}）`;
      }).join('・')}</p>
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
        <SectionTitle>特産物（地球の知見で計算）</SectionTitle>
        <p className="mb-1 text-[10px] leading-snug text-slate-400">
          作物・家畜・魚の生育範囲（最暖月・最寒月の気温、降水量、夏の乾燥、土壌、勾配、灌漑）と、鉱床の成因、交易路から、州ごとの適性（各要因の積）を出す。
          世界の陸の平均より 1.2 倍以上適した産物を、適性 × 倍率の順に並べる。生育範囲は地球の代表値の概数（仮置き）。
        </p>
        {sp.items.length === 0 && <p className="text-[11px] text-slate-500">世界の平均より目立って適した産物はない。</p>}
        <div className="space-y-1">
          {sp.items.map((x) => <Item key={x.id} x={x} h={h} onRename={rename} />)}
        </div>
      </div>
      <div>
        <SectionTitle>マナ由来の特産（架空の要素）</SectionTitle>
        <p className="mb-1 text-[10px] leading-snug text-slate-400">地球ではありえない産物は、マナの濃さ・魔石の結晶化・魔性生物・地脈の泉から導く。</p>
        {sp.mana.length === 0 && <p className="text-[11px] text-slate-500">マナ由来の目立った産物はない。</p>}
        <div className="space-y-1">
          {sp.mana.map((x) => <Item key={x.id} x={x} h={h} onRename={rename} />)}
        </div>
      </div>
      <ClaimLegend />
    </div>
  );
}
