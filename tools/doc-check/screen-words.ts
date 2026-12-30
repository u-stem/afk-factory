/**
 * 画面の文と、アプリに出す文書に残った、前の言い方の取り出し。
 *
 * 言葉の選び方は `docs/development/writing.md` の「画面の文言」にある。どのファイルを読むかは `screen-words.medium.test.ts` にある。
 */

/** 画面の文で使わない言い方。 */
type FormerWord = {
  /** 言い方の名前。失敗の報告に出す。 */
  readonly word: string;
  /** 当たる形。別の意味の語には当てない。 */
  readonly pattern: RegExp;
  /** 代わりに書く言葉。 */
  readonly instead: string;
};

/**
 * 画面の文で使わない言い方と、代わりに書く言葉。
 *
 * 正しい使い方にも当たる言い方(「答える」「書き直す」「手元」など)は、入れない。
 */
export const FORMER_WORDS: readonly FormerWord[] = [
  { word: "確かめる", pattern: /確かめ/g, instead: "確認する" },
  {
    word: "足す",
    pattern: /(?<![不補満])足(?:す|し|せ|さ|そ)/g,
    instead: "追加する",
  },
  {
    word: "頼む",
    pattern: /(?<!信)頼(?:む|み|ん|め|ま|も)/g,
    instead: "依頼する",
  },
  { word: "流す", pattern: /流(?:す|し|せ|さ|そ)/g, instead: "実行する" },
  { word: "試し直す", pattern: /試し直/g, instead: "再試行する" },
  {
    word: "もう〜",
    pattern: /もう(?!一|1|少し)/g,
    instead: "すでに（なくても通じるなら消す）",
  },
  { word: "つながる", pattern: /つな(?:が|ぎま)/g, instead: "接続する" },
  { word: "版", pattern: /(?<!出)版/g, instead: "バージョン、コミット" },
  { word: "捨てる", pattern: /捨て/g, instead: "破棄する" },
  { word: "断る", pattern: /断(?:っ|る|ら|り|れ)/g, instead: "拒否する" },
  {
    word: "要る",
    pattern: /要(?:る|り(?:ま|そ)|ら(?:な|ず)|れば)/g,
    instead: "必要です、不要です",
  },
  { word: "落ちる", pattern: /落ち(?!着)/g, instead: "失敗する" },
  { word: "道具", pattern: /道具/g, instead: "ツール" },
  { word: "出番", pattern: /出番/g, instead: "対応が必要" },
  {
    word: "切れている",
    pattern: /(?<!期限が)切れて(?:い|も)/g,
    instead: "無効",
  },
  {
    word: "入と切",
    pattern: /(?<=["'`])[入切](?=["'`])/g,
    instead: "有効、無効",
  },
  { word: "上限に当たる", pattern: /上限に当た/g, instead: "上限に達する" },
  {
    word: "GitHub に書く",
    pattern: /GitHub に書(?:い|か|き|く|け|こ)/g,
    instead: "GitHub に投稿する",
  },
  {
    word: "結ぶ",
    pattern: /結(?:ば|び|ぶ|べ|ぼ|ん)/g,
    instead: "設定する、関連付ける",
  },
  { word: "ひな形", pattern: /ひな形|雛形/g, instead: "テンプレート" },
  {
    word: "画面の見本",
    pattern: /画面の見本/g,
    instead: "画面のモックアップ",
  },
  { word: "見張る", pattern: /見張/g, instead: "監視する" },
  { word: "持ち主", pattern: /持ち主/g, instead: "所有者" },
  { word: "そのほか", pattern: /そのほか/g, instead: "その他" },
  { word: "いま", pattern: /(?<![ぁ-ん])いま(?![すしせだ])/g, instead: "今" },
  { word: "お試しください", pattern: /お試し/g, instead: "試してください" },
  {
    word: "送り仮名の省略",
    pattern: /切替|取消|読込/g,
    instead: "切り替え、取り消し、読み込み",
  },
  { word: "AFK Factory", pattern: /AFK Factory/g, instead: "afktory" },
  { word: "afkctl", pattern: /afkctl/g, instead: "CLI、afktory" },
];

/** 見つけた、前の言い方。 */
type FormerWordUse = {
  readonly word: string;
  readonly instead: string;
  /** 前の言い方を含む文。補間は、書かれたままの形で残る。 */
  readonly text: string;
};
const transpiler = new Bun.Transpiler({ deadCodeElimination: false });

// `at` の位置を含む文を、前後の区切りの手前まで取り出す。
function textAround(text: string, at: number, edge: RegExp): string {
  const before = text.slice(0, at).split(edge).at(-1) ?? "";
  const after = text.slice(at).split(edge, 1).join("");
  return `${before}${after}`.trim();
}

// `edge` は、1つの文と数える範囲の区切り。
function usesIn(text: string, edge: RegExp): FormerWordUse[] {
  return FORMER_WORDS.flatMap(({ word, pattern, instead }) =>
    Array.from(text.matchAll(pattern), (match) => ({
      word,
      instead,
      text: textAround(text, match.index, edge),
    })),
  );
}

/**
 * ソースの文字列に残った、前の言い方を返す。
 *
 * Bun の変換を通すので、コメントは読まない。要素の中で行を分けた文は、1つにつながってから読む。
 * 正規表現の中も読む。
 *
 * @param source ファイルの中身。
 * @param loader ファイルの種類。拡張子と揃える。
 * @returns 見つけた言い方。言い方の表の順に並ぶ。
 */
export function formerWordsIn(
  source: string,
  loader: "ts" | "tsx",
): FormerWordUse[] {
  // 変換した後のコードでは、文字列はどれかの引用符で囲まれる。
  return usesIn(transpiler.transformSync(source, loader), /["'`\n]/);
}

/**
 * Markdown に残った、前の言い方を返す。コードの囲みの中も読む。
 *
 * @param markdown 文書の本文。
 * @returns 見つけた言い方。言い方の表の順に並ぶ。`text` は、当たった行である。
 */
export function formerWordsInMarkdown(markdown: string): FormerWordUse[] {
  return usesIn(markdown, /\n/);
}
