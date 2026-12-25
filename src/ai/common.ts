// プロバイダ（Gemini / Anthropic）に共通の部分: 応答の形式・システムプロンプト・提案の根拠検査・エラー。
// どのプロバイダの応答も parseTurn で同じ内部形式に正規化し、同じ checkProposals で検査する。
import { RECORD_FIELDS, RECORD_FIELD_LABEL, type RecordField } from './records';
import { CONTACT_DISEASE_TERMS, EPIDEMIC_TERMS, ERUPTION_TERMS, UNMODELED_TERMS } from '../engine/claimAudit';
import { contextToText, meaningBefore, parseQuantities, quantitiesOf, SCOPE_LABEL, THRESHOLD_MARK, type Evidence, type EvidenceGroup, type PointContext, type Quantity, type QuantityRole, type EventRecord } from './context';

/**
 * 構造化した所属の主張（ループ 4 の P1-4）: 「year 年に、この地点は level の target に属していた」。
 * 地点は文脈の地点。照合は当時のスナップショット（参照年なら anchor、過去なら anchorAt）で行い、
 * 一致したものだけを照合済みの文（checkAffiliations の text）にする
 */
export interface AffiliationClaim {
  year: number;
  level: 'polity' | 'culture' | 'religion';
  target: number;
}
export interface Proposal {
  field: RecordField;
  value: string;
  why: string;
  evidence: string[];
  /** 説明が主張する過去・現在の所属（なければ空か省略） */
  affiliations?: AffiliationClaim[];
}
/**
 * 所属の主張の検査結果（ループ 6: 照合した範囲と自由文を分けて持つ）。
 *  - verified = 構造化した所属（affiliations）の各項目を、その年のスナップショットと照合した。照合したのは項目の年・対象だけで、
 *    説明の自由文（なぜここで・内容）の所属・期間の主張は照合していない（freeText に必ず書く）
 *  - unverified = 構造化した所属がなく、説明に所属らしい言い回しを検出した（自動では保証しない）
 */
export interface AffiliationCheck {
  status: 'verified' | 'unverified';
  /** 照合済みの所属の文（verified: 構造化した項目ごとに 1 文）か、人が確認するための注意（unverified） */
  text: string[];
  /** 人が確認するための、所属の根拠（今と過去の支配国など）の ID */
  evidence: string[];
  /** 自由文の扱い（verified でも必ず付く）: 自由文の所属・期間は未照合であること、構造化していない年・期間の言い回しを検出したらその一覧 */
  freeText: { note: string; unmatched: string[] };
}
export interface CheckedProposal extends Proposal {
  /** 採用できない理由（null = 採用可） */
  rejected: string | null;
  /** 項目に関係しないので検査から除外した引用（あれば） */
  excluded?: string[];
  /** 所属の主張の検査結果（所属を主張していなければ省略） */
  affiliation?: AffiliationCheck;
}
/** 物語（年代記の語り直し）の 1 文と、その文が引用した根拠 ID */
export interface NarrativeSentence {
  text: string;
  evidence: string[];
}
/**
 * 物語の文の検査結果（ループ 6: 検査した範囲を正確に持つ）:
 *  - ok = 引用 ID が実在し、対象範囲・時点が合い、認識できた単位つきの数値が引用した計算値・モデルの値と一致した。
 *    文の出来事・因果・目的・所属が根拠どおりかは検査していない（unverified に必ず書く）
 *  - story = 根拠を引かず、単位つきの数値も含まない語り（AI の創作。画面では計算済みの歴史と別の枠に出す。出来事・因果は未検証）
 *  - rejected = 根拠が不足・不適切、または計算していない種類の出来事（地震など）を書いた
 */
export interface CheckedSentence extends NarrativeSentence {
  status: 'ok' | 'story' | 'rejected';
  /** rejected の理由、または注意（所属が未照合など） */
  note: string | null;
  /** 検査した範囲: 照合した引用 ID の数と、照合できた数値の数 */
  checked: { ids: number; quantities: number };
  /** 検査していないこと（通った文にも必ず付く） */
  unverified: string;
  /** 引用した根拠のうち計算値の出来事・値（構造化した記録の文。物語の文と見比べるため） */
  sources: string[];
}
/**
 * 返答（reply）の扱い（ループ 8 の P1-2）: 返答の文は根拠の照合をしないので、創作・未検証として表示する。
 * 計算していない種類の出来事（病名・災害など）と、返答では根拠を確かめられない「疫病」「噴火」などの語は物語と同じ語の一覧で探し、見つかれば警告を付ける（文は消さない）
 */
export interface ReplyCheck {
  /** 常に 'unverified'（返答は根拠の照合の対象外） */
  status: 'unverified';
  /** 計算していない種類の出来事・技術の語（見つかった順。なければ空） */
  unmodeled: string[];
  note: string;
}
export const REPLY_NOTE = 'AI の返答（未検証・創作扱い）: 根拠の照合をしていない文。歴史・数値の事実は「計算済みの歴史」と根拠の一覧で確かめること。';
export function checkReply(text: string): ReplyCheck {
  // 次の作業 17 周目: 返答は根拠を照合しないので、「病気」「流行」も（初接触の人口減少の出来事を引いたかを確かめられず）警告の語に含める。「噴火」（次の作業 52 周目）・「疫病」（53 周目）も同じ
  const re = new RegExp(`${UNMODELED_TERMS.source}|${CONTACT_DISEASE_TERMS.source}|${ERUPTION_TERMS.source}|${EPIDEMIC_TERMS.source}`, 'g');
  const unmodeled = [...new Set([...text.matchAll(re)].map((m) => m[0]))];
  return {
    status: 'unverified', unmodeled,
    note: unmodeled.length
      ? `${REPLY_NOTE} 「${unmodeled.join('・')}」はこの世界で計算していないか、返答では根拠を確かめられない（${UNMODELED_SCOPE}）。この返答のその部分は計算済みの歴史ではない。`
      : REPLY_NOTE,
  };
}

