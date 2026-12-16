// モデル言語: 人間の言語に、現実の自然言語を「モデル」として割り当てる（名前は架空、響き・音韻・地名要素は現実の言語に倣う）。
//
// 方針:
//  - 割り当ては言語単体ではなく語族の系譜ごと。世界の語族の祖語に現実の語族の代表（保守的な古い言語）を、
//    分化した子言語にその姉妹言語を当てる（ゲルマン語族なら祖語に古ノルド語、子にドイツ語・オランダ語…）
//  - 世界の言語は 25〜32 程度なので、40 を超えるモデルを、多様な語族（印欧・シナチベット・テュルク・モンゴル・ツングース・
//    アフロアジア・ニジェールコンゴ・オーストロネシア・ドラヴィダ・ウラル・日琉・朝鮮・アメリカ先住民諸語・カルトヴェリ）から用意する
//  - 音素目録は現実の言語の目録の概略（このアプリの音声記号の範囲で近いものに写した近似。方言差・異音は省く）
//  - 地名要素は現実の言語の地名に使われる語（ドイツ語の -ブルク『城』、ペルシア語の -アーバード『開けた町』など）を、
//    意味ごと（町・砦・港・渡し・泉・聖地・川・山・湖・国）に持つ。「~」が語根の位置
//  - 世界の言語の表示名は架空の名前（民族名から）で、モデル言語の名は「モデル: ○○語」として特徴に示すだけにする
//
// 語族の割り当ては、地理（気候・地形）を根拠にしない。音の響きを決めるための割り当てで、歴史の計算には使わない。
import { Rng } from './random';

export type Syllable = 'CV' | 'CVC' | 'CCVC';
export type WordOrder = 'SOV' | 'SVO' | 'VSO' | 'VOS';
export type PlaceSense = 'town' | 'fort' | 'port' | 'ford' | 'spring' | 'holy' | 'river' | 'mountain' | 'lake' | 'land';

export const PLACE_SENSE_NAME: Record<PlaceSense, string> = {
  town: '町・村', fort: '砦・城', port: '港', ford: '渡し・浅瀬', spring: '泉', holy: '聖地', river: '川', mountain: '山', lake: '湖', land: '国・土地',
};

export interface ModelLanguage {
  id: string;
  /** 現実の言語名（表示は「モデル: ○○」） */
  real: string;
  /** 語族の id（ModelFamily.id） */
  family: string;
  /** 子音（このアプリの音声記号に写した近似） */
  consonants: string[];
  vowels: string[];
  syllable: Syllable;
  wordOrder: WordOrder;
  /** 名前を作る音節（カタカナ。その言語らしい響きの音節） */
  syllables: string[];
  /** 語末に付きやすい音（カタカナ） */
  endings: string[];
  /** 地名要素（意味 → 要素。「~」が語根の位置。'~ブルク' は接尾、'プエルト・~' は前置） */
  place: Partial<Record<PlaceSense, { form: string; gloss: string }[]>>;
  /** 特徴メモ（音韻・音節・語順など） */
  notes: string;
}

export interface ModelFamily {
  id: string;
  /** 現実の語族（・語派） */
  real: string;
  /** 祖語のモデル */
  proto: string;
  /** 子言語（姉妹言語）のモデル。分化した順に当てる */
  daughters: string[];
}

const C = (s: string) => s.split(' ');
const P = (s: string) => s.split(' ').map((x) => { const [form, gloss] = x.split(':'); return { form, gloss }; });

