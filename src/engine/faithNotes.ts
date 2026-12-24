// 教国・国教・言語の表示説明（次の作業 2 周目・設定整合性 優先度 2。表示層のみ）
//
// 歴史の計算（政体判定・宗教の伝播・国教化）は変えず、その結果の「成立理由と現在の姿のずれ」と
// 「代理表示（首都州の宗教・民族）と領内の多数派のずれ」を、画面で辿れる説明にする純関数。
// 監査（consistency-audit.md）の C07・C11・C12・C22 に対応する。件数を 0 にするためのものではない。
//
// - 本文（body）は世界の中の言葉で書き、計算の用語・数値・閾値はメタ（meta・facts）に置く
// - 記録から辿れること（建国の成立理由・首都の改宗の出来事・建国の地や信仰の生まれた州の位置）だけを計算値として書き、
//   辿れない因果（いつ・なぜ信仰が変わったか、どの経路で広まったか）は「辿れない」「解釈」と書く
import { HISTORY_STEP, KIND_NAME, RELIGION_KIND, fact, foundingCapital, snapshotAt, type Fact, type History, type KindBasis, type ReligionKind, type Snapshot } from './history';
import type { ClaimNature } from './claims';
import { faithLabel } from './faithNames';

/**
 * 領内のマナが「薄い」とする目安（人口加重のマナ指数、陸の中央値 = 1）。
 * 仮置き: 監査 C22 の条件（泉・魔導系の国教の国でマナ指数 < 0.5）から取った値で、設定や計算の根拠のある閾値ではない
 */
export const LOW_MANA_INDEX = 0.5;
/** 首都州の値と領内で最も多い値の割合の差がこれ以下なら、多数派と違うとはしない（同率・端数の差。仮置き） */
export const MAJORITY_TIE = 0.01;

/** 国の言語の表示の意味: 首都の州の代表の民族の言語を国の言語として表示する（公用語は計算していない） */
export const LANGUAGE_PROXY_NOTE = '国の「言語」は首都の州の代表の民族の言語（代理）。国が定めた公用語・宮廷語は計算していない';
/** 教国の成立条件（政体判定の条件。history.ts の政体の候補 theocracy） */
export const THEOCRACY_RULE_NOTE = '政体判定の条件: 教国の候補になるのは、聖地度（マナの泉）> 0.5 か、宗教が生まれた州（聖都）の州だけ';

const SPIRITUAL: readonly ReligionKind[] = ['spring', 'arcane'];
export const isSpiritualFaith = (k: ReligionKind | null | undefined): boolean => k != null && SPIRITUAL.includes(k);

/** 首都州の値（宗教か民族）と、領内の人口加重の構成 */
export interface ProxyMajority {
  /** 首都州の値（-1 = 宗教なし（祖霊・精霊信仰）／民族なし（狩猟採集民）） */
  capital: number;
  /** 領内で最も多い値（人口加重）。領内に人口がなければ null */
  top: number | null;
  topShare: number;
  /** 首都州の値の領内の割合（= 1 − 国教と違う信仰・支配層と違う民族の割合） */
  capitalShare: number;
  /** 最も多い値と同率（差が MAJORITY_TIE 以下）の値が 2 つ以上ある */
  tie: boolean;
  /** 首都州の値が、領内で最も多い値より MAJORITY_TIE を超えて少ない（代理と多数派が違う） */
  differs: boolean;
}

/**
 * 首都州の値と領内の人口加重の多数派の比較。-1（宗教なし・民族なし）も 1 つの値として数える
 * （国の表示の「信仰の構成」「人口の構成」と国教と違う信仰の割合が -1 を含めて数えるのと揃える）
 */
export function proxyMajority(snap: Pick<Snapshot, 'owner' | 'population'>, values: ArrayLike<number>, id: number, cap: number): ProxyMajority {
  const m = new Map<number, number>();
  let total = 0;
  for (let i = 0; i < snap.owner.length; i++) {
    if (snap.owner[i] !== id) continue;
    const p = snap.population[i];
    m.set(values[i], (m.get(values[i]) ?? 0) + p);
    total += p;
  }
  const capital = values[cap];
  if (total <= 0) return { capital, top: null, topShare: 0, capitalShare: 0, tie: false, differs: false };
  const rows = [...m.entries()].map(([k, v]) => ({ k, share: v / total })).sort((a, b) => b.share - a.share || a.k - b.k);
  const top = rows[0];
  const capitalShare = (m.get(capital) ?? 0) / total;
  const tie = rows.length > 1 && top.share - rows[1].share <= MAJORITY_TIE;
  return { capital, top: top.k, topShare: top.share, capitalShare, tie, differs: top.share - capitalShare > MAJORITY_TIE };
}