export interface AiTurn {
  reply: string;
  /** 返答の扱い（未検証・創作。計算していない出来事の語の警告） */
  replyCheck?: ReplyCheck;
  proposals: CheckedProposal[];
  /** 物語として語った文（求められていなければ空）。AI の自由文（創作）で、計算済みの歴史ではない */
  narrative: CheckedSentence[];
  /** 物語が引用した年代記の出来事の、構造化した記録（計算済みの歴史。AI の文を含まない。物語がなければ空） */
  history?: EventRecord[];
}

/** エラーの種類。画面ではこれで表示を分ける */
export type AiErrorKind = 'auth' | 'quota' | 'model' | 'safety' | 'other';

export class AiError extends Error {
  constructor(
    message: string,
    readonly kind: AiErrorKind = 'other',
  ) {
    super(message);
  }
}

/** 画面でエラーの前に付ける見出し（種類ごとに区別して表示する） */
export const ERROR_TITLE: Record<AiErrorKind, string> = {
  auth: '【キーの問題】',
  quota: '【無料枠・利用上限】',
  model: '【モデルを使えない】',
  safety: '【応答できない内容】',
  other: '【エラー】',
};

/** 応答の JSON スキーマ（両プロバイダの構造化出力に同じものを渡す） */
export const SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string', description: '利用者への返答（日本語）' },
    narrative: {
      type: 'array',
      description: '「物語として語って」と頼まれたときだけ、物語を 1 文ずつ入れる（それ以外は空）。数値・年・出来事を書く文は、その根拠 ID を evidence に必ず入れる',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '物語の 1 文（日本語）' },
          evidence: { type: 'array', items: { type: 'string' }, description: 'この文が拠る根拠 ID（E1 など）' },
        },
        required: ['text', 'evidence'],
        additionalProperties: false,
      },
    },
    proposals: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          field: { type: 'string', enum: [...RECORD_FIELDS] },
          value: { type: 'string', description: '提案の内容' },
          why: { type: 'string', description: 'なぜこの地点でそうなるか。引用した環境データの値を挙げて因果で説明する' },
          evidence: { type: 'array', items: { type: 'string' }, description: '引用した根拠 ID（E1 など）' },
          affiliations: {
            type: 'array',
            description: '説明の中で、この地点がある年にどの国・民族・宗教に属したかを主張するなら、その年・種類・対象 ID（根拠の〔国 #5・1500年〕などの番号）をすべて書く。主張しないなら空',
            items: {
              type: 'object',
              properties: {
                year: { type: 'integer' },
                level: { type: 'string', enum: ['polity', 'culture', 'religion'] },
                target: { type: 'integer' },
              },
              required: ['year', 'level', 'target'],
              additionalProperties: false,
            },
          },
        },
        required: ['field', 'value', 'why', 'evidence', 'affiliations'],
        additionalProperties: false,
      },
    },
  },
  required: ['reply', 'proposals'],
  additionalProperties: false,
} as const;

export function systemPrompt(ctx: PointContext): string {
  const fields = RECORD_FIELDS.map((f) => `${f}（${RECORD_FIELD_LABEL[f]}）`).join('、');
  return [
    'あなたは架空世界の地図シミュレーターで、利用者と一緒にひとつの地点の都市・文化・生態系・産業・宗教を考える相談相手です。',
    '世界は地球物理と気候、マナ、魔物、3000年の歴史シミュレーションで作られています。技術水準は中世までです（火薬・蒸気機関・近代科学はない）。',
    '',
    '# 守ること',
    '- 提案は、下の環境データが示す範囲の中だけで行う。データにない資源・気候・地形・川・海・政治状況を前提にしない。',
    '- すべての提案に「なぜここでそうなるのか」を付ける。引用する根拠 ID（E1 など）の値を挙げ、原因 → 結果の連鎖で説明する。',
    '- 根拠 ID は下の一覧にあるものだけを使う。根拠を示せない提案はしない。データから言えないことを聞かれたら、言えないと答え、代わりにデータから言えることを示す。',
    '- 推測を含むときは「推測」と明記する。',
    '- 説明に数値を書くときは、引用した根拠の値をそのまま（丸めるなら書いた桁の範囲で）単位つきで使う。引用していない値や計算していない値を書かない。判定の条件（閾値）の数をその地点の値として書かない。',
    '- 根拠の〔今の対象の成り立ち〕は、今この地点を含む国・民族・宗教の起こりで、当時この地点を含んでいたとは限らない。当時の所属の根拠に使わない。',
    '- 「○年にこの地点は△に属していた」のような所属を説明に書くときは、affiliations に年・種類（polity / culture / religion）・対象 ID を必ず書く。当時の所有者と照合し、違えば採用されない。照合できる年は【所属を照合できる年】だけ。',
    '- 対象範囲や時点の合わない根拠（参照年より後の値、この地点を含まない対象の値）を 1 件でも引用した提案は採用されない。',
    '- 根拠の〔 〕は、対象範囲（地点・州・国・民族・宗教と年）・主張の性質（計算値・モデル・解釈）・架空の対象かを示す。提案の項目に関係する分野の根拠を引用する（都市名なら民族・言語、宗教なら宗教・マナ・因果など）。解釈だけを根拠にしない。',
    `- 提案の項目（field）は ${fields} のいずれか。利用者が求めていない項目まで一度に全部提案しなくてよい。`,
    '- 都市名は、その土地の民族・言語の響き（データの民族名・国名の音）に合わせる。',
    '- reply は簡潔な日本語で。提案の中身は proposals に入れ、reply で繰り返さない。',
    '- 「この国の歴史を物語として語って」のように物語を求められたら、narrative に 1 文ずつ入れる（reply には前置きだけ）。物語でも、年・数値・出来事を書く文は根拠 ID（【この国の年代記】の計算値・出来事など）を evidence に入れる。数値の根拠には計算値を引き、解釈（因果の連鎖）だけを数値の根拠にしない。根拠のない文は数値・年を含まない語りだけにする。病名・症状・地震・津波などの災害はこの世界で計算していないので書かない。「噴火」の語は、年代記の大噴火の出来事かその計算値の根拠 ID を evidence に入れた文でだけ使い、国の滅亡・分裂・戦争の原因が噴火だとは書かない（計算から切り分けられない）。「疫病」の語も同じで、疫病の流行の根拠 ID を evidence に入れた文でだけ使い、国の滅亡・分裂・戦争の原因だとは書かない。「病気」「流行」の語は、疫病の流行か、外洋の初接触の後の人口の一度の減少（年代記の「外洋の初接触の後に減る」出来事）か、その計算値の根拠 ID を evidence に入れた文でだけ使う（病気の種類・症状は書かない。広がった道は根拠にあるものだけを書く）。出来事・因果は引用した記録にあるものだけを語る（記録にない出来事や目的を足さない）。',
    '',
    '# この地点の環境データ',
    contextToText(ctx),
  ].join('\n');
}

