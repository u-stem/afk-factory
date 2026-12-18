import { COMMAND_LENGTH_LIMIT } from "@/server/domain/command-rules";
import { closeCodeFence, codeSpan } from "@/server/domain/markdown-code";
import { proseText } from "@/server/domain/markdown-prose";

/**
 * エージェントが返す、PR の文の長さの上限。
 *
 * GitHub の本文は65,536字までである。ファクトリーの節(最大でも約3万字)と、本文と、ファクトリーの記録が、合わせて入るように決める。
 * 上限を超えて返したときは、決まった形で返さなかったものとして扱う(`src/server/infrastructure/agent/pr-text.ts`)。
 * 本文だけは、決まった形で返さなかったときの代わりの本文も、この長さに切る(`limitBody`)。
 */
export const SETUP_PR_LIMITS = {
  title: 256,
  body: 16_000,
  reviewPoints: 10,
  point: 300,
  excluded: 15,
  run: COMMAND_LENGTH_LIMIT,
  reason: 200,
} as const;

/**
 * `reviewPoints` と `excluded` と本文の書き方の要点。
 *
 * PR の文を頼む文(`setupPrTextPrompt`)が、そのまま写す。
 * 結果を頼む回は、道具を渡さないので、skill を読み直せない。要点だけは頼む文に持たせる。
 * 同じ文は、初期設定の skill の「PR に添える説明」にもある。検査が、skill にこの文があることを確かめる。
 */
export const PR_NOTE_GUIDANCE = [
  "`reviewPoints` は、人が実際に決めることだけを書きます。",
  "`excluded` は、読み手が入っていると思うはずなのに、入れなかったコマンドだけを、短い理由を1つ付けて書きます。",
  "本文は、足したものと、流した検証の結果を、短く書きます。",
  "`reviewPoints` と `excluded` に書いたことは、本文で繰り返しません。",
] as const;

const BODY_CUT_NOTE = "（本文が長いため、ここで省略しました）";

/**
 * エージェントが書いた本文を、`SETUP_PR_LIMITS.body` の長さに切り、開いたままのコードのフェンスを閉じる。
 *
 * 長さは、UTF-16 の単位で数える。GitHub の上限(65,536字)に収める見積もりが、この数え方だからである。
 * 切る位置がサロゲートペアの途中なら、前半の1単位を落とし、壊れた文字を残さない。
 * 本文の後に、ファクトリーの記録を足すので、フェンスが開いたままだと、記録がコードとして描かれる。切らなかった本文も閉じる。
 * 切ったときは、閉じた後に、省略したと書く。
 * 初期設定の PR と、実装の PR の、エージェントの文を本文に使うときの両方が使う。
 *
 * @param body エージェントが書いた本文。
 * @returns 上限以内なら、フェンスを閉じた本文。超えれば、上限まで切り、フェンスを閉じ、省略の注記を足したもの。
 */
export function limitBody(body: string): string {
  if (body.length <= SETUP_PR_LIMITS.body) return closeCodeFence(body);
  const cut = body.slice(0, SETUP_PR_LIMITS.body);
  const whole = /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
  return `${closeCodeFence(whole)}\n\n${BODY_CUT_NOTE}`;
}

/**
 * 初期設定の PR の本文に、いつも足す決まった文。短い前置きと、1文ずつの箇条書きである。
 *
 * 箇条書きは、次のことを伝える。
 * - 判断が要る点と入れなかった理由は、エージェントの説明で、ファクトリーは確かめていない
 * - 設定のコマンドは、マージの後、作業項目ごとにこのマシンで流れる
 * - 足した `CLAUDE.md` は、マージの後に、実装のエージェントが従う指示になる(足したときだけ)
 *
 * @param addedClaudeMd この PR が `CLAUDE.md` を足した(か変えた)か。
 * @returns 前置きの行と、箇条書きの行を、改行でつないだ文。空の行は含まない。
 */
export function setupPrNotice(addedClaudeMd: boolean): string {
  return [
    "この PR はエージェントが書いた初期設定です。マージの前に次の点を確かめてください。",
    "- 下の「判断が要る点」と「入れなかったコマンド」はエージェントの説明で、ファクトリーは確かめていません。",
    "- マージするとファクトリーがこの設定のコマンドを作業項目ごとにこのマシンで流します。",
    ...(addedClaudeMd
      ? [
          "- 足した `CLAUDE.md` はこのリポジトリで作業するエージェントが従う指示になります。",
        ]
      : []),
  ].join("\n");
}

