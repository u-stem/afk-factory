import { loadDefaultJapaneseParser } from "budoux";

// モデルの読み込みは1度だけにする。
// 入口は linkedom を読むが、ブラウザ向けのバンドルでは、パッケージの browser の指定で外れる。
const parser = loadDefaultJapaneseParser();

/**
 * 日本語の文を、改行してよい切れ目(文節)で分ける。
 *
 * Safari には `word-break: auto-phrase` がないので、BudouX の日本語のモデルで分ける。
 *
 * @param text 分ける文。
 * @returns 文節の並び。つなげると元の文に戻る。空文字なら空の並び。
 */
export function splitPhrases(text: string): readonly string[] {
  return parser.parse(text);
}

/** 文節の中の部分。`keepTogether` の部分は、途中で改行させない。 */
export type PhrasePart = {
  readonly text: string;
  readonly keepTogether: boolean;
};

/**
 * 途中で改行させない部分(`splitKeptTogether`)を包む要素の class。`Phrases` と Markdown の本文で使う。
 *
 * まるごと次の行へ送り、1行に収まらないほど長いときだけ、中で折り返す(`inline-block`)。
 * 文字は分けずに1つの要素に入れる。要素の境目で分けると、文字の詰め(カーニング)が変わるため。
 * `inline-block` の中には、リンクの下線が伝わらないので、親の下線を引き継ぐ。
 */
export const KEEP_TOGETHER_CLASS = "inline-block [text-decoration:inherit]";

// 空白を含まない並びのうち、ASCII の記号を含むもの。
const SYMBOL_RUN = /\S*[!-/:-@[-`{-~]\S*/gu;

/**
 * 文節を、途中で改行させない並びと、それ以外に分ける。
 *
 * ブラウザは、英数字の並びの中でも `/` や `-` の後で改行する(Unicode の改行の規則)。`keep-all` でも止まらない。
 * 空白を含まない並びのうち、ASCII の記号を含むもの(URL や `owner/name`)を、まるごと途中で改行させない部分にする。
 * 記号のない英数字の並びは、もともと途中で改行されない。
 *
 * @param phrase 分ける文節(`splitPhrases` の1つ)。
 * @returns 部分の並び。つなげると元の文節に戻る。空文字なら空の並び。
 */
export function splitKeptTogether(phrase: string): readonly PhrasePart[] {
  const parts: PhrasePart[] = [];
  const pushLoose = (text: string) => {
    if (text !== "") parts.push({ text, keepTogether: false });
  };
  let rest = 0;
  for (const match of phrase.matchAll(SYMBOL_RUN)) {
    pushLoose(phrase.slice(rest, match.index));
    parts.push({ text: match[0], keepTogether: true });
    rest = match.index + match[0].length;
  }
  pushLoose(phrase.slice(rest));
  return parts;
}