/** 提案の項目ごとに、根拠になりうる分野（型）。都市名は民族・言語・国の根拠が要る */
export const FIELD_GROUPS: Record<RecordField, EvidenceGroup[]> = {
  name: ['人の営み'],
  climateCulture: ['位置', '地形', '気候', '水', '人の営み', '因果'],
  ecosystem: ['位置', '地形', '気候', '水', 'マナ・魔物', '因果'],
  industry: ['地形', '気候', '水', '資源', '交易', '国の特色', 'マナ・魔物', '人の営み', '因果'],
  religion: ['人の営み', 'マナ・魔物', '因果', '国の特色', '気候', '水'],
};
const NAME_LABELS = /^(民族|言語|支配する国|国の成り立ち|民族の成り立ち)/;
/** 根拠がその項目に関係するか（型と対象で判定） */
export function relevant(field: RecordField, e: Evidence): boolean {
  if (!FIELD_GROUPS[field].includes(e.group) && !(field === 'name' && e.group === '因果' && NAME_LABELS.test(e.label))) return false;
  if (field === 'name') return NAME_LABELS.test(e.label);
  // 人の移動の記録は過去の出来事なので「因果」に置くが、使える項目は人の営みと同じ（生態系・宗教の根拠にはしない）
  if (e.ref?.startsWith('mig:')) return field === 'climateCulture' || field === 'industry';
  if (field === 'religion' && e.group === '人の営み') return /宗教|民族|言語/.test(e.label);
  return true;
}

/**
 * 根拠の対象範囲・時点がこの地点・参照年と合うか。
 *  - 時点: 参照年より後の値（将来の情報）は使えない。今の状態を表す根拠（州・国・民族・宗教の値）は参照年の値に限る。
 *    過去の出来事・成り立ち（因果）は参照年以前ならよい
 *  - 対象: 地点はこの地点、州・国・民族・宗教は参照年にこの地点を含むもの
 */
export function scopeMatches(ctx: PointContext, e: Evidence): string | null {
  const s = e.scope;
  if (s.year != null) {
    if (ctx.year == null) return `参照年がないのに ${s.year} 年の値`;
    if (s.year > ctx.year) return `参照年 ${ctx.year} 年より後（${s.year} 年）の値`;
    if (e.group !== '因果' && s.level !== 'cell' && s.year !== ctx.year) return `${s.year} 年の値で、参照年 ${ctx.year} 年の状態ではない`;
  }
  if (s.level === 'cell') return s.target === ctx.cell ? null : `地点 #${s.target} はこの地点ではない`;
  const now = ctx.anchor[s.level];
  if (s.year != null && ctx.year != null && s.year < ctx.year) {
    // 今の対象の成り立ち（relation で明示したものだけ）: 今この地点を含む対象なら使える。当時の所属の根拠にはならない
    if (s.relation === 'currentEntityHistory') {
      return s.target === now ? null : `${SCOPE_LABEL[s.level]} #${s.target} は今この地点を含む対象ではない（成り立ちは今の対象のものだけ引ける）`;
    }
    // 過去の状態・所属: その年のスナップショットでこの地点を含んでいた対象（anchorAt[year]）だけ。今の対象でも、当時含んでいなければ通さない
    const then = ctx.anchorAt?.[s.year]?.[s.level];
    if (then === undefined) return `${s.year} 年にこの地点を含んでいたかを照合できない（${SCOPE_LABEL[s.level]} #${s.target}）`;
    if (s.target === then) return null;
    return `${SCOPE_LABEL[s.level]} #${s.target} は ${s.year} 年にこの地点を含まない${s.target === now ? '（今の対象だが、当時の所属・状態の根拠にはならない）' : ''}`;
  }
  if (now == null || s.target !== now) return `${SCOPE_LABEL[s.level]} #${s.target} はこの地点を含まない`;
  return null;
}

/** 説明の数値の根拠になる数量の役割（閾値・番号は、その対象の値ではないので根拠にしない） */
const SUPPORTING: ReadonlySet<QuantityRole> = new Set<QuantityRole>(['measured', 'probability', 'year']);
/**
 * 根拠のうち、説明の数値の根拠にできる数量。
 *  - 役割が値（計算値・実測値・確率・年）のもの
 *  - 役割未確認（生成時に数量を設定していない根拠から取り出したもの）は、根拠の文字列に閾値・条件の印がないときだけ
 *    （印があれば、どの数が閾値かを区別できないので根拠にしない）
 */