// エージェントが、決まった形で返さなかったときの、2つの節に入れる文。
const NOT_REPORTED = "エージェントは決まった形で返しませんでした";
// PR の文を書く段が、実行の上限に達して、エージェントに書かせられなかったときの、同じ2つの節に入れる文。
const NOT_ASKED_AT_LIMIT =
  "PR の文を書く段が実行の上限に達したため、エージェントは書いていません";

/** エージェントが挙げた、人に判断してほしい点と、入れなかったコマンド。 */
type SetupPrNotes = {
  readonly reviewPoints: readonly string[];
  readonly excluded: readonly {
    readonly run: string;
    readonly reason: string;
  }[];
};

/**
 * 初期設定の PR の本文に足す節を作る。
 *
 * 決まった文(`setupPrNotice`)と、判断が要る点と、入れなかったコマンドと、CI の3つの節を、この順に並べる。
 * CI の節は、呼ぶ側が作ったもの(`ciSection`)をそのまま置く。ファクトリーが GitHub の設定から書く文で、エージェントの文を含まない。
 * エージェントの文(点、理由)は、ふつうの文として置く。`@` の通知、`#12` の参照、リンク、HTML などは、読めなくする(`proseText`)。
 * 入れなかったコマンドは、コードの範囲に入れる。
 * どの行も、決まった文か、`- ` に続く1行である。`proseText` は、行の頭の見出しや引用や番号も読めなくするので、エージェントの文は、前後の行を巻き込まない。
 * 空の文は、点は外し、理由は「理由なし」にする。
 *
 * @param notes エージェントが決まった形で返した値。返さなかったときは undefined。
 * @param ci CI の節(`ciSection`)。
 * @param addedClaudeMd この PR が `CLAUDE.md` を足したか。足したときだけ、決まった文が、それを伝える。
 * @param limitReached PR の文を書く段が、上限に達したか。`notes` がないとき、2つの節に、決まった形で返さなかったとは書かず、上限に達したと書く。
 * @returns 本文の後に足す、空の行でつないだ文。
 */
export function setupPrSections(
  notes: SetupPrNotes | undefined,
  ci: string,
  addedClaudeMd: boolean,
  limitReached = false,
): string {
  const missing = limitReached ? NOT_ASKED_AT_LIMIT : NOT_REPORTED;
  const points =
    notes === undefined
      ? [missing]
      : notes.reviewPoints.map(proseText).filter((point) => point !== "");
  const excluded =
    notes === undefined
      ? [missing]
      : notes.excluded
          .filter((command) => command.run.trim() !== "")
          .map(
            (command) =>
              `${codeSpan(command.run)}: ${reasonText(command.reason)}`,
          );
  return [
    setupPrNotice(addedClaudeMd),
    "#### 判断が要る点",
    bulletsOrNone(points),
    "#### 入れなかったコマンド",
    bulletsOrNone(excluded),
    ci,
  ].join("\n\n");
}

/**
 * 初期設定の PR の本文を作る。ファクトリーの文を先に置き、エージェントの本文を、区切り線の後に置く。
 *
 * エージェントの本文が、閉じていないコードの囲い(` ``` ` や `~~~`)や HTML のブロックを残しても、先に置いたファクトリーの文を巻き込めないようにするため。
 * エージェントの本文に、同じ見出し(`#### 判断が要る点`)を書かれても、ファクトリーの節が先に読まれる。
 *
 * @param notes エージェントが決まった形で返した値。返さなかったときは undefined。
 * @param body エージェントが書いた本文。
 * @param ci CI の節(`ciSection`)。
 * @param addedClaudeMd この PR が `CLAUDE.md` を足したか。
 * @param limitReached PR の文を書く段が、上限に達したか(`setupPrSections`)。
 * @returns PR の本文。この後に、ファクトリーの記録が足される。
 */
export function setupPrBody(
  notes: SetupPrNotes | undefined,
  body: string,
  ci: string,
  addedClaudeMd: boolean,
  limitReached = false,
): string {
  return [
    setupPrSections(notes, ci, addedClaudeMd, limitReached),
    "---",
    body,
  ].join("\n\n");
}

function reasonText(reason: string): string {
  const text = proseText(reason);
  return text === "" ? "理由なし" : text;
}

function bulletsOrNone(lines: readonly string[]): string {
  return (lines.length === 0 ? ["なし"] : lines)
    .map((line) => `- ${line}`)
    .join("\n");
}