export type FaithNoteKind = 'theocracyOrigin' | 'theocracyFaith' | 'theocracyMana' | 'religionProxy' | 'languageProxy' | 'spiritualMana';

/** 表示用の説明 1 件。body は本文（世界の中の言葉）、meta は小窓の注記、facts は小窓の計算値 */
export interface FaithNote {
  kind: FaithNoteKind;
  /** 本文の主張の性質（記録から辿れる観察 = computed、条件の説明だけ = model） */
  nature: ClaimNature;
  body: string;
  meta: string[];
  facts: Fact[];
}

const pctOf = (v: number) => Math.round(v * 100);
const relName = (h: History, k: number, year: number) => faithLabel(h, k, year);
// 民族なし（-1）の呼び名は国の表示の「人口の構成」（NationTab の Composition）と揃える
const culName = (h: History, k: number) => (k < 0 ? '狩猟採集民' : h.cultures[k].name);
/** 教義の短い名前（RELIGION_KIND の括弧書きを外す。本文で括弧が二重にならないように） */
const kindShort = (k: ReligionKind) => RELIGION_KIND[k].replace(/（.*）$/, '');
const relKindName = (h: History, k: number) => (k < 0 ? '組織された宗教ではない' : kindShort(h.religions[k].kind));
/** 泉・魔導系の信仰が何を核とするか */
const SPIRITUAL_CORE: Partial<Record<ReligionKind, string>> = { spring: 'マナの泉を崇める信仰', arcane: 'マナを究める魔導の学派' };

/** 領内のマナ指数（人口加重、州の中心のセル）。nationTraits の geography.manaIndex と同じ式 */
export function nationManaIndex(h: History, snap: Pick<Snapshot, 'owner' | 'population'>, id: number): number {
  const P = h.map.provinces;
  let pop = 0, v = 0;
  for (let i = 0; i < snap.owner.length; i++) {
    if (snap.owner[i] !== id) continue;
    pop += snap.population[i];
    v += snap.population[i] * h.world.mana.index[P[i].center];
  }
  return pop > 0 ? v / pop : 0;
}

const provMana = (h: History, i: number) => h.world.mana.index[h.map.provinces[i].center];

/** 代理表示（国教・言語）が領内の多数派と違う場合の明示 */
function proxyNote(h: History, pm: ProxyMajority, what: 'religion' | 'culture', year: number): FaithNote | null {
  if (!pm.differs || pm.top === null) return null;
  const name = what === 'religion' ? (x: History, k: number) => relName(x, k, year) : culName;
  const topPct = pctOf(pm.topShare);
  // 首都州の値の割合は「国教と違う信仰・支配層と違う民族の割合」の補数として出す（四捨五入で 2 つの表示が食い違わないように）
  const capPct = 100 - pctOf(1 - pm.capitalShare);
  const topWord = pm.topShare >= 0.5 ? '領内の多数派は' : '領内で最も多いのは';
  const tieNote = pm.tie ? '（同じくらいの割合の値がほかにもある）' : '';
  const body = what === 'religion'
    ? `国教の表示は首都州の信仰（${name(h, pm.capital)}）による代理で、${topWord}${name(h, pm.top)}（住民の約 ${topPct}%${tieNote}）。首都州の信仰は住民の約 ${capPct}%`
    : `国の言語の表示は首都州の民族（${name(h, pm.capital)}）による代理で、${topWord}${name(h, pm.top)}（住民の約 ${topPct}%${tieNote}）。首都州の民族は住民の約 ${capPct}%`;
  return {
    kind: what === 'religion' ? 'religionProxy' : 'languageProxy',
    nature: 'computed',
    body,
    meta: [
      `割合は領内の州の人口加重（各州の代表の${what === 'religion' ? '宗教' : '民族'}に州の住民を割り当てた概算。州内の少数派は計算していない）`,
      `首都州の値が最も多い値より ${pctOf(MAJORITY_TIE)} ポイントを超えて少ないときに出す（同率の扱いの幅は仮置き）`,
      ...(what === 'culture' ? [LANGUAGE_PROXY_NOTE] : []),
    ],
    facts: [
      fact(`首都州の${what === 'religion' ? '信仰' : '民族'}（${name(h, pm.capital)}）の住民の割合（人口加重）`, pm.capitalShare),
      fact(`領内で最も多い${what === 'religion' ? '信仰' : '民族'}（${name(h, pm.top)}）の住民の割合（人口加重）`, pm.topShare, `> 首都州の割合 + ${MAJORITY_TIE}`, true),
    ],
  };
}