export function supportingQuantities(e: Evidence): Quantity[] {
  const unverifiedOk = !THRESHOLD_MARK.test(e.value);
  return quantitiesOf(e).filter((q) => q.unit && (SUPPORTING.has(q.role) || (q.role === 'unverified' && unverifiedOk)));
}
/**
 * 説明に書かれた単位つきの量のうち、引用した根拠の数量に見当たらないもの。
 *  - 単位を正規化し（℃ → °C、万人 → 人 …）、同じ単位の数量とだけ比べる（12°C を 12 km の根拠にしない）
 *  - 根拠の数量のうち、根拠にできるもの（supportingQuantities）とだけ比べる（判定の閾値を地点の値として書いても通さない）
 *  - 意味: 説明の数値の直前に量の名前（MEANING_TERMS）があり、根拠の数量にも意味 ID があるなら、同じ意味 ID の数量とだけ比べる
 *    （年降水量 800 mm を「夏半年の降水量 800 mm」の根拠にしない）。どちらかに意味がなければ、単位と値だけで比べる
 *  - 同じ値とみなす幅は、根拠の表示の丸めの幅（生成時に渡したもの）と説明の数の幅の大きいほうの半分。
 *    説明の数の幅は小数の桁から決め、「約」と書いた数だけ末尾の 0 を丸めとして読む（約 1,200 → 100 の幅）
 *  - 単位のない数は照合しない。大小関係（高い / 低い）は照合しない
 */