/** モデル言語の一覧 */
export const LANGUAGE_MODELS: ModelLanguage[] = [
  // ---- 印欧語族 ゲルマン語派
  { id: 'non', real: '古ノルド語', family: 'germanic', consonants: C('p b t d k g f v θ s h m n l r j w'), vowels: C('i e a o u y ɛ ɔ'), syllable: 'CCVC', wordOrder: 'SVO',
    syllables: C('ス ヴァ ル ビ ヨル ド ハ ラル グ ン ソル ケ ティル エイ'), endings: C('ル ン ド'),
    place: { town: P('~ビュー:農場の集落'), fort: P('~ボルグ:城塞'), port: P('~ヴィーク:入り江'), ford: P('~ヴァズ:浅瀬'), spring: P('~ケルダ:泉'), river: P('~オー:川'), mountain: P('~フィヤル:山'), land: P('~ランド:土地') },
    notes: '語頭に強勢。子音連続を許す（CCVC）。格変化が豊かで語順は比較的自由（基本は SVO・V2）。' },
  { id: 'de', real: 'ドイツ語', family: 'germanic', consonants: C('p b t d k g f v s z ʃ x h m n ŋ l r j ts'), vowels: C('i e a o u y ɛ ɔ ə'), syllable: 'CCVC', wordOrder: 'SOV',
    syllables: C('ベル ク ハイ ン ヴァル ト シュ タイ ン ブ ル ン ゲン ロ'), endings: C('ト ン ク'),
    place: { town: P('~ドルフ:村 ~ハイム:郷'), fort: P('~ブルク:城'), port: P('~ハーフェン:港'), ford: P('~フルト:浅瀬'), spring: P('~ブルン:泉'), holy: P('ハイリゲン~:聖なる'), river: P('~アッハ:川'), mountain: P('~ベルク:山'), land: P('~ラント:国') },
    notes: '語末の有声音が無声化。子音連続が多い。主文は V2、従属文は動詞が文末（SOV 的）。' },
  { id: 'nl', real: 'オランダ語', family: 'germanic', consonants: C('p b t d k f v s z x h m n ŋ l r j w'), vowels: C('i e a o u y ɛ ɔ ə'), syllable: 'CCVC', wordOrder: 'SOV',
    syllables: C('ハ フ ル ダム ス テル ヴェ ン ブ レ ド ホ'), endings: C('ン ム ト'),
    place: { town: P('~ドルプ:村'), fort: P('~ブルフ:城'), port: P('~ハーヴェン:港'), ford: P('~フォールデ:浅瀬'), spring: P('~ボルン:泉'), river: P('~アー:川'), land: P('~ラント:国'), lake: P('~メール:湖') },
    notes: '軟口蓋の摩擦音 /x/ が多い。二重母音が豊か。V2・従属文で動詞が文末。' },
  { id: 'sv', real: 'スウェーデン語', family: 'germanic', consonants: C('p b t d k g f v s ʃ h m n ŋ l r j'), vowels: C('i e a o u y ɛ ɔ ɯ'), syllable: 'CCVC', wordOrder: 'SVO',
    syllables: C('ス トク ホル ム ヴェ ス テ ロー ス ヤ ル ン'), endings: C('ム ド ア'),
    place: { town: P('~ビー:村'), fort: P('~ボリ:城'), port: P('~ハムン:港'), spring: P('~シェッラ:泉'), river: P('~オー:川'), mountain: P('~ベリ:山'), land: P('~ランド:国'), lake: P('~シェー:湖') },
    notes: '高低アクセント（2 種の語調）。母音の長短の対立。V2 語順。' },
  { id: 'is', real: 'アイスランド語', family: 'germanic', consonants: C('p t k v f θ s x h m n ŋ l r j'), vowels: C('i e a o u y ɛ ɔ'), syllable: 'CCVC', wordOrder: 'SVO',
    syllables: C('レイ キャ ヴィ ク ス ナイ フェル ソ ル ハ フン ズ'), endings: C('ル ク ン'),
    place: { town: P('~ステイズル:場所'), fort: P('~ボルグ:城'), port: P('~ヴィーク:湾'), ford: P('~ヴァズ:浅瀬'), spring: P('~ケルダ:泉'), river: P('~アゥ:川'), mountain: P('~フェットル:山'), land: P('~ランド:国') },
    notes: '古ノルド語の格変化を強く保つ。前気音の破裂音。歯摩擦音 /θ/ を保つ。V2 語順。' },
  { id: 'ang', real: '古英語', family: 'germanic', consonants: C('p b t d k g f s ʃ x h m n l r j w θ tʃ'), vowels: C('i e a o u y ɛ ɔ'), syllable: 'CCVC', wordOrder: 'SVO',
    syllables: C('ウィン チェ ス エル ム ブリ ヘ ア ル ド ワ ス'), endings: C('ン ド ル'),
    place: { town: P('~トン:囲い地 ~ハム:家郷'), fort: P('~チェスター:城塞 ~バラ:砦'), port: P('~ウィック:交易地'), ford: P('~フォード:浅瀬'), spring: P('~ウェル:泉'), river: P('~ボーン:小川'), mountain: P('~ダウン:丘'), land: P('~ランド:国') },
    notes: '語頭強勢。格変化があり語順は比較的自由。ラテン語の「城塞」（castra）を地名要素に取り込んだ。' },
  // ---- 印欧語族 イタリック語派（ロマンス諸語）
  { id: 'la', real: 'ラテン語', family: 'romance', consonants: C('p b t d k g f s h m n l r j w'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ア ウ ル ス ティ ウム ヴァ レ ン ト カ ペ'), endings: C('ム ス ア'),
    place: { town: P('~アクム:の地所 ウィクス・~:村'), fort: P('カストラ・~:陣営'), port: P('ポルトゥス・~:港'), ford: P('~ヴァドゥム:浅瀬'), spring: P('フォンス・~:泉'), holy: P('サンクトゥス・~:聖'), river: P('~フルメン:川'), mountain: P('モンス・~:山'), land: P('~イア:の地') },
    notes: '母音の長短の対立。強勢は音節の重さで決まる。格変化が豊かで基本語順は SOV。' },
  { id: 'it', real: 'イタリア語', family: 'romance', consonants: C('p b t d k g f v s z ts tʃ ʃ m n ɲ l r j w'), vowels: C('i e a o u ɛ ɔ'), syllable: 'CV', wordOrder: 'SVO',
    syllables: C('ヴェ ロ ナ フィ レン ツェ ト リ ノ ア ル カ'), endings: C('ア オ ノ'),
    place: { town: P('~アーノ:の地所'), fort: P('カステル~:城'), port: P('ポルト~:港'), ford: P('グアード~:浅瀬'), spring: P('フォンテ~:泉'), holy: P('サン~:聖'), mountain: P('モンテ~:山'), land: P('~イア:の地'), lake: P('ラーゴ~:湖') },
    notes: '語末は母音で終わりやすい（開音節）。重子音（促音）の対立。SVO。' },
  { id: 'es', real: 'スペイン語', family: 'romance', consonants: C('p b t d k g f θ s x tʃ m n ɲ l r j w'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('サ ラ ゴ サ バ リャ ド リ ド メ ン ト'), endings: C('ア ス ド'),
    place: { town: P('ビリャ~:町'), fort: P('アルカラ~:城塞（アラビア語由来）'), port: P('プエルト~:港'), ford: P('バド~:浅瀬'), spring: P('フエンテ~:泉'), holy: P('サン~:聖'), mountain: P('シエラ~:山並み'), land: P('~イア:の地') },
    notes: '母音は 5 つ。ふるえ音 r の長短の対立。アラビア語からの借用地名が多い。SVO。' },
  { id: 'fr', real: 'フランス語', family: 'romance', consonants: C('p b t d k g f v s z ʃ m n ɲ l ʁ j w'), vowels: C('i e a o u y ɛ ɔ ə'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('ル ヴァ ロ ワ シャ ル モン ベ リ ソ ン ヌ'), endings: C('ン ル ー'),
    place: { town: P('~ヴィル:町'), fort: P('シャトー~:城'), port: P('~ポール:港'), ford: P('ポン~:橋'), spring: P('フォンテーヌ~:泉'), holy: P('サン~:聖'), mountain: P('モン~:山'), land: P('~ィー:の地') },
    notes: '鼻母音・口蓋垂の r。語末子音の多くは発音しない。強勢は句の末尾。SVO。' },
  { id: 'pt', real: 'ポルトガル語', family: 'romance', consonants: C('p b t d k g f v s z ʃ m n ɲ l r ʁ j w'), vowels: C('i e a o u ɛ ɔ ə'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('コ イン ブ ラ リ ス ボ ア ヴェ イ ロ サ'), endings: C('ア ン シュ'),
    place: { town: P('ヴィラ~:町'), fort: P('カステロ~:城'), port: P('ポルト~:港'), ford: P('ヴァウ~:浅瀬'), spring: P('フォンテ~:泉'), holy: P('サン~:聖'), mountain: P('セーラ~:山並み'), land: P('~ア:の地') },
    notes: '鼻母音・母音弱化。語末の s は「シュ」に近い。SVO。' },
  { id: 'ro', real: 'ルーマニア語', family: 'romance', consonants: C('p b t d k g f v s z ʃ ts tʃ h m n l r j w'), vowels: C('i e a o u ə ɨ'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('ブ ク レ ク ラ ヨ ヴァ ティ ミ ショ ア ラ'), endings: C('ア ウ イ'),
    place: { town: P('~エシュティ:の村'), fort: P('チェタテ~:城塞'), ford: P('ヴァド~:浅瀬'), spring: P('イズヴォル~:泉（スラヴ語由来）'), mountain: P('ムンテ~:山'), land: P('~ア:の地') },
    notes: '中舌母音 /ə/ /ɨ/。後置の定冠詞。スラヴ語からの借用が多い。SVO。' },
  // ---- 印欧語族 スラヴ語派
  { id: 'cu', real: '古教会スラヴ語', family: 'slavic', consonants: C('p b t d k g x s z ʃ ts tʃ m n l r j v'), vowels: C('i e a o u ɨ ə'), syllable: 'CV', wordOrder: 'SVO',
    syllables: C('ヴラ ディ ス ラ ヴ ボ ゴ ミ ル ネ ヴォ ロ'), endings: C('ゴ ヴ ナ'),
    place: { town: P('~グラドゥ:囲われた町'), fort: P('~グラドゥ:城'), ford: P('~ブロドゥ:浅瀬'), spring: P('~イストチニク:泉'), holy: P('スヴャト~:聖'), river: P('~レカ:川'), mountain: P('~ゴラ:山'), land: P('~ゼムリャ:土地') },
    notes: '開音節の傾向（音節末の子音を嫌う）。鼻母音を持つ。格変化が豊か。' },
  { id: 'ru', real: 'ロシア語', family: 'slavic', consonants: C('p b t d k g f v s z ʃ ts tʃ x m n l r j'), vowels: C('i e a o u ɨ'), syllable: 'CCVC', wordOrder: 'SVO',
    syllables: C('ノ ヴォ ゴ ロ ド スモ レン ス ク ヤ ロ ヴ'), endings: C('ク フ スク'),
    place: { town: P('~ゴロド:町 ~スク:の町'), fort: P('~グラード:城'), ford: P('~ブロード:浅瀬'), spring: P('~クリュチ:泉'), holy: P('スヴャト~:聖'), river: P('~レカ:川'), mountain: P('~ゴラ:山'), land: P('~ィヤ:の地') },
    notes: '子音の硬口蓋化の対立。強勢の位置が自由で、強勢のない母音は弱まる。格変化が豊か。' },
  { id: 'pl', real: 'ポーランド語', family: 'slavic', consonants: C('p b t d k g f v s z ʃ ts tʃ x m n ɲ l r j w'), vowels: C('i e a o u ɨ'), syllable: 'CCVC', wordOrder: 'SVO',
    syllables: C('ヴロ ツ ワ フ グ ダ ン スク シュ チェ ポ ズ'), endings: C('フ ク ツェ'),
    place: { town: P('~ヴォ:の村 ~イツェ:の一族の村'), fort: P('~グルド:城'), ford: P('~ブルト:浅瀬'), spring: P('~ズドルイ:泉'), river: P('~ジェカ:川'), mountain: P('~グラ:山'), land: P('~スカ:の地') },
    notes: '子音連続が非常に多い（szcz 等）。鼻母音。強勢は後ろから 2 番目の音節。' },
  { id: 'cs', real: 'チェコ語', family: 'slavic', consonants: C('p b t d k g f v s z ʃ ts tʃ x h m n ɲ l r j'), vowels: C('i e a o u'), syllable: 'CCVC', wordOrder: 'SVO',
    syllables: C('プラ ハ ブル ノ オロ モ ツ ピル ゼ ニ ト ル'), endings: C('ツ ン ツェ'),
    place: { town: P('~イツェ:の村'), fort: P('~フラト:城'), ford: P('~ブロト:浅瀬'), spring: P('~ストゥデンカ:泉'), river: P('~ジェカ:川'), mountain: P('~ホラ:山'), land: P('~スコ:の地') },
    notes: '強勢は常に第 1 音節。母音の長短の対立。成節の r・l（母音なしの音節）がある。' },
  { id: 'sr', real: 'セルビア語', family: 'slavic', consonants: C('p b t d k g f v s z ʃ ts tʃ x m n ɲ l r j'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('ベオ グ ラ ド ニ シュ ノ ヴィ サ ド ク ラ'), endings: C('ツ ド ヤ'),
    place: { town: P('~ヴァツ:の町'), fort: P('~グラード:城'), ford: P('~ブロド:浅瀬'), spring: P('~ヴレロ:泉'), holy: P('スヴェティ~:聖'), river: P('~レカ:川'), mountain: P('~ゴーラ:山'), land: P('~ヤ:の地') },
    notes: '高低アクセント。成節の r。キリル文字とラテン文字の両方で書かれる。' },
  // ---- 印欧語族 インド・イラン語派
  { id: 'sa', real: 'サンスクリット', family: 'indoiranian', consonants: C('p b t d k g tʃ h m n ɲ ŋ s ʃ l r j w'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ラー ジャ ヴィ ジャ ヤ プ ラ ナ ガ ダル マ シュ'), endings: C('ア ム ナ'),
    place: { town: P('~プラ:城市 ~ナガラ:都'), fort: P('~ドゥルガ:要塞'), port: P('~パッタナ:港町'), ford: P('~ティールタ:渡し場・聖地'), holy: P('~ティールタ:聖なる渡し'), mountain: P('~ギリ:山'), river: P('~ナディー:川'), land: P('~デーシャ:国') },
    notes: '有気音と無気音・そり舌音の対立。格変化が 8 つ。語順は SOV。' },
  { id: 'fa', real: 'ペルシア語', family: 'indoiranian', consonants: C('p b t d k g f v s z ʃ x h q m n l r j tʃ'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('イス ファ ハン シー ラー ズ タブ リー ズ ヤズ ド メ'), endings: C('ン ド ズ'),
    place: { town: P('~アーバード:開けた町'), fort: P('~ディズ:城塞'), port: P('バンダル・~:港'), spring: P('チェシュメ・~:泉'), mountain: P('クーフ・~:山'), river: P('~ルード:川'), land: P('~スターン:の国') },
    notes: '母音は 6 つ前後。アラビア語の借用で /q/ /x/ を持つ。語順は SOV。名詞をつなぐエザーフェ（-e）。' },
  { id: 'hi', real: 'ヒンディー語', family: 'indoiranian', consonants: C('p b t d k g tʃ h m n ŋ s ʃ l r j w'), vowels: C('i e a o u ɛ ɔ ə'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ジャ イ プル ラク ナウ カー ン プ ア ル ガ'), endings: C('ル ド ナ'),
    place: { town: P('~プル:町'), fort: P('~ガル:砦'), ford: P('~ガート:水辺の石段'), holy: P('~ダーム:聖地'), mountain: P('~パハール:山'), river: P('~ナディー:川'), land: P('~デーシュ:国') },
    notes: '有気音・そり舌音・鼻母音。後置詞。語順は SOV。' },
  { id: 'bn', real: 'ベンガル語', family: 'indoiranian', consonants: C('p b t d k g tʃ h m n ŋ s ʃ l r'), vowels: C('i e a o u ɛ ɔ'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ダッ カ ボ グラ チョ ト ラ シャ ヒ ル ノ'), endings: C('ル ン ト'),
    place: { town: P('~プル:町'), port: P('~ガンジ:市場町'), ford: P('~ガート:渡し場'), river: P('~ノディ:川'), land: P('~デシュ:国') },
    notes: '/a/ が /ɔ/ に近い。強勢は語頭。語順は SOV。' },
  { id: 'ps', real: 'パシュトー語', family: 'indoiranian', consonants: C('p b t d k g ts tʃ x ɣ s z ʃ h q m n l r j w'), vowels: C('i e a o u ə'), syllable: 'CCVC', wordOrder: 'SOV',
    syllables: C('カン ダ ハル ジャ ラー ラ バー ド ホー ス ト ガ'), endings: C('ル ト イ'),
    place: { town: P('~コート:町・砦'), fort: P('~コート:砦'), spring: P('~チナ:泉'), mountain: P('~ガル:山'), land: P('~ストン:の国') },
    notes: '語頭の子音連続を許す。そり舌音。能格の構文。語順は SOV。' },
  // ---- シナ・チベット語族
  { id: 'lzh', real: '中古中国語（漢文の音）', family: 'sinotibetan', consonants: C('p b t d k g m n ŋ s z ts tʃ ʃ x ɣ l j w ʔ'), vowels: C('i e a o u ə'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('チャン ア ン ラク ヤン ハン ジョ シュ キョ リョウ ヨウ セイ'), endings: C('ン ク'),
    place: { town: P('~ジョウ:州'), fort: P('~セイ:城'), port: P('~コウ:口（港）'), ford: P('~シン:津'), spring: P('~セン:泉'), holy: P('~ビョウ:廟'), river: P('~カ:河'), mountain: P('~サン:山'), land: P('~コク:国') },
    notes: '単音節の形態素と声調（四声）。音節末は鼻音か -p -t -k。語順は SVO、修飾語は前。' },
  { id: 'zh', real: '中国語（北京官話）', family: 'sinotibetan', consonants: C('p t k m n ŋ f s ʃ x ts tʃ l j w'), vowels: C('i a u ə y ɤ'), syllable: 'CV', wordOrder: 'SVO',
    syllables: C('チャン ア ン ルオ ヤン ハン ジョウ シュー シー リン ホア フェイ'), endings: C('ン ア'),
    place: { town: P('~ジョウ:州'), fort: P('~チョン:城'), port: P('~コウ:口（港）'), ford: P('~ジン:津'), spring: P('~チュエン:泉'), holy: P('~ミャオ:廟'), river: P('~ジャン:江'), mountain: P('~シャン:山'), land: P('~グオ:国'), lake: P('~フー:湖') },
    notes: '4 つの声調。音節末は -n -ŋ だけ。有気と無気の対立（有声無声ではない）。語順は SVO。' },
  { id: 'yue', real: '広東語', family: 'sinotibetan', consonants: C('p t k m n ŋ f s h ts l j w'), vowels: C('i e a o u y ɛ ɔ'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('ホン コン サム ソイ チュン ワン カウ ロン ポッ ヨイ'), endings: C('ン ク ム'),
    place: { town: P('~チャウ:州'), fort: P('~セン:城'), port: P('~ハウ:口（港）'), ford: P('~ジョン:津'), spring: P('~チュン:泉'), river: P('~コン:江'), mountain: P('~サーン:山'), land: P('~クォク:国') },
    notes: '6〜9 の声調。音節末の -p -t -k と -m を保つ（中古中国語に近い）。語順は SVO。' },
  { id: 'bo', real: 'チベット語', family: 'sinotibetan', consonants: C('p t k m n ŋ ɲ s ʃ ts tʃ h l r j w'), vowels: C('i e a o u y'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ラ サ シ ガ ツェ ギャン ツェ ニン ティ ポ タ'), endings: C('ン ツェ'),
    place: { town: P('~リン:の地'), fort: P('~ゾン:城塞'), holy: P('~ラ:神の（地）'), mountain: P('~リ:山'), lake: P('~ツォ:湖'), river: P('~ツァンポ:大河'), land: P('~ユル:国') },
    notes: '声調が生じつつある（高・低）。綴りに古い子音連続が残る。能格。語順は SOV。' },
  { id: 'my', real: 'ビルマ語', family: 'sinotibetan', consonants: C('p b t d k g m n ŋ ɲ s z θ ʃ h l j w ʔ'), vowels: C('i e a o u ɛ ɔ ə'), syllable: 'CV', wordOrder: 'SOV',
    syllables: C('マン ダ レー バ ガン ミャ ウン チャウ ピィ タ'), endings: C('ン ー'),
    place: { town: P('~ミョー:町'), holy: P('~パヤー:仏塔'), river: P('~ミッ:川'), mountain: P('~タウン:山') },
    notes: '3〜4 の声調。声門閉鎖の音節末。有気・無気・有声の 3 系列。語順は SOV。' },
  // ---- テュルク語族
  { id: 'otk', real: '古テュルク語', family: 'turkic', consonants: C('p b t d k g q s ʃ tʃ m n ŋ l r j ɣ'), vowels: C('i e a o u y ɨ'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('キュル テ ギン ビル ゲ カ ガン オル ホン ト ニュ ク'), endings: C('ン ク ル'),
    place: { town: P('~バリク:城市'), fort: P('~クルガン:城塞'), spring: P('~ブラク:泉'), mountain: P('~タグ:山'), lake: P('~キョル:湖'), river: P('~ウギュズ:川'), land: P('~エル:国') },
    notes: '母音調和（前舌・後舌）。膠着語（接尾辞を重ねる）。語順は SOV。' },
  { id: 'tr', real: 'トルコ語', family: 'turkic', consonants: C('p b t d k g f v s z ʃ tʃ h m n l r j'), vowels: C('i e a o u y ɨ'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('コン ヤ ブル サ カイ セ リ エル ズ ル ム ト'), endings: C('ル ク ン'),
    place: { town: P('~キョイ:村'), fort: P('~ヒサル:城'), port: P('~リマン:港'), spring: P('~ピナル:泉'), mountain: P('~ダー:山'), lake: P('~ギョル:湖'), land: P('~エリ:の地') },
    notes: '母音調和が規則的。語頭に子音連続を許さない。膠着語。語順は SOV。' },
  { id: 'kk', real: 'カザフ語', family: 'turkic', consonants: C('p b t d k g q s z ʃ ɣ h m n ŋ l r j w'), vowels: C('i e a o u y ɨ ə'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('アル マ トゥ アス タ ナ シム ケン ト ク ズル オル'), endings: C('ン ル ク'),
    place: { town: P('~カラ:町'), fort: P('~コルガン:城塞'), spring: P('~ブラク:泉'), mountain: P('~タウ:山'), lake: P('~コル:湖'), river: P('~オゼン:川'), land: P('~ジェル:土地') },
    notes: '母音調和。/q/ と /k/ の対立。膠着語。語順は SOV。' },
  { id: 'uz', real: 'ウズベク語', family: 'turkic', consonants: C('p b t d k g q f v s z ʃ tʃ x ɣ h m n ŋ l r j'), vowels: C('i e a o u ɔ'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('サ マル カン ド ブ ホ ロ ヒ ヴァ ナ マン ガン'), endings: C('ド ン ラ'),
    place: { town: P('~カンド:町（ソグド語由来）'), fort: P('~コルゴン:城塞'), spring: P('~ブロク:泉'), mountain: P('~トグ:山'), lake: P('~コル:湖'), land: P('~ストン:の国（ペルシア語由来）') },
    notes: 'ペルシア語の影響で母音調和が崩れている。/q/ /x/ /ɣ/。語順は SOV。' },
  { id: 'ky', real: 'キルギス語', family: 'turkic', consonants: C('p b t d k g q s z ʃ tʃ ɣ m n ŋ l r j'), vowels: C('i e a o u y ɨ'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ビ シュ ケク オ シュ ナ ルン タ ラス イ ス ク'), endings: C('ク ン ル'),
    place: { town: P('~カラ:町'), fort: P('~コルゴン:城塞'), spring: P('~ブラク:泉'), mountain: P('~トー:山'), lake: P('~キョル:湖'), river: P('~スー:川') },
    notes: '円唇性の母音調和まで規則的。長母音。膠着語。語順は SOV。' },
  // ---- モンゴル語族
  { id: 'xng', real: '中期モンゴル語', family: 'mongolic', consonants: C('p b t d k g q s ʃ tʃ x ɣ m n ŋ l r j'), vowels: C('i e a o u y'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('テ ム ジン ボ ル テ カ ラ コ ル ム オ ノン'), endings: C('ン ル イ'),
    place: { town: P('~バリク:城市'), fort: P('~ホトン:城'), spring: P('~ブラク:泉'), mountain: P('~ウラ:山'), lake: P('~ナウル:湖'), river: P('~ゴル:川'), land: P('~ウルス:国') },
    notes: '母音調和。語頭の /h/（後に脱落）。膠着語。語順は SOV。' },
  { id: 'mn', real: 'モンゴル語（ハルハ）', family: 'mongolic', consonants: C('p b t d k g s ʃ ts tʃ x m n ŋ l r j w'), vowels: C('i e a o u y'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ウラン バー トル エル デ ネト ダル ハン ホブ ド'), endings: C('ン ル ト'),
    place: { town: P('~ホト:町'), fort: P('~ホト:城'), spring: P('~ボラグ:泉'), mountain: P('~オール:山'), lake: P('~ノール:湖'), river: P('~ゴル:川'), land: P('~ウルス:国') },
    notes: '強い母音調和。語末の短母音の弱化。側面摩擦音に近い l。語順は SOV。' },
  { id: 'bua', real: 'ブリヤート語', family: 'mongolic', consonants: C('p b t d k g s ʃ h m n ŋ l r j'), vowels: C('i e a o u y'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ウラン ウデ ヒ ア ガ ド ン ボル ホイ バイ'), endings: C('ン ル'),
    place: { town: P('~ホト:町'), spring: P('~ボラグ:泉'), mountain: P('~ウーラ:山'), lake: P('~ノール:湖'), river: P('~ゴル:川') },
    notes: 's が h に変わった（モンゴル語の s に対応）。母音調和。語順は SOV。' },
  { id: 'xal', real: 'カルムイク語', family: 'mongolic', consonants: C('p b t d k g s ʃ ts tʃ x m n ŋ l r j w'), vowels: C('i e a o u y'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('エリ ス タ ツァ ガン ヤ シュ ル トゥ ル グ'), endings: C('ン ル'),
    place: { town: P('~ホト:町'), spring: P('~ブラグ:泉'), mountain: P('~ウール:山'), lake: P('~ノール:湖'), river: P('~ゴル:川') },
    notes: 'ヴォルガ下流に移った西モンゴル系。長母音が多い。語順は SOV。' },
  // ---- ツングース語族
  { id: 'juc', real: '女真語', family: 'tungusic', consonants: C('p b t d k g s ʃ tʃ x m n ŋ l r j w'), vowels: C('i e a o u'), syllable: 'CV', wordOrder: 'SOV',
    syllables: C('ア ク ダ ワン ヤン ホイ ニン ギ ン ム'), endings: C('ン ア'),
    place: { town: P('~ホトン:城市'), fort: P('~ホトン:城'), mountain: P('~アリン:山'), river: P('~ビラ:川'), land: P('~グルン:国') },
    notes: '母音調和。開音節が多い。膠着語。語順は SOV。' },
  { id: 'mnc', real: '満州語', family: 'tungusic', consonants: C('p b t d k g s ʃ ts tʃ x m n ŋ l r j w'), vowels: C('i e a o u ə'), syllable: 'CV', wordOrder: 'SOV',
    syllables: C('ム ク デン ア イシ ン ギョ ロ ヌ ル ハ チ'), endings: C('ン イ'),
    place: { town: P('~ホトン:城市'), fort: P('~ホトン:城'), mountain: P('~アリン:山'), river: P('~ビラ:川'), lake: P('~オモ:湖'), land: P('~グルン:国') },
    notes: '母音調和。語末の子音は -n が中心。膠着語。語順は SOV。' },
  { id: 'evn', real: 'エヴェンキ語', family: 'tungusic', consonants: C('p b t d k g s h tʃ m n ŋ ɲ l r j w'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('トゥ ラ ヴァ ナ ヴァ ラ ン グ ン キ ト'), endings: C('ン ル'),
    place: { town: P('~ディ:の場所'), mountain: P('~ウレ:丘'), river: P('~ビラ:川'), lake: P('~アムット:湖') },
    notes: '母音調和と長母音。トナカイ遊牧の語彙が豊か。語順は SOV。' },
  { id: 'gld', real: 'ナナイ語', family: 'tungusic', consonants: C('p b t d k g s tʃ x m n ŋ ɲ l r j w'), vowels: C('i e a o u ə'), syllable: 'CV', wordOrder: 'SOV',
    syllables: C('ナ ナ イ ア ム ル ゴ ア ジ ン デ'), endings: C('ン イ'),
    place: { town: P('~ホトン:村'), mountain: P('~ヒン:山'), river: P('~ビラ:川') },
    notes: 'アムール川流域の漁労民の言語。母音調和。語順は SOV。' },
  // ---- アフロアジア語族 セム語派
  { id: 'akk', real: 'アッカド語', family: 'semitic', consonants: C('p b t d k g q s z ʃ ts x m n l r j w ʔ'), vowels: C('i e a u'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ニ ヌ ア ア シュ シュル アッ カ ド バ ビ ル'), endings: C('ム ウ ア'),
    place: { town: P('~アール:城市'), fort: P('ドゥール・~:城壁'), port: P('カール・~:交易港'), holy: P('ビート・~:神の家'), river: P('~ナール:川'), mountain: P('~シャド:山'), land: P('マート・~:国') },
    notes: '3 子音の語根に母音の型をかぶせる（セム語の特徴）。シュメール語の影響で語順は SOV。' },
  { id: 'ar', real: 'アラビア語', family: 'semitic', consonants: C('b t d k q f θ s z ʃ x ɣ ħ ʕ h m n l r j w ʔ'), vowels: C('i a u'), syllable: 'CVC', wordOrder: 'VSO',
    syllables: C('ダ マス クス ハ リー ラ バ グ ダー ド カ'), endings: C('ド ン ア'),
    place: { town: P('マディーナト・~:町'), fort: P('カルアト・~:城塞'), port: P('ミーナー・~:港'), spring: P('アイン・~:泉'), holy: P('~ムカッダサ:聖なる'), mountain: P('ジャバル・~:山'), river: P('ワーディ・~:涸れ川'), land: P('ビラード・~:国') },
    notes: '咽頭音 /ħ/ /ʕ/・口蓋垂音 /q/。母音は 3 つ（長短あり）。語根と型の形態論。古典の語順は VSO。' },
  { id: 'he', real: 'ヘブライ語', family: 'semitic', consonants: C('p b t d k g f v s z ʃ ts x h m n l r j ʔ'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('ヤ フォ ベ エル シェ ヴァ ハイ ファ ガ リル'), endings: C('ム ト ン'),
    place: { town: P('キルヤト・~:町'), fort: P('ミグダル・~:塔'), spring: P('エン・~:泉'), holy: P('ベト・~:神の家'), mountain: P('ハル・~:山'), land: P('エレツ・~:国') },
    notes: '語根と型の形態論。古代は VSO、現代は SVO。' },
  { id: 'am', real: 'アムハラ語', family: 'semitic', consonants: C('p b t d k g q f s z ʃ tʃ h m n ɲ l r j w ʔ'), vowels: C('i e a o u ə ɨ'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ゴン ダル ア クス ム ラ リ ベ ラ ハ ラル'), endings: C('ル ム ア'),
    place: { town: P('~ケテマ:町'), fort: P('アンバ・~:台地の城塞'), holy: P('デブレ・~:修道院の丘'), river: P('~ウェンズ:川'), land: P('~ハゲル:国') },
    notes: '放出音（声門を閉じて出す破裂音）を持つ。クシ語の影響で語順は SOV。' },
  { id: 'arc', real: 'アラム語', family: 'semitic', consonants: C('p b t d k g q s z ʃ ts x ħ ʕ h m n l r j w ʔ'), vowels: C('i e a o u ə'), syllable: 'CVC', wordOrder: 'VSO',
    syllables: C('エ デッ サ ニ シ ビス パル ミ ラ タ ド'), endings: C('ア ン'),
    place: { town: P('カフル・~:村'), fort: P('ビルタ・~:城塞'), spring: P('エイナ・~:泉'), holy: P('ベト・~:神の家'), mountain: P('トゥーラ・~:山'), land: P('アトラ・~:国') },
    notes: '後置の定冠詞 -ā。広域の交易と行政の共通語として使われた。語順は VSO・SVO。' },
  // ---- ニジェール・コンゴ語族
  { id: 'yo', real: 'ヨルバ語', family: 'nigercongo', consonants: C('b t d k g f s ʃ h m n l r j w'), vowels: C('i e a o u ɛ ɔ'), syllable: 'CV', wordOrder: 'SVO',
    syllables: C('オ ヨ イ フェ イ バ ダ ン ア ベ オ ク'), endings: C('ン ア オ'),
    place: { town: P('イレ・~:家郷・町'), port: P('エブテ・~:船着き場'), spring: P('オリスン・~:泉'), mountain: P('オケ・~:丘'), river: P('~オド:川'), land: P('イル・~:国') },
    notes: '3 つの声調。開音節（CV）。唇軟口蓋の二重閉鎖音 gb/kp を持つ。語順は SVO。' },
  { id: 'ig', real: 'イボ語', family: 'nigercongo', consonants: C('b t d k g f s z ʃ h m n ɲ ŋ l r j w'), vowels: C('i e a o u ɛ ɔ ɨ'), syllable: 'CV', wordOrder: 'SVO',
    syllables: C('エ ヌ グ オ ニ チャ ア バ オ ウェ リ'), endings: C('ア ウ'),
    place: { town: P('ウム~:の子らの村'), mountain: P('ウグウ・~:丘'), river: P('オシミリ・~:川'), land: P('アラ・~:土地') },
    notes: '2 つの声調とダウンステップ。母音調和。語順は SVO。' },
  { id: 'sw', real: 'スワヒリ語', family: 'nigercongo', consonants: C('p b t d k g f v s z ʃ tʃ h m n ɲ ŋ l r j w θ'), vowels: C('i e a o u'), syllable: 'CV', wordOrder: 'SVO',
    syllables: C('モン バ サ ザン ジ バ ル キ ル ワ タン ガ'), endings: C('ニ ア'),
    place: { town: P('~ニ:の所（場所格）'), fort: P('ンゴメ・~:砦'), port: P('バンダリ・~:港（アラビア語由来）'), spring: P('チェムチェミ・~:泉'), mountain: P('ムリマ・~:山'), river: P('ムト・~:川'), land: P('ンチ・~:国') },
    notes: 'バントゥー系の名詞クラス（接頭辞で一致）。声調は失った。アラビア語の借用が多い。語順は SVO。' },
  { id: 'zu', real: 'ズールー語', family: 'nigercongo', consonants: C('p b t d k g f v s z ʃ h m n ɲ ŋ l ɬ j w ǃ'), vowels: C('i e a o u'), syllable: 'CV', wordOrder: 'SVO',
    syllables: C('ウ ル ン ディ ク ワ ゼ ン ガ トゥ ラ'), endings: C('ニ ア'),
    place: { town: P('クワ~:の所'), mountain: P('インタバ・~:山'), river: P('ウムフラ・~:川'), spring: P('ウムトンボ・~:泉'), land: P('~ゼ:の地') },
    notes: 'コイサン諸語との接触で吸着音（クリック）を取り込んだ。側面摩擦音 /ɬ/。名詞クラス。語順は SVO。' },
  { id: 'ln', real: 'リンガラ語', family: 'nigercongo', consonants: C('p b t d k g f v s z m n ɲ l j w'), vowels: C('i e a o u ɛ ɔ'), syllable: 'CV', wordOrder: 'SVO',
    syllables: C('キ ン シャ サ ン ボ カ ム バ ン ダ カ'), endings: C('ア オ'),
    place: { town: P('ムボカ・~:村'), mountain: P('ンゴンバ・~:山'), river: P('エバレ・~:川'), land: P('ンセ・~:土地') },
    notes: '大河の交易の共通語として広がった。2 つの声調。開音節。語順は SVO。' },
  // ---- オーストロネシア語族
  { id: 'kaw', real: '古ジャワ語（カウィ語）', family: 'austronesian', consonants: C('p b t d k g s h m n ɲ ŋ l r j w'), vowels: C('i e a o u ə'), syllable: 'CVC', wordOrder: 'VOS',
    syllables: C('マ ジャ パ ヒト ク ディ リ シン ガ サ リ'), endings: C('ン ト'),
    place: { town: P('ワヌア・~:集落'), fort: P('クタ・~:城塞（サンスクリット由来）'), holy: P('ティルタ・~:聖なる水'), mountain: P('ウキル・~:山'), river: P('ルワ・~:川'), land: P('ブミ・~:国') },
    notes: 'サンスクリットの借用が多い。焦点（態）の体系。語順は述語が先（VOS・VSO）。' },
  { id: 'ms', real: 'マレー語', family: 'austronesian', consonants: C('p b t d k g s h tʃ m n ɲ ŋ l r j w ʔ'), vowels: C('i e a o u ə'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('マ ラッ カ ペ ナン ジョ ホル ク チン ア サ'), endings: C('ン ク'),
    place: { town: P('カンポン・~:村'), fort: P('コタ・~:城市'), port: P('クアラ・~:河口'), spring: P('マタ・アイル・~:泉（水の目）'), mountain: P('グヌン・~:山'), river: P('スンガイ・~:川'), land: P('タナ・~:国') },
    notes: '声調なし。音節は単純で接辞による語形成。港市の交易の共通語。語順は SVO。' },
  { id: 'haw', real: 'ハワイ語', family: 'austronesian', consonants: C('p k h m n l w ʔ'), vowels: C('i e a o u'), syllable: 'CV', wordOrder: 'VSO',
    syllables: C('カ ラ ニ マ ウ ナ ケ ア ホ ノ ル'), endings: C('ア イ'),
    place: { town: P('ハレ~:家'), port: P('アワ~:港'), mountain: P('マウナ~:山'), river: P('ワイ~:水'), land: P('アイナ~:土地') },
    notes: '子音は 8 つだけで、子音連続も音節末の子音もない（CV）。語順は VSO。' },
  { id: 'mi', real: 'マオリ語', family: 'austronesian', consonants: C('p t k f h m n ŋ r w'), vowels: C('i e a o u'), syllable: 'CV', wordOrder: 'VSO',
    syllables: C('ロ ト ル ア タ ウ ポ ワ カ テ'), endings: C('ア ウ'),
    place: { town: P('カインガ~:村'), fort: P('パ~:要塞化した集落'), port: P('ファンガ~:湾・港'), mountain: P('マウンガ~:山'), river: P('ワイ~:水'), lake: P('ロト~:湖'), land: P('フェヌア~:土地') },
    notes: '子音が少なく開音節。/f/（wh）を持つ。語順は VSO。' },
  { id: 'mg', real: 'マダガスカル語', family: 'austronesian', consonants: C('p b t d k g f v s z ts h m n l r j'), vowels: C('i e a o u'), syllable: 'CV', wordOrder: 'VOS',
    syllables: C('タ ナ ナ リ ヴォ ア ン ツィ ラ ベ マ'), endings: C('ナ ヴ ア'),
    place: { town: P('~タナナ:町'), fort: P('アンボヒ~:丘の上（の要塞化した村）'), river: P('~ウニ:川'), land: P('~タニ:土地') },
    notes: 'ボルネオから渡った言語で、バントゥー語の借用が多い。語末の母音は弱い。語順は VOS。' },
  { id: 'tl', real: 'タガログ語', family: 'austronesian', consonants: C('p b t d k g s h m n ŋ l r j w ʔ'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'VSO',
    syllables: C('マ ニ ラ バ タン ガス ラ グ ナ ブ ラ'), endings: C('ン ス'),
    place: { town: P('バヤン・~:町'), fort: P('クタ・~:砦'), port: P('ダウンガン・~:港'), spring: P('ブカル・~:泉'), mountain: P('ブンドク・~:山'), river: P('イログ・~:川'), land: P('バンサ・~:国') },
    notes: '焦点（態）の体系と挿入辞。声門閉鎖音。語順は VSO。' },
  // ---- ドラヴィダ語族
  { id: 'ota', real: '古タミル語', family: 'dravidian', consonants: C('p t k tʃ m n ɲ ŋ l r j w'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('マ ドゥ ライ カ ン チ ウ ラ イ ヴァン チ'), endings: C('イ ム ン'),
    place: { town: P('~ウール:村・町'), fort: P('~コッタイ:砦'), port: P('~パッティナム:港町'), holy: P('~コイル:寺院'), mountain: P('~マライ:山'), river: P('~アール:川'), land: P('~ナードゥ:国') },
    notes: 'そり舌音が豊か。有声と無声を区別しない（異音）。膠着語。語順は SOV。' },
  { id: 'ta', real: 'タミル語', family: 'dravidian', consonants: C('p t k tʃ m n ɲ ŋ l r j w s ʃ h'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('タン ジャ ヴール ティル チ ラ パッ リ カー ヴェ リ'), endings: C('イ ム ル'),
    place: { town: P('~ウール:町'), fort: P('~コッタイ:砦'), port: P('~パッティナム:港町'), holy: P('~コイル:寺院'), mountain: P('~マライ:山'), lake: P('~クラム:溜め池'), land: P('~ナードゥ:国') },
    notes: 'そり舌の接近音 ழ を持つ。膠着語。語順は SOV。' },
  { id: 'te', real: 'テルグ語', family: 'dravidian', consonants: C('p b t d k g tʃ m n ɲ ŋ s ʃ h l r j w'), vowels: C('i e a o u'), syllable: 'CV', wordOrder: 'SOV',
    syllables: C('ゴル コン ダ ヴィ ジャ ヤ ワー ダ ネ ル ル'), endings: C('ル ア'),
    place: { town: P('~ペタ:市場町 ~パッリ:村'), fort: P('~コンダ:丘の砦'), port: P('~パトナム:港町'), lake: P('~チェルヴ:溜め池'), river: P('~ヴァーグ:川') },
    notes: '語末が母音で終わる（「東洋のイタリア語」と呼ばれる）。膠着語。語順は SOV。' },
  { id: 'kn', real: 'カンナダ語', family: 'dravidian', consonants: C('p b t d k g tʃ m n ɲ ŋ s ʃ h l r j w'), vowels: C('i e a o u'), syllable: 'CV', wordOrder: 'SOV',
    syllables: C('マイ ス ル ハン ピ ベル ガウ ム ダ ヴァ ナ'), endings: C('ル イ'),
    place: { town: P('~ハッリ:村 ~ウル:町'), fort: P('~コテ:砦'), mountain: P('~ベッタ:丘'), lake: P('~ケレ:溜め池') },
    notes: '語末は母音。そり舌音。膠着語。語順は SOV。' },
  { id: 'ml', real: 'マラヤーラム語', family: 'dravidian', consonants: C('p b t d k g tʃ m n ɲ ŋ s ʃ h l r j w'), vowels: C('i e a o u ə'), syllable: 'CV', wordOrder: 'SOV',
    syllables: C('コ ラム ア ラッ プ ラ カン ヌー ル ト リ'), endings: C('ム ル'),
    place: { town: P('~ウール:町'), port: P('~カラ:岸'), river: P('~プラ:川'), mountain: P('~マラ:山'), lake: P('~クラム:池') },
    notes: '鼻音の調音点が 6 つ。サンスクリットの借用が多い。語順は SOV。' },
  // ---- ウラル語族
  { id: 'fi', real: 'フィンランド語', family: 'uralic', consonants: C('p t k s h m n ŋ l r j v'), vowels: C('i e a o u y'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('ハ メ ン リン ナ トゥ ル ク ヴァー サ ユ ヴァ'), endings: C('ラ ア イ'),
    place: { town: P('~ラ:の所'), fort: P('~リンナ:城'), port: P('~サタマ:港'), spring: P('~ラハデ:泉'), river: P('~ヨキ:川'), lake: P('~ヤルヴィ:湖'), mountain: P('~ヴオリ:山'), land: P('~マー:土地') },
    notes: '保守的な音韻（ウラル祖語に近い）のため祖語のモデルにする。母音調和・子音階程交替・長短の対立。語頭強勢。' },
  { id: 'et', real: 'エストニア語', family: 'uralic', consonants: C('p t k s ʃ h m n l r j v'), vowels: C('i e a o u y ɤ'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('タル トゥ パ ル ヌ ヴィ ル ヤン ディ ハー プ'), endings: C('ウ ア'),
    place: { town: P('~ヴェレ:村'), fort: P('~リン:城市'), river: P('~ヨギ:川'), lake: P('~ヤルヴ:湖'), land: P('~マー:土地') },
    notes: '長さが 3 段階。母音調和は失った。語頭強勢。' },
  { id: 'hu', real: 'ハンガリー語', family: 'uralic', consonants: C('p b t d k g f v s z ʃ ts tʃ h m n ɲ l r j'), vowels: C('i e a o u y ɛ ɔ'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ペーチ セ ゲド デブ レ ツェン ジェー ル エゲル ミ シュ'), endings: C('ル ド ツ'),
    place: { town: P('~ファルヴァ:村'), fort: P('~ヴァール:城'), spring: P('~クート:泉'), mountain: P('~ヘジ:山'), river: P('~ヴィーズ:川'), land: P('~オルサーグ:国') },
    notes: '母音調和。語頭強勢。豊かな格（約 18）。語順は話題・焦点で変わる（基本は SOV 的）。' },
  { id: 'se', real: '北サーミ語', family: 'uralic', consonants: C('p b t d k g s ʃ ts tʃ h m n ɲ ŋ l r j v'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('カ ラ シュ ヨ ク グ ウ タ ヴ イ'), endings: C('ク カ'),
    place: { town: P('~シーダ:村（牧民の共同体）'), river: P('~ヨフカ:川'), lake: P('~ヤウリ:湖'), mountain: P('~ヴァーリ:山') },
    notes: '子音階程交替が複雑。トナカイ遊牧と雪の語彙が豊か。' },
  { id: 'krl', real: 'カレリア語', family: 'uralic', consonants: C('p b t d k g s ʃ ts tʃ h m n l r j v'), vowels: C('i e a o u y'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('オ ロ ネ ツ ソ ル タ ヴァ ラ キ'), endings: C('ア イ'),
    place: { town: P('~ラ:の所'), fort: P('~リンナ:城'), river: P('~ヨキ:川'), lake: P('~ヤルヴィ:湖'), land: P('~マー:土地') },
    notes: 'フィンランド語に近いが、ロシア語の影響で /ʃ/ /tʃ/ と有声音を持つ。' },
  // ---- 日琉語族
  { id: 'ojp', real: '上代日本語', family: 'japonic', consonants: C('p b t d k g s z m n j w r'), vowels: C('i e a o u'), syllable: 'CV', wordOrder: 'SOV',
    syllables: C('ヤ マ ト ナ ニ ハ ア ス カ ツ ヒ コ'), endings: C('ノ キ'),
    place: { town: P('~サト:里'), fort: P('~キ:城'), port: P('~ツ:津（港）'), ford: P('~ワタリ:渡り'), spring: P('~イヅミ:泉'), holy: P('~ミヤ:宮'), mountain: P('~ヤマ:山'), river: P('~カハ:川'), land: P('~クニ:国') },
    notes: '開音節（CV）だけ。母音は 8 つだった可能性（上代特殊仮名遣い）。p は後に h に変わる。語順は SOV。' },
  { id: 'ja', real: '日本語', family: 'japonic', consonants: C('p b t d k g s z ʃ ts h m n ɲ r j w'), vowels: C('i e a o ɯ'), syllable: 'CV', wordOrder: 'SOV',
    syllables: C('タ カ ミ ヤ ハ ラ シ マ ナ ゴ ト ヨ'), endings: C('ン ノ'),
    place: { town: P('~マチ:町 ~ムラ:村'), fort: P('~ジョウ:城'), port: P('~ミナト:港'), ford: P('~ワタシ:渡し'), spring: P('~イズミ:泉'), holy: P('~ミヤ:宮'), mountain: P('~ヤマ:山'), river: P('~カワ:川'), land: P('~クニ:国') },
    notes: '高低アクセント。モーラ（拍）の言語。撥音・促音。語順は SOV。' },
  { id: 'ryu', real: '沖縄語（首里方言）', family: 'japonic', consonants: C('p b t d k g s z ʃ ts tʃ h m n r j w ʔ'), vowels: C('i a u'), syllable: 'CV', wordOrder: 'SOV',
    syllables: C('シュ イ ナ ハ ク ミ ウ ラ ソ イ ヤ'), endings: C('ン イ'),
    place: { town: P('~マギリ:間切（地方区分）'), fort: P('~グスク:城'), port: P('~ナートゥ:港'), spring: P('~ガー:湧き水・井泉'), holy: P('~ウタキ:御嶽（聖域）'), mountain: P('~ムイ:森（丘）'), land: P('~クニ:国') },
    notes: '母音は e→i・o→u と高くなり 3 つが中心。声門閉鎖音。語順は SOV。' },
  // ---- 朝鮮語族
  { id: 'okm', real: '中期朝鮮語', family: 'koreanic', consonants: C('p b t k s z m n ŋ l h ts j w'), vowels: C('i e a o u ə ɨ ʌ'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ハン ヤン ケ ソン ピョン ア ム ナ ラ キョン ジュ'), endings: C('ン ル'),
    place: { town: P('~コル:谷の村'), fort: P('~ソン:城'), port: P('~ポ:浦（港）'), ford: P('~ナル:渡し場'), spring: P('~セム:泉'), mountain: P('~メ:山'), river: P('~ガン:江'), land: P('~ナラ:国') },
    notes: '声調（傍点で表記）を持っていた。語頭の子音連続があった。膠着語。語順は SOV。' },
  { id: 'ko', real: '朝鮮語', family: 'koreanic', consonants: C('p t k s h m n ŋ l ts tʃ j w'), vowels: C('i e a o u ɛ ʌ ɯ'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ソ ウル プ サン テ グ チョン ジュ クァン ミョン'), endings: C('ン ル'),
    place: { town: P('~マウル:村'), fort: P('~ソン:城'), port: P('~ポ:浦（港）'), ford: P('~ナル:渡し場'), spring: P('~セム:泉'), mountain: P('~サン:山'), river: P('~ガン:江'), land: P('~ナラ:国') },
    notes: '平音・激音・濃音の 3 系列。音節末の子音は 7 つに中和。膠着語。語順は SOV。' },
  { id: 'jje', real: '済州語', family: 'koreanic', consonants: C('p t k s h m n ŋ l ts tʃ j w'), vowels: C('i e a o u ɛ ʌ ɯ ɔ'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ハル ラ ソ ギ ポ チェ ジュ オ ル ム'), endings: C('ン ム'),
    place: { town: P('~マウル:村'), mountain: P('~オルム:小火山'), port: P('~ポ:浦'), land: P('~ナラ:国') },
    notes: '古い母音 /ɔ/（アレア）を保つ。中期朝鮮語の語彙が残る。語順は SOV。' },
  // ---- ユト・アステカ語族
  { id: 'nci', real: '古典ナワトル語', family: 'utoaztecan', consonants: C('p t k ts tʃ s ʃ m n l j w ʔ ɬ'), vowels: C('i e a o'), syllable: 'CVC', wordOrder: 'VSO',
    syllables: C('テ ノチ ティ トラ ショ チ ミル コ ア テ ペ'), endings: C('トル ン コ'),
    place: { town: P('~トラン:の豊かな所'), fort: P('~テペク:丘の上'), port: P('~アパン:水の上'), spring: P('~アメヤル:泉'), holy: P('テオ~:神の'), mountain: P('~テペトル:山'), lake: P('~アトル:水'), land: P('~トラルパン:土地の上') },
    notes: '側面破擦音 /tɬ/。抱合語（目的語などを動詞に取り込む）。母音の長短。語順は述語が先になりやすい。' },
  { id: 'nhe', real: 'ナワトル語（現代）', family: 'utoaztecan', consonants: C('p t k ts tʃ s ʃ m n l j w ɬ'), vowels: C('i e a o'), syllable: 'CVC', wordOrder: 'SVO',
    syllables: C('ク エ ルナ バ カ トラ ショ コ ヤ ミ'), endings: C('コ ン'),
    place: { town: P('~トラン:の所'), fort: P('~テペク:丘の上'), port: P('~アパン:水の上'), holy: P('テオ~:神の'), mountain: P('~テペトル:山') },
    notes: 'スペイン語の影響で語順は SVO に寄る。抱合は保つ。' },
  { id: 'hop', real: 'ホピ語', family: 'utoaztecan', consonants: C('p t k q ts m n ŋ l r j w ʔ h'), vowels: C('i e a o ɨ y'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('オ ライ ホ テ ヴィ ラ ワル ピ ソン ゴ'), endings: C('ヴィ イ'),
    place: { town: P('~ヴィ:の場所'), spring: P('~ヴァ:水の湧く所'), mountain: P('~トゥカ:台地') },
    notes: '台地の上の村落に住む農耕民の言語。声調の対立（一部の方言）。語順は SOV。' },
  { id: 'ood', real: 'オオダム語', family: 'utoaztecan', consonants: C('p b t d k g s ʃ tʃ h m n ɲ l w j ʔ'), vowels: C('i a o u ɨ'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ト ホ ノ オ ダム ワク ショ ン ク チュ'), endings: C('ン ク'),
    place: { town: P('~ワク:水の溜まる所'), spring: P('~ショーン:（丘の）ふもとの泉'), mountain: P('~ドアグ:山'), river: P('~アキ:川') },
    notes: '砂漠の灌漑農耕民の言語。語順は自由度が高い（基本は SOV）。' },
  // ---- マヤ語族
  { id: 'emy', real: '古典マヤ語（碑文の言語）', family: 'mayan', consonants: C('p b t k ts tʃ s ʃ h m n l j w ʔ'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'VOS',
    syllables: C('パ カル ティ カル ヤシュ チ ラン ム トゥル カ'), endings: C('ル ン'),
    place: { town: P('~カフ:町'), holy: P('~ナフ:神殿の家'), spring: P('~チェン:井戸・洞窟'), mountain: P('~ウィッツ:山'), lake: P('~ハー:水'), land: P('~カブ:土地') },
    notes: '放出音（声門を閉じた破裂音）。能格。語順は VOS。' },
  { id: 'yua', real: 'ユカテコ語', family: 'mayan', consonants: C('p b t k ts tʃ s ʃ h m n l j w ʔ'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'VOS',
    syllables: C('チ チェン イ ツァ ウ シュ マル マ ヤ パン'), endings: C('ン ル'),
    place: { town: P('~カーフ:町'), spring: P('~ツォノット:泉の穴（セノーテ）'), holy: P('~チェン:聖なる井戸'), mountain: P('~ウィッツ:丘'), land: P('~ルウム:土地') },
    notes: '声調（高・低）を持つ。放出音。能格。語順は VOS。' },
  { id: 'quc', real: 'キチェ語', family: 'mayan', consonants: C('p b t k q ts tʃ s ʃ h m n l r j w ʔ'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'VOS',
    syllables: C('ク マル カフ イシム チェ ウ タト ラン'), endings: C('フ ル'),
    place: { town: P('~ティナミト:城市'), mountain: P('~ジュユブ:山'), lake: P('~ジャー:水'), land: P('~ウレウ:土地') },
    notes: '口蓋垂の /q/ と放出音。能格。語順は VOS（話し言葉では SVO も）。' },
  { id: 'tzo', real: 'ツォツィル語', family: 'mayan', consonants: C('p b t k ts tʃ s ʃ h m n l r j w ʔ'), vowels: C('i e a o u'), syllable: 'CVC', wordOrder: 'VOS',
    syllables: C('シナ カン タン チャ ムラ ソッ ツ ヴィ'), endings: C('ン ル'),
    place: { town: P('~ホテル:村'), mountain: P('~ヴィッツ:山'), lake: P('~ヴォ:水'), land: P('~バラミル:世界・土地') },
    notes: '高地の農耕民の言語。放出音。能格。語順は VOS。' },
  // ---- ケチュア語族
  { id: 'qwc', real: '古典ケチュア語', family: 'quechuan', consonants: C('p t k q tʃ s ʃ h m n ɲ l r j w'), vowels: C('i a u'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ク ス コ ビル カ パン パ マ チュ ピ チュ'), endings: C('ク イ'),
    place: { town: P('~マルカ:町・地方'), fort: P('~プカラ:要塞'), spring: P('~プキオ:泉'), holy: P('~ワカ:聖所'), mountain: P('~オルコ:山'), river: P('~マユ:川'), lake: P('~コチャ:湖'), land: P('~スユ:地方・国') },
    notes: '母音は 3 つ。口蓋垂の /q/ の近くで i u が e o に下がる。膠着語。語順は SOV。' },
  { id: 'quz', real: 'クスコ・ケチュア語', family: 'quechuan', consonants: C('p t k q tʃ s h m n ɲ l r j w'), vowels: C('i a u'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ウル バン バ オ リャン タイ タン ボ サク サ'), endings: C('ク イ'),
    place: { town: P('~リャクタ:町'), fort: P('~プカラ:要塞'), spring: P('~プキオ:泉'), holy: P('~ワカ:聖所'), mountain: P('~ウルク:山'), river: P('~マユ:川'), lake: P('~コチャ:湖') },
    notes: 'アイマラ語との接触で、有気音・放出音を取り込んだ。膠着語。語順は SOV。' },
  { id: 'quy', real: 'アヤクーチョ・ケチュア語', family: 'quechuan', consonants: C('p t k q tʃ s h m n ɲ l r j w'), vowels: C('i a u'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ア ヤ ク チョ ワン タ ビル カス ワ マン'), endings: C('ク ン'),
    place: { town: P('~リャクタ:町'), fort: P('~プカラ:要塞'), holy: P('~ワカ:聖所'), mountain: P('~ウルク:山'), river: P('~マユ:川') },
    notes: '有気音・放出音を持たない（クスコと違う）。膠着語。語順は SOV。' },
  { id: 'qu-ec', real: 'キチュワ語（エクアドル）', family: 'quechuan', consonants: C('p t k tʃ s ʃ h m n ɲ l r j w'), vowels: C('i a u'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('キ ト リ オ バン バ オタ バ ロ ハ'), endings: C('ン ク'),
    place: { town: P('~リャクタ:町'), fort: P('~プカラ:要塞'), mountain: P('~ウルク:山'), river: P('~ヤク:水・川'), lake: P('~コチャ:湖') },
    notes: '口蓋垂音 /q/ を失った。北の変種で、他のケチュア語から早く分かれた。語順は SOV。' },
  // ---- カルトヴェリ語族
  { id: 'oge', real: '古典グルジア語', family: 'kartvelian', consonants: C('p b t d k g q s z ʃ ts tʃ x ɣ h m n l r v'), vowels: C('i e a o u'), syllable: 'CCVC', wordOrder: 'SOV',
    syllables: C('ム ツ ヘ タ カル トリ ムツ ヴァ ルダ シ ゴ'), endings: C('ア イ'),
    place: { town: P('~カラキ:城市'), fort: P('~ツィヘ:城塞'), spring: P('~ツカロ:泉'), holy: P('~サクダリ:聖堂'), mountain: P('~ムタ:山'), river: P('~ツカリ:水・川'), land: P('~エティ:の地') },
    notes: '語頭の長い子音連続（mtsvrtneli 等）。放出音。能格と複雑な動詞の一致。語順は SOV。' },
  { id: 'ka', real: 'グルジア語', family: 'kartvelian', consonants: C('p b t d k g q s z ʃ ts tʃ x ɣ h m n l r v'), vowels: C('i e a o u'), syllable: 'CCVC', wordOrder: 'SOV',
    syllables: C('トビ リ シ ク タ イ シ バ トゥ ミ テラ ヴィ'), endings: C('イ ア'),
    place: { town: P('~カラキ:城市'), fort: P('~ツィヘ:城塞'), spring: P('~ツカロ:泉'), mountain: P('~ムタ:山'), river: P('~ツカリ:川'), land: P('~エティ:の地') },
    notes: '子音連続と放出音。地方の名に -eti（〜の地）が付く。語順は SOV（自由度は高い）。' },
  { id: 'xmf', real: 'メグレル語', family: 'kartvelian', consonants: C('p b t d k g q s z ʃ ts tʃ x ɣ h m n l r v ʔ'), vowels: C('i e a o u ə'), syllable: 'CVC', wordOrder: 'SOV',
    syllables: C('ズグ ディ ディ セ ナ キ ア ボ ツ ホ'), endings: C('イ ア'),
    place: { town: P('~ソペリ:村'), fort: P('~チケ:城塞'), river: P('~ツカリ:川'), land: P('~エティ:の地') },
    notes: '声門閉鎖音を持つ。グルジア語より母音が多い。語順は SOV。' },
  { id: 'sva', real: 'スヴァン語', family: 'kartvelian', consonants: C('p b t d k g q s z ʃ ts tʃ x ɣ h m n l r v'), vowels: C('i e a o u y ə'), syllable: 'CCVC', wordOrder: 'SOV',
    syllables: C('メス ティ ア ウシュ グリ ラ ト リ ベ チョ'), endings: C('イ ア'),
    place: { town: P('~ソペル:村'), fort: P('~ムルクヴァム:塔の家'), mountain: P('~ムタ:山'), river: P('~リツ:川'), land: P('~エティ:の地') },
    notes: '高山の孤立した谷で古い特徴を保つ。母音の長短とウムラウト。語順は SOV。' },
];

/** 語族（祖語と姉妹言語の系譜） */
export const MODEL_FAMILIES: ModelFamily[] = [
  { id: 'germanic', real: '印欧語族 ゲルマン語派', proto: 'non', daughters: ['de', 'nl', 'sv', 'is', 'ang'] },
  { id: 'romance', real: '印欧語族 イタリック語派（ロマンス諸語）', proto: 'la', daughters: ['it', 'es', 'fr', 'pt', 'ro'] },
  { id: 'slavic', real: '印欧語族 スラヴ語派', proto: 'cu', daughters: ['ru', 'pl', 'cs', 'sr'] },
  { id: 'indoiranian', real: '印欧語族 インド・イラン語派', proto: 'sa', daughters: ['fa', 'hi', 'bn', 'ps'] },
  { id: 'sinotibetan', real: 'シナ・チベット語族', proto: 'lzh', daughters: ['zh', 'yue', 'bo', 'my'] },
  { id: 'turkic', real: 'テュルク語族（アルタイ系諸語）', proto: 'otk', daughters: ['tr', 'kk', 'uz', 'ky'] },
  { id: 'mongolic', real: 'モンゴル語族（アルタイ系諸語）', proto: 'xng', daughters: ['mn', 'bua', 'xal'] },
  { id: 'tungusic', real: 'ツングース語族（アルタイ系諸語）', proto: 'juc', daughters: ['mnc', 'evn', 'gld'] },
  { id: 'semitic', real: 'アフロアジア語族 セム語派', proto: 'akk', daughters: ['ar', 'he', 'am', 'arc'] },
  { id: 'nigercongo', real: 'ニジェール・コンゴ語族', proto: 'yo', daughters: ['ig', 'sw', 'zu', 'ln'] },
  { id: 'austronesian', real: 'オーストロネシア語族', proto: 'kaw', daughters: ['ms', 'haw', 'mi', 'mg', 'tl'] },
  { id: 'dravidian', real: 'ドラヴィダ語族', proto: 'ota', daughters: ['ta', 'te', 'kn', 'ml'] },
  { id: 'uralic', real: 'ウラル語族', proto: 'fi', daughters: ['et', 'hu', 'se', 'krl'] },
  { id: 'japonic', real: '日琉語族', proto: 'ojp', daughters: ['ja', 'ryu'] },
  { id: 'koreanic', real: '朝鮮語族', proto: 'okm', daughters: ['ko', 'jje'] },
  { id: 'utoaztecan', real: 'ユト・アステカ語族（アメリカ先住民諸語）', proto: 'nci', daughters: ['nhe', 'hop', 'ood'] },
  { id: 'mayan', real: 'マヤ語族（アメリカ先住民諸語）', proto: 'emy', daughters: ['yua', 'quc', 'tzo'] },
  { id: 'quechuan', real: 'ケチュア語族（アメリカ先住民諸語）', proto: 'qwc', daughters: ['quz', 'quy', 'qu-ec'] },
  { id: 'kartvelian', real: 'カルトヴェリ語族', proto: 'oge', daughters: ['ka', 'xmf', 'sva'] },
];

const BY_ID = new Map(LANGUAGE_MODELS.map((m) => [m.id, m]));
const FAMILY_BY_ID = new Map(MODEL_FAMILIES.map((f) => [f.id, f]));

export function modelById(id: string | undefined | null): ModelLanguage | null {
  return (id && BY_ID.get(id)) || null;
}
export function modelFamilyById(id: string): ModelFamily | null {
  return FAMILY_BY_ID.get(id) ?? null;
}

/**
 * 世界の語族に現実の語族を割り当てる順番（歴史用シードで並べ替える）。
 * 地理は根拠にしない（音の響きの割り当て）
 */
export function familyOrder(seed: string): ModelFamily[] {
  return new Rng(`${seed}|language-models`).shuffle([...MODEL_FAMILIES]);
}

/**
 * 民族に当てるモデル言語: 新しい語族の祖なら、まだ使っていない現実の語族の祖語のモデル（尽きたら一巡する）。
 * 分化した民族なら、親の語族の姉妹言語を分化した順に当てる（尽きたら一巡し、同じモデルの別系統になる）
 */
export function assignModel(order: readonly ModelFamily[], familyIndex: number, daughterIndex: number): ModelLanguage {
  const fam = order[((familyIndex % order.length) + order.length) % order.length];
  if (daughterIndex < 0) return BY_ID.get(fam.proto)!;
  return BY_ID.get(fam.daughters[daughterIndex % fam.daughters.length])!;
}

const BAD_START = /^[ンッーャュョァィゥェォ]/;
const pick = <T,>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r.next() * xs.length) % xs.length];

/** モデル言語の音節で語根を作る（音節数 lo〜hi、語末の音を付けることがある） */
export function modelWord(r: Rng, m: ModelLanguage, lo = 2, hi = 3): string {
  const n = r.int(lo, hi);
  let s = '';
  let prev = '';
  for (let i = 0; i < n; i++) {
    let syl = pick(r, m.syllables);
    for (let k = 0; k < 4 && (syl === prev || (i === 0 && BAD_START.test(syl))); k++) syl = pick(r, m.syllables);
    s += syl;
    prev = syl;
  }
  if (m.endings.length && r.next() < 0.35) {
    const e = pick(r, m.endings);
    if (!s.endsWith(e)) s += e;
  }
  s = s.replace(/ンン/g, 'ン').replace(/ッッ/g, 'ッ').replace(/ーー/g, 'ー').replace(/ッ$/, '');
  while (BAD_START.test(s)) s = s.slice(1);
  return s || pick(r, m.syllables).replace(BAD_START, 'ア');
}

/** 語根に地名要素を付ける（「~」の位置に語根） */
export function applyElement(root: string, form: string): string {
  return form.includes('~') ? form.replace('~', root) : root + form;
}

/** 意味に合う地名要素（ない意味なら null） */
export function placeElement(m: ModelLanguage, sense: PlaceSense, r?: Rng): { form: string; gloss: string } | null {
  const xs = m.place[sense];
  if (!xs || !xs.length) return null;
  return r ? pick(r, xs) : xs[0];
}

/** 国名: 語根（ときに「国」の地名要素を付ける） */
export function modelPolityName(r: Rng, m: ModelLanguage): string {
  const root = modelWord(r, m, 2, 3);
  const land = placeElement(m, 'land', r);
  return land && r.next() < 0.3 ? applyElement(root, land.form) : root;
}

/** モデル言語の特徴の一行（表示用） */
export function modelSummary(m: ModelLanguage): string {
  const fam = FAMILY_BY_ID.get(m.family);
  return `モデル: ${m.real}（${fam?.real ?? m.family}）・子音 ${m.consonants.length}・母音 ${m.vowels.length}・音節 ${m.syllable}・語順 ${m.wordOrder}`;
}

/** 地名要素の例の一覧（表示用） */
export function placeElementsText(m: ModelLanguage): string {
  return (Object.keys(m.place) as PlaceSense[])
    .map((k) => `${PLACE_SENSE_NAME[k]}: ${m.place[k]!.map((e) => `${e.form.replace('~', '…')}『${e.gloss}』`).join('・')}`)
    .join(' / ');
}