/**
 * 国の表示に添える説明（教国の成立理由と現在のずれ・代理表示と多数派のずれ・泉や魔導系の国教とマナの薄さ）。
 * 当てはまるものだけを返す（一致していれば空）。year の国が存在しなければ空
 */
export function faithNotes(h: History, id: number, year: number): FaithNote[] {
  const snap = snapshotAt(h, year);
  const cap = snap.capital[id];
  if (cap === undefined || cap < 0) return [];
  const p = h.polities[id];
  const notes: FaithNote[] = [];
  const capRel = snap.religion[cap];
  const capKind = capRel >= 0 ? h.religions[capRel].kind : null;
  const spiritual = isSpiritualFaith(capKind);
  const mana = nationManaIndex(h, snap, id);
  const lowMana = mana < LOW_MANA_INDEX;
  const fMana = fact('領内のマナ指数（人口加重、陸の中央値 = 1）', mana, `< ${LOW_MANA_INDEX}（薄いとする目安。仮置き）`, lowMana);
  const manaMeta = `マナが薄いとする目安（マナ指数 ${LOW_MANA_INDEX} 未満）は監査の条件から取った仮置きで、設定の根拠のある閾値ではない`;

  if (p.kind === 'theocracy') {
    // ---- 成立理由: 建国の記録（成立理由 basis と政体の候補の計算値）から辿る。古い保存で記録がなければ条件の説明に留める
    const basis = (p.basis ?? []).filter((b): b is KindBasis => b === 'sanctuary' || b === 'holyCity');
    const chosen = p.kindCandidates.find((c) => c.chosen && c.kind === 'theocracy');
    const sanctFact = chosen?.facts.find((f) => f.label.startsWith('聖地度'));
    // 聖都の宗教: 政体の判定と同じく、成立の時に建国の州が奉じていた、その州生まれの宗教（同じ州で宗教が 2 つ生まれることがあり、先に生まれた方とは限らない。次の作業 51 周目で修正）。
    // 成立の年のうちに改宗して記録に残らなければ 1 つ前の記録、どちらにもなければその州で最初に生まれた宗教
    const bornHere = basis.includes('holyCity') ? h.religions.filter((r) => r.origin === p.originProvince && r.founded <= p.founded) : [];
    const heldAt = (year: number) => { const k = snapshotAt(h, Math.max(0, year)).religion[p.originProvince]; return bornHere.find((r) => r.id === k); };
    const holyRel = heldAt(p.founded) ?? heldAt(p.founded - HISTORY_STEP) ?? bornHere[0] ?? null;
    const known = basis.length > 0;
    const coreText = !known ? '聖地か聖都'
      : basis.includes('sanctuary') && holyRel ? `聖地（マナの泉）と${relName(h, holyRel.id, snap.year)}の聖都`
      : basis.includes('sanctuary') ? '聖地（マナの泉）'
      : holyRel ? `${relName(h, holyRel.id, snap.year)}の聖都` : '聖都';
    notes.push({
      kind: 'theocracyOrigin',
      nature: known ? 'computed' : 'model',
      body: known
        ? `${p.founded} 年、${coreText}を核に教国として生まれた`
        : '教国は聖地（マナの泉）か聖都を核に生まれる。この国の成立時の個別の根拠は記録に残っていない',
      meta: [THEOCRACY_RULE_NOTE, ...(known ? [] : ['古い保存データのため成立理由（basis）がなく、どちらで成立したかは辿れない'])],
      facts: [
        ...(sanctFact ? [sanctFact] : []),
        ...(holyRel ? [fact(`建国の州で生まれた宗教（${relName(h, holyRel.id, snap.year)}・${holyRel.founded} 年成立）`, 1, '= 1（聖都）', true)] : []),
      ],
    });

    // 建国の地が今も領内か・首都が建国の州から動いたか（記録から辿れる事実）
    const originHeld = snap.owner[p.originProvince] === id;
    // 次の作業 9 周目: 版 23 以降の独立は、成立時の首都（独立した州の最適合地）が独立の核（建国の州）と違うことがある。
    // そのときは「移った」ではなく「成立時から別の州」と書く
    const seat = foundingCapital(h, id);
    const capMoved = cap !== p.originProvince;
    const seatApart = capMoved && cap === seat && seat !== p.originProvince;
    const placeText = seatApart
      ? (originHeld ? '首都は成立の時から建国の地（独立の核）とは別の州に置かれている' : '建国の地（独立の核）は今は領外で、首都は成立の時から別の州に置かれている')
      : capMoved ? (originHeld ? '首都は建国の地から移っている' : '建国の地は今は領外で、首都も移っている') : '';
    const placeFacts = [
      fact('建国の州が今も領内にある', originHeld ? 1 : 0, '= 1'),
      fact(seatApart ? '首都が建国の州（独立の核）と違う（成立時の首都のまま）' : '首都が建国の州から移っている', capMoved ? 1 : 0, '= 1'),
    ];

    // ---- 首都の信仰が泉・魔導系でない（C07）
    if (!spiritual) {
      const conv = h.events.filter((e) => e.kind === 'convert' && e.year <= snap.year && e.year >= p.founded && e.polities.includes(id));
      const last = conv[conv.length - 1];
      const nowName = relName(h, capRel, snap.year);
      const nowKind = relKindName(h, capRel);
      // 建国の時（建国の年の記録）の首都の信仰。記録がなければ null
      const s0 = snapshotAt(h, p.founded);
      const cap0 = s0.year >= p.founded ? s0.capital[id] ?? -1 : -1;
      const rel0 = cap0 >= 0 ? s0.religion[cap0] : null;
      let body: string;
      if (holyRel && capRel === holyRel.id) {
        // 聖都の宗教が今も首都の信仰: ずれではなく、その宗教が泉・魔導系でないことの説明
        body = `教国は${relName(h, holyRel.id, snap.year)}の聖都の権威から生まれ、今も首都の信仰は${nowName}（${nowKind}）。この教国が奉じるのはマナの泉や魔導ではない`;
      } else {
        const core = basis.includes('sanctuary') ? '成立の核は聖地（マナの泉）' : holyRel ? `成立の核は${relName(h, holyRel.id, snap.year)}の聖都` : '成立の核は聖地か聖都';
        const trace = last
          ? `記録では ${last.year} 年に${last.about?.variant === 'stateFaith' ? `国が${relName(h, last.about?.religion ?? -1, snap.year)}を国教に定めた` : `首都が${relName(h, last.about?.religion ?? -1, snap.year)}に改宗した`}`
          : rel0 !== null && rel0 === capRel
            ? `建国の時から首都の信仰は${nowName}で、聖地が核でも首都の住民は泉の信仰ではなかった`
            : capMoved
              ? '首都の改宗の記録はなく、首都が移ったことで国の信仰の表示が変わったと考えられる（解釈）'
              : 'この国でいつ・なぜ変わったかは記録から辿れない';
        body = `${core}だが、今の首都の信仰は${nowName}（${nowKind}）で、泉の信仰・魔導の学派ではない。${placeText ? `${placeText}。` : ''}${trace}`;
      }
      notes.push({
        kind: 'theocracyFaith',
        nature: 'computed',
        body,
        meta: [
          '信仰の移り変わりは宗教の伝播・国教化として計算しているが、記録に残るのは首都の改宗・国教化の出来事だけで、伝播の経路や理由は個別には辿れない',
          ...(conv.length > 1 ? [`この国の首都の改宗・国教化の記録は ${conv.length} 件（${conv.map((e) => `${e.year} 年`).join('・')}）`] : []),
        ],
        facts: [
          fact(`首都州の信仰（${nowName}）が泉の信仰・魔導の学派`, 0, '= 1 なら注記しない', false),
          ...(rel0 !== null ? [fact(`建国の時の首都の信仰（${relName(h, rel0, snap.year)}）が今と同じ`, rel0 === capRel ? 1 : 0, '= 1')] : []),
          ...placeFacts,
        ],
      });
    }

    // ---- 領内のマナが薄い（教国）。泉・魔導系の国教の国は下の spiritualMana が同じ内容を言うので、教国の側でまとめて出す
    if (lowMana) {
      const sanct = basis.includes('sanctuary');
      const body = sanct
        ? `成立の核は聖地（マナの泉）だが、今の領内のマナは薄い。${placeText ? `${placeText}。` : originHeld ? '建国の地は今も領内にあるが、住民の多くはマナの薄い土地に住む。' : ''}${spiritual ? `国教の${relName(h, capRel, snap.year)}も${SPIRITUAL_CORE[capKind!]}で、信仰と土地のマナが合っていない。` : ''}領土が建国の地から広がり・移ったためと考えられる（解釈）`
        : known
          ? `教国は聖都の権威から生まれ、聖地（マナの泉）によるものではないので、領内のマナが薄いことは成立の理由と食い違わない${spiritual ? `。ただし国教の${relName(h, capRel, snap.year)}は${SPIRITUAL_CORE[capKind!]}で、今の領内のマナは薄い` : ''}`
          : `今の領内のマナは薄い。成立時に聖地（マナの泉）が核だったかは記録から辿れない${spiritual ? `。国教の${relName(h, capRel, snap.year)}は${SPIRITUAL_CORE[capKind!]}` : ''}`;
      notes.push({
        kind: 'theocracyMana',
        nature: 'computed',
        body,
        meta: [manaMeta, '領土の変化と土地のマナの関係（なぜ今の領土になったか）は個別には計算していない'],
        facts: [
          fMana,
          ...(sanct && sanctFact ? [sanctFact] : []),
          fact('建国の州のマナ指数', provMana(h, p.originProvince)),
          ...placeFacts,
        ],
      });
    }
  }

  // ---- 代理表示と多数派（C11・C12）
  const rp = proxyNote(h, proxyMajority(snap, snap.religion, id, cap), 'religion', snap.year);
  if (rp) notes.push(rp);
  const lp = proxyNote(h, proxyMajority(snap, snap.culture, id, cap), 'culture', snap.year);
  if (lp) notes.push(lp);

  // ---- 泉・魔導系の国教で領内のマナが薄い（C22）。教国は上の theocracyMana でまとめて言う
  if (spiritual && lowMana && p.kind !== 'theocracy') {
    const rel = h.religions[capRel];
    const originInside = snap.owner[rel.origin] === id;
    const originMana = provMana(h, rel.origin);
    const where = originInside
      ? `${relName(h, rel.id, snap.year)}が生まれた州は今も領内にある`
      : `${relName(h, rel.id, snap.year)}が生まれた州は今は領外にあり、信仰は外から広まった`;
    notes.push({
      kind: 'spiritualMana',
      nature: 'computed',
      // 発祥州のマナ指数で文を分ける（濃くない発祥地まで「マナの濃い土地で生まれた」と書かない。Codexレビュー8/10の指摘）
      body: `国教の${relName(h, rel.id, snap.year)}は${SPIRITUAL_CORE[rel.kind]}だが、今の領内のマナは薄い。${where}。${originMana >= LOW_MANA_INDEX ? 'マナの濃い土地で生まれた信仰が、マナの薄い土地に広まり根づいたと考えられる（解釈）' : '信仰が生まれた州のマナも濃くはなく、マナの薄い土地でこの信仰が保たれた理由は個別には辿れない'}`,
      meta: [manaMeta, '宗教の伝播は計算しているが、この国に広まった経路と、マナの薄い土地で信仰が保たれた理由は個別には計算していない'],
      facts: [
        fMana,
        fact(`${relName(h, rel.id, snap.year)}が生まれた州のマナ指数`, originMana),
        fact(`${relName(h, rel.id, snap.year)}が生まれた州が今も領内にある`, originInside ? 1 : 0, '= 1'),
      ],
    });
  }
  return notes;
}

/** 教国の成り立ちを 1 句で（nationTraits の魔物との関係の説明に使う）。成立理由の記録がなければ条件で言う */
export function theocracyWhy(basis: readonly KindBasis[] | undefined): string {
  const b = basis ?? [];
  const s = b.includes('sanctuary'), c = b.includes('holyCity');
  return `${KIND_NAME.theocracy}（${s && c ? 'マナの泉の聖地と宗教の聖都から生まれた国' : s ? 'マナの泉の聖地から生まれた国' : c ? '宗教の聖都から生まれた国' : '聖地か聖都から生まれた国'}）`;
}