export function unsupportedQuantities(why: string, cited: readonly Evidence[]): string[] {
  const pool = cited.flatMap(supportingQuantities);
  const out: string[] = [];
  for (const m of why.matchAll(QUANTITY_IN_TEXT)) {
    const approx = /(約|およそ|ほぼ)\s*$/.test(why.slice(0, m.index));
    const [q] = parseQuantities(`${approx ? '約' : ''}${m[0]}`, 'why');
    if (!q || !q.unit || q.role === 'id') continue;
    const meaning = meaningBefore(why, m.index!);
    if (!pool.some((b) => b.unit === q.unit && Math.abs(q.value - b.value) <= Math.max(q.precision, b.precision) / 2 + 1e-9
      && !(meaning && b.meaningId && b.meaningId !== meaning))) out.push(m[0].trim());
  }
  return out;
}
/** 説明の中の単位つきの量（parseQuantities と同じ単位の並び。単位のない数は拾わない） */
const QUANTITY_IN_TEXT = /(?:#\s*)?-?\d[\d,]*(?:\.\d+)?\s*(?:百万人|万人|億人|人\/km²|m³\/s|km²|km|mm|m(?![a-zA-Z³²/])|°C|℃|t\/年|%|％|か月|か国|州|倍|年|人|日)/g;

/** 根拠検査が確かめること・確かめないこと（画面に出す） */
export const CHECK_SCOPE_NOTE =
  '根拠検査は、引用した ID の実在・項目との関係・対象範囲と時点（過去の所属はその年にこの地点を含んでいた対象だけ。今の国・民族・宗教の成り立ちは「今の対象の成り立ち」として別扱い）・解釈だけでないか・説明の単位つきの数値が、引用した根拠の同じ単位の値（閾値・番号を除く）に表示の丸めの範囲で一致するかを機械的に確かめるだけ。' +
  '「今の対象の成り立ち」は今の国・民族・宗教の由来を示す根拠として引けるが、説明の文がある年にこの地点がどこに属したかを主張していても、その文を判定できない（引用の対象と時点は照合するが、文の中の所属の主張は照合しない。他の適切な根拠と一緒に引けば、誤った所属の文が通りうる）。所属の根拠には「過去にこの地点を支配した国」を引く。' +
  '所属は、提案が年・種類・対象 ID を構造化して渡したもの（affiliations）だけを当時のスナップショットと照合し、違えば採用しない。照合した所属は「照合済み」として項目ごとに別に表示するが、照合したのはその年・その対象だけで、説明の自由文の所属・期間（「建国以来ずっと」など）は照合していない（構造化した所属があっても、自由文は常に「未照合」と併記する）。構造化せずに説明の文で所属を書いた提案は「所属は未照合」と表示し、人が確かめるための所属の根拠（今と過去の支配国）を添える（自動では保証しない）。' +
  '自由文の所属の検出は限られた言い回しの照合（正規表現）で、検出できない書き方もある。所属の注意が出ないことは、所属の主張がない・正しいことを意味しない。' +
  '数値の意味は、数値の直前に書かれた量の名前（年降水量・最暖月など）と、根拠に付けた意味が両方あるときだけ照合する（どちらかになければ単位と値だけ）。' +
  '根拠の文字列から取り出しただけの数（役割未確認）は、その文字列に閾値・条件の印があれば根拠にしない。末尾の 0 を丸めとして読むのは「約」と書いた数だけ。' +
  '大小関係（高い / 低いの逆転など）・因果の正しさは検査しないので、数値・単位・量の名前が一致すれば意味が逆でも通りうる。';

/**
 * 説明の文に所属の主張がありそうか（「〜に属していた」「〜の領土」「〜の支配下」「〜の一州だった」など）。
 * 自由文の所属は照合せず、未照合として表示するのに使う。限られた言い回しの検出で、検出できない書き方もある（CHECK_SCOPE_NOTE）
 */
export const AFFILIATION_IN_TEXT = /に属|の領(?:土|内|地|域|国)|の支配(?:下|を受け)|が支配|に支配され|の版図|の一部(?:だった|であった|となった|になった)|の国だった|の(?:一)?州(?:だった|であった|となった|になった)|に(?:組み込|併合|編入)|の傘下|の配下|が治め|の治める|の(?:土地|地)(?:だった|であった)|の首都(?:だった|であった|となった|になった)/;
/** 自由文の期間の主張（「建国以来ずっと」など）。構造化した所属は個別の年の照合なので、期間は照合できない */
const PERIOD_IN_TEXT = /ずっと|以来|一貫して|代々|途切れず|変わらず|長らく|から\s*\d+\s*年(?:まで|ごろまで)|建国(?:のころ|の時|当初)から/;
/** 所属の根拠（人が確認するためのもの）: 今の支配国・過去にこの地点を支配した国・民族・宗教 */
const AFFILIATION_EVIDENCE = /^(支配する国|過去にこの地点を支配した国|民族|宗教)/;
const LEVEL_LABEL: Record<AffiliationClaim['level'], string> = { polity: '国', culture: '民族', religion: '宗教' };

/**
 * 所属の主張を照合する（ループ 4 の P1-4）。
 *  - 構造化した所属（affiliations）: 年が参照年か根拠に出る過去の年で、その年のスナップショットでこの地点を含んでいた対象と一致するか。
 *    1 件でも違えば・照合できなければ、その理由を返す（採用しない）。すべて一致すれば照合済みの文を作る（文は照合した値から作る）
 *  - 構造化していないが説明の文に所属の主張がありそうなら、未照合として所属の根拠の ID を添える（自動では保証しない）
 */
export function checkAffiliations(ctx: PointContext, p: Pick<Proposal, 'why' | 'affiliations'> & { value?: string }): { error: string | null; check?: AffiliationCheck } {
  const list = p.affiliations ?? [];
  const evidence = ctx.evidence.filter((e) => AFFILIATION_EVIDENCE.test(e.label)).map((e) => e.id);
  // 自由文（内容と説明）の所属・期間の言い回し。構造化した年に対応しないものを一覧にする（照合ではなく、未照合の箇所の明示）
  const free = [p.value ?? '', p.why].join('。');
  const nameOfL = (level: AffiliationClaim['level'], id: number): string => ctx.names?.[level]?.[id] ?? '';
  const byYear = new Map<number, string[]>();
  for (const a of list) byYear.set(a.year, [...(byYear.get(a.year) ?? []), nameOfL(a.level, a.target)].filter(Boolean));
  const unmatched = freeTextAffiliations(free, byYear);
  if (!list.length) {
    if (!unmatched.length) return { error: null };
    return { error: null, check: {
      status: 'unverified', evidence, text: ['説明に所属の主張があるが、年・対象を構造化していないので自動では照合していない。下の所属の根拠で確かめること'],
      freeText: { note: FREE_TEXT_NOTE, unmatched },
    } };
  }
  const text: string[] = [];
  const nameOf = (level: AffiliationClaim['level'], id: number): string => ctx.names?.[level]?.[id] ?? '';
  for (const a of list) {
    const anchor = a.year === ctx.year ? ctx.anchor : ctx.anchorAt[a.year];
    const label = LEVEL_LABEL[a.level] ?? a.level;
    if (!anchor || !(a.level in LEVEL_LABEL)) return { error: `所属の主張（${a.year} 年・${label} #${a.target}）を照合できない（照合できるのは参照年と、根拠に出る過去の年だけ）` };
    const then = anchor[a.level];
    if (then !== a.target) {
      const was = then == null ? 'なし' : `#${then}${nameOf(a.level, then) ? `（${nameOf(a.level, then)}）` : ''}`;
      return { error: `所属の主張が当時の記録と違う: ${a.year} 年にこの地点を含んでいた${label}は ${was}で、#${a.target} ではない` };
    }
    text.push(`${a.year} 年、この地点は${label}「${nameOf(a.level, a.target) || `#${a.target}`}」（#${a.target}）に属していた（その年のスナップショットと照合済み）`);
  }
  return { error: null, check: { status: 'verified', text, evidence, freeText: { note: FREE_TEXT_NOTE, unmatched } } };
}

/** 自由文の扱いの注意（構造化した所属があってもなくても付ける） */
export const FREE_TEXT_NOTE = '照合したのは構造化した所属の項目（年・対象）だけ。説明の自由文の所属・期間（「建国以来ずっと」など）は照合していない（未照合）。自由文の所属の検出は限られた言い回しだけで、検出されないことは正しいことを意味しない';

/**
 * 自由文のうち、所属・期間の言い回しを含む文で、構造化した所属の年に対応しないもの（照合していない箇所）を返す。
 *  - 期間の言い回し（ずっと・以来・代々など）は、個別の年の照合では保証できないので、常に未照合として返す
 *  - 所属の言い回しの文に書かれた年が構造化した年にない、または年がなければ、未照合として返す
 *  - 年が構造化してあっても、文に構造化した対象の名前がなければ、文の対象は照合していないとして返す
 */
export function freeTextAffiliations(text: string, structured: ReadonlyMap<number, readonly string[]>): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[。！？\n]/)) {
    const s = raw.trim();
    if (!s) continue;
    const aff = AFFILIATION_IN_TEXT.test(s);
    const period = PERIOD_IN_TEXT.test(s);
    if (!aff && !period) continue;
    const years = [...s.matchAll(/(-?\d+)\s*年/g)].map((m) => Number(m[1]));
    if (period) out.push(`期間の主張「${s}」は照合していない（照合できるのは個別の年の所属だけ）`);
    else if (!years.length) out.push(`年のない所属の文「${s}」は照合していない`);
    else for (const y of years) {
      const names = structured.get(y);
      if (!names) out.push(`「${s}」の ${y} 年の所属は構造化されておらず、照合していない`);
      // 年は構造化してあるが、文が別の対象の名前を書いている（構造化した対象の名前がない）: 文の対象は照合していない
      else if (names.length && !names.some((nm) => s.includes(nm))) out.push(`「${s}」の ${y} 年の対象が、構造化して照合した対象（${names.join('・')}）の名前と一致しない（文の対象は照合していない）`);
    }
  }
  return out;
}

/** 提案の根拠を検査する: 引用がない・存在しない ID を引用した・説明が空の提案は採用しない。
 *  - 対象範囲・時点の合わない根拠（この地点を含まない対象・参照年より後・その年にこの地点を含んでいなかった対象）を
 *    1 件でも引用した提案は採用しない（適切な根拠と一緒に引いても通さない）
 *  - 項目に関係しない根拠は除外して（excluded に記録）、残りで検査する。関係する根拠がなければ採用しない
 *  - 解釈（計算していない仮説）は、計算値・モデルの根拠を補う説明としてだけ引ける（それだけでは根拠にならない）
 *  - 説明に書いた量（数値 + 単位）が、関係する引用の値に見当たらなければ採用しない
 *  意味（因果・大小関係）の正しさは検査しない（CHECK_SCOPE_NOTE） */
export function checkProposals(ctx: PointContext, proposals: Proposal[]): CheckedProposal[] {
  const ids = new Set(ctx.evidence.map((e) => e.id));
  const byId = new Map(ctx.evidence.map((e) => [e.id, e]));
  return proposals.map((p) => {
    let rejected: string | null = null;
    let excluded: string[] = [];
    if (!RECORD_FIELDS.includes(p.field)) rejected = `未知の項目 ${p.field}`;
    else if (!p.value.trim()) rejected = '内容が空';
    else if (!p.why.trim()) rejected = '理由の説明がない';
    else if (p.evidence.length === 0) rejected = '環境データの根拠が引用されていない';
    else {
      const bad = p.evidence.filter((id) => !ids.has(id));
      if (bad.length) rejected = `存在しない根拠 ID を引用: ${bad.join(', ')}`;
      else {
        const cited = [...new Set(p.evidence)].map((id) => byId.get(id)!);
        const out = cited.filter((e) => scopeMatches(ctx, e));
        const rel = cited.filter((e) => relevant(p.field, e));
        excluded = cited.filter((e) => !relevant(p.field, e)).map((e) => e.id);
        if (out.length) rejected = `対象範囲・時点の合わない根拠を引用している（1 件でも含む提案は採用しない）: ${out.map((e) => `${e.id}（${scopeMatches(ctx, e)}）`).join(', ')}`;
        else if (!rel.length) rejected = `引用した根拠が項目「${RECORD_FIELD_LABEL[p.field]}」に関係しない: ${cited.map((e) => `${e.id}（${e.group}: ${e.label}）`).join(', ')}`;
        else if (rel.every((e) => e.nature === 'inference')) rejected = `解釈だけを根拠にしている: ${rel.map((e) => e.id).join(', ')}（解釈は計算値の根拠にならない。計算値かモデルの根拠を引用する）`;
        else {
          const unsupported = unsupportedQuantities(p.why, rel);
          if (unsupported.length) rejected = `説明の数値が、引用した根拠の値に見当たらない: ${unsupported.join('、')}`;
        }
      }
    }
    // 所属の主張: 構造化したものは当時の記録と照合し、違えば採用しない。自由文の所属は未照合と表示する
    const aff = checkAffiliations(ctx, p);
    if (!rejected && aff.error) rejected = aff.error;
    return { ...p, rejected, ...(excluded.length ? { excluded } : {}), ...(aff.check && !aff.error ? { affiliation: aff.check } : {}) };
  });
}

/**
 * この世界のシミュレーションで計算していない種類の出来事（病名・地震など）と、中世の上限を超える技術。
 * 物語にこれらを書いた文は、引用が正しくても計算値の出来事の捏造になるので採用しない
 */
export const UNMODELED_IN_TEXT = UNMODELED_TERMS;
/** 噴火（次の作業 52 周目）・疫病（53 周目）の文に一緒に書けない語 */
export const ERUPTION_NOT_CAUSE = /滅亡|滅び|滅ん|滅ぼ|崩壊|内戦|分裂|独立|戦争|遷都|衰退/;
/** 計算していない範囲の短い説明（検査の理由・返答の警告に使う。次の作業 17 周目に初接触の人口減少をモデルにした範囲と合わせた） */
export const UNMODELED_SCOPE = '病気の種類・症状と、大噴火のほかの災害は未実装。大噴火は、起きた年と場所・数年の冷え込みと凶作・近くのマナだけを計算している。疫病は、始まった年と場所・届いた州と道・減った人口だけを計算し、ほかに外洋の初接触の後の人口の一度の減少を計算している。技術は中世まで';
/** 物語の検査が確かめないこと（通った文にも付ける） */
export const NARRATIVE_UNVERIFIED = '文の出来事・因果・目的・人物・所属が、引用した根拠のとおりかは検査していない（検査したのは引用 ID の実在・対象範囲と時点・認識できた単位つきの数値だけ）';
/**
 * 物語の表示を 2 つの層に分ける（ループ 7 の P1-4）。禁止語の一覧では未計算の出来事（大火・城の築造など）を防げないので、
 * 計算済みの歴史として見せる部分は AI の文を使わず、年代記の構造化した記録（出来事の年・題・計算値の段）から組み立てる
 */
export const NARRATIVE_HISTORY_NOTE = '計算済みの歴史: 物語が引用した年代記の出来事を、シミュレーションの記録から組み立てたもの（AI の文は含まない）。載せるのは照合を通った題と定型文の段だけで、文の意味や段の間の因果の証明ではない。';
/** 計算済みの歴史の枠の検査範囲（段階表示の「検査の範囲」で開く。ループ 11 の P1-1 で実際の検査範囲に合わせた） */
export const NARRATIVE_HISTORY_DETAIL = '題は出来事の種類と構造化記録から作り直した題と一致したものだけ。計算値の段は次をすべて満たすものだけ: ' +
  '(1) 年代記の生成する定型文に、差し込み口（国・州 ID・計算値の数量・宗教・民族・資源・教義・政体・成立理由・動機・地形）だけを変えて一致する。' +
  '(2) 定型文ごとに人が判定した意味の対応で「文の主張がすべて計算値・構造化記録に対応する」とした定型文である（一般論・規則の帰結・反実仮想の帰属を含む定型文はモデル・解釈の欄、判定のない定型文は照合できない段へ）。' +
  '(3) 差し込み値は名前ではなく生成時の ID で照合し、根拠の計算値の一覧・対象・時点と、出来事の記録（動機・宗教・民族・政体）や年ごとの記録と一致する（別の宗教・民族に差し替えた文は外す）。' +
  '(4) 依存する計算値の対象・時点・数量・国名・州・条件の向き・役割の向き・分岐の結果を照合し、分岐の結果を照合できなかった段は外す。計算していない出来事の語・因果の接続を含まない。' +
  '(1)〜(4) を照合したものだけを載せる。照合したのは計算値・記録との対応までで、意味の対応の判定は人の読みによる（「照合できない段 0」も、意味・因果を検証済みという意味ではない）。照合できなかった段と、モデルの規則・解釈は別に示す。';
export const NARRATIVE_FICTION_NOTE = 'AI の創作（自由文）: 下の文は AI が書いた語りで、計算済みの歴史ではない。引用が照合できた文でも、文が語る出来事・因果・人物・所属（例: 大火・城の築造）は計算していないことがある。歴史の事実は上の「計算済みの歴史」で確かめること。';

/** 物語が引用した根拠から、年代記の出来事の構造化した記録を集める（不採用の文の引用は使わない。年の順） */
export function narrativeHistory(ctx: PointContext, items: readonly CheckedSentence[]): EventRecord[] {
  const byId = new Map(ctx.evidence.map((e) => [e.id, e]));
  const recs = new Map<number, EventRecord>();
  for (const e of ctx.evidence) if (e.event) recs.set(e.event.index, e.event);
  const out = new Map<number, EventRecord>();
  for (const it of items) {
    if (it.status === 'rejected') continue;
    for (const id of it.evidence) {
      const m = byId.get(id)?.ref?.match(/^ev:(\d+)/);
      if (!m) continue;
      const r = recs.get(Number(m[1]));
      if (r) out.set(r.index, r);
    }
  }
  return [...out.values()].sort((a, b) => a.year - b.year || a.index - b.index);
}

/** 物語の検査が確かめること・確かめないこと（画面の見出しに出す） */
export const NARRATIVE_SCOPE_NOTE =
  '物語の検査は、引用した根拠 ID の実在・対象範囲と時点・文中の単位つきの数値（年を含む）と引用した計算値・モデルの値の一致・計算していない種類の出来事（病名・地震など）の語の有無・「噴火」「疫病」の語がその出来事を根拠に引き、国の興亡や戦争と結びつけていないか・「病気」「流行」の語が疫病か初接触の人口減少の出来事を根拠に引いているかだけを機械的に確かめる。' +
  '文の出来事・因果・目的・所属が根拠どおりかは検査していない（同じ年の別の出来事を語っても、正しい年の根拠を引けば通りうる）。そのため物語の文はすべて「AI の創作」として表示し、計算済みの歴史は年代記の構造化した記録（照合した計算値の段だけ）から別の欄に組み立てる。返答（reply）の文は根拠の照合をしないので「未検証・創作扱い」の枠で表示し、計算していない種類の出来事の語があれば警告する。';

/**
 * 物語の文の検査（年代記の語り直し）。提案と同じく、物語でも計算値の主張は根拠必須:
 *  - 引用した ID が実在し、対象範囲・時点が合う（scopeMatches）。1 件でも合わなければ不採用
 *  - 単位つきの数値（年を含む）は、引用した根拠のうち解釈でないもの（計算値・モデル）の数量と照合する。解釈は計算値の根拠にしない
 *  - 根拠のない文は、単位つきの数値を含まない語り（story）だけ通す
 *  - 計算していない種類の出来事（地震など）を書いた文は、根拠の有無によらず採用しない
 *  - 所属の文（「〜の領土だった」など）は照合しないので、注意を付ける
 *  - 文の出来事・因果は検査しない（unverified に必ず書き、引用した計算値の記録を sources に添える）
 */
export function checkNarrative(ctx: PointContext, items: NarrativeSentence[]): CheckedSentence[] {
  const byId = new Map(ctx.evidence.map((e) => [e.id, e]));
  return items.map((it): CheckedSentence => {
    // 単位つきの数（年・人・州・% など）を含むか（search は g フラグの lastIndex に影響されない）
    const nums = [...it.text.matchAll(QUANTITY_IN_TEXT)].length;
    const affNote = AFFILIATION_IN_TEXT.test(it.text) ? '所属の文は未照合（自動では保証していない）' : null;
    const known = it.evidence.filter((id) => byId.has(id));
    const sources = known.map((id) => byId.get(id)!).filter((e) => e.nature === 'computed').map((e) => `${e.id} ${e.label}: ${e.value}`);
    const base = { ...it, unverified: NARRATIVE_UNVERIFIED, sources };
    const rej = (note: string, quantities = 0): CheckedSentence => ({ ...base, status: 'rejected', note, checked: { ids: known.length, quantities } });
    const unmodeled = it.text.match(UNMODELED_IN_TEXT);
    if (unmodeled) return rej(`「${unmodeled[0]}」はこの世界のシミュレーションで計算していない（${UNMODELED_SCOPE}）。計算値の出来事として語れない`);
    // 次の作業 53 周目: 「疫病」は、疫病の流行（年代記の大流行の出来事・州での流行）を根拠に引いた文だけ許す。国の興亡・戦争と結びつけたものは、噴火と同じ理由で通さない
    if (EPIDEMIC_TERMS.test(it.text)) {
      if (!it.evidence.some((id) => byId.get(id)?.epidemic)) return rej('「疫病」は、年代記の疫病の大流行の出来事か、その計算値を根拠に引いた文でだけ語れる');
      const tied = it.text.match(ERUPTION_NOT_CAUSE);
      if (tied) return rej(`疫病と「${tied[0]}」を結びつけた文は通さない（国の興亡・戦争が疫病によるかは、計算から切り分けられない）`);
    }
    // 次の作業 17 周目: 「病気」「流行」は、初接触の人口減少の出来事（かその計算値。53 周目から疫病の流行も）を根拠に引いた文だけ許す（病気の種類・症状は計算していない）
    const disease = it.text.match(CONTACT_DISEASE_TERMS);
    if (disease && !it.evidence.some((id) => byId.get(id)?.contactShock || byId.get(id)?.epidemic)) {
      return rej(`「${disease[0]}」は、初接触の人口減少の出来事（外洋の初接触の後の人口の一度の減少。年代記の計算値）か、疫病の流行を根拠に引いた文でだけ語れる。病気の種類・症状はこの世界で計算していない`);
    }
    // 次の作業 52 周目: 「噴火」は、大噴火の出来事（かその計算値）を根拠に引いた文だけ許す。国の興亡・戦争との因果は計算から切り分けられないので、同じ文で結びつけたものは通さない
    if (ERUPTION_TERMS.test(it.text)) {
      if (!it.evidence.some((id) => byId.get(id)?.eruption)) return rej('「噴火」は、年代記の大噴火の出来事か、その計算値を根拠に引いた文でだけ語れる');
      const tied = it.text.match(ERUPTION_NOT_CAUSE);
      if (tied) return rej(`噴火と「${tied[0]}」を結びつけた文は通さない（国の興亡・戦争が噴火によるかは、計算から切り分けられない）`);
    }
    if (!it.evidence.length) {
      return nums
        ? rej('数値・年を書いた文に根拠 ID がない（物語でも計算値の主張は根拠が要る）')
        : { ...base, status: 'story', note: affNote, checked: { ids: 0, quantities: 0 } };
    }
    const missing = it.evidence.filter((id) => !byId.has(id));
    if (missing.length) return rej(`存在しない根拠 ID: ${missing.join(', ')}`);
    const cited = it.evidence.map((id) => byId.get(id)!);
    const out = cited.filter((e) => scopeMatches(ctx, e));
    if (out.length) return rej(`対象範囲・時点の合わない根拠: ${out.map((e) => `${e.id}（${scopeMatches(ctx, e)}）`).join(', ')}`);
    // 解釈は計算値の根拠にならない: 数量の照合は解釈以外の根拠だけで行う
    const grounds = cited.filter((e) => e.nature !== 'inference');
    const bad = unsupportedQuantities(it.text, grounds);
    if (bad.length) {
      return rej(`引用した計算値・モデルの根拠に見当たらない数値: ${bad.join(', ')}${grounds.length < cited.length ? '（解釈の根拠は数値の根拠にしない）' : ''}`, nums - bad.length);
    }
    return { ...base, status: 'ok', note: affNote, checked: { ids: cited.length, quantities: nums } };
  });
}

const str = (x: unknown) => (typeof x === 'string' ? x : '');

/** モデルが返した JSON テキストを内部形式に正規化し、根拠検査を通す。
 *  スキーマから外れた値（型違い・欠落）は空として扱うので、検査で必ず不採用になる */
export function parseTurn(ctx: PointContext, text: string): AiTurn {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AiError('応答を解釈できませんでした。');
  }
  if (!raw || typeof raw !== 'object') throw new AiError('応答を解釈できませんでした。');
  const o = raw as { reply?: unknown; proposals?: unknown; narrative?: unknown };
  const list = Array.isArray(o.proposals) ? o.proposals : [];
  const proposals: Proposal[] = list.map((p) => {
    const q = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
    const affiliations: AffiliationClaim[] = Array.isArray(q.affiliations)
      ? q.affiliations.flatMap((a) => {
          const o = (a && typeof a === 'object' ? a : {}) as Record<string, unknown>;
          return typeof o.year === 'number' && typeof o.target === 'number' && typeof o.level === 'string'
            ? [{ year: o.year, level: o.level as AffiliationClaim['level'], target: o.target }] : [];
        })
      : [];
    return {
      field: str(q.field) as RecordField,
      value: str(q.value),
      why: str(q.why),
      evidence: Array.isArray(q.evidence) ? q.evidence.filter((x): x is string => typeof x === 'string') : [],
      ...(affiliations.length ? { affiliations } : {}),
    };
  });
  const narrative: NarrativeSentence[] = (Array.isArray(o.narrative) ? o.narrative : []).map((x) => {
    const q = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
    return { text: str(q.text), evidence: Array.isArray(q.evidence) ? q.evidence.filter((y): y is string => typeof y === 'string') : [] };
  }).filter((x) => x.text);
  const checked = checkNarrative(ctx, narrative);
  const reply = str(o.reply);
  return { reply, replyCheck: checkReply(reply), proposals: checkProposals(ctx, proposals), narrative: checked, ...(checked.length ? { history: narrativeHistory(ctx, checked) } : {}) };
}

/** エラー文からキーを取り除く（念のため。キーを画面やログに出さない） */
export function redact(message: string, apiKey: string): string {
  return apiKey && apiKey.length >= 4 ? message.split(apiKey).join('＊＊＊') : message;
}
