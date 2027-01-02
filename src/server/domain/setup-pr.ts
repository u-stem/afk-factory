import { COMMAND_LENGTH_LIMIT } from "@/server/domain/command-rules";
import { codeSpanWithoutImages } from "@/server/domain/markdown-code";
import { flatText, proseText } from "@/server/domain/markdown-prose";
import { PR_SECTIONS } from "@/server/domain/pr-sections";

/**
 * エージェントが返す、PR の文の長さの上限。
 *
 * GitHub の本文は65,536字までである。ファクトリーの節(最大でも約3万字)と、本文と、ファクトリーの記録が、合わせて入るように決める。
 * 上限を超えて返したときは、決まった形で返さなかったものとして扱う(`src/server/infrastructure/agent/pr-text.ts`)。
 * 本文の長さの上限は、実装の PR と共通なので、ここに持たない(`PR_BODY_LIMIT`)。
 */
export const SETUP_PR_LIMITS = {
  title: 256,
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
 * 結果を頼む回は、道具を使わせないので、skill を読み直せない。要点だけは頼む文に持たせる。
 * 同じ文は、初期設定の skill の「PR に添える説明」にもある。検査が、skill にこの文があることを確かめる。
 */
export const PR_NOTE_GUIDANCE = [
  "`reviewPoints` は、人が実際に決めることだけを書きます。",
  "`excluded` は、読み手が入っていると思うはずなのに、入れなかったコマンドだけを、短い理由を1つ付けて書きます。",
  "本文は、足したものを、短く書きます。",
  "`reviewPoints` と `excluded` に書いたことは、本文で繰り返しません。",
] as const;

/**
 * 決まった文に反映する、PR の中身。
 *
 * `addedClaudeMd` は、この PR が `CLAUDE.md` を足した(か変えた)か。`usesDocker` は、設定のコマンドを VM の中で流すか。偽なら、囲いの中で流す。
 */
export type SetupPrFacts = {
  readonly addedClaudeMd: boolean;
  readonly usesDocker: boolean;
};

/**
 * 初期設定の PR の本文に、いつも足す決まった文。短い前置きと、1文ずつの箇条書きである。
 *
 * 箇条書きは、次のことを伝える。
 * - 人が決める点と入れなかった理由は、エージェントの説明で、サーバーは確かめていない
 * - 設定のコマンドは、マージの後、タスクごとに、このマシンの囲いか VM の中で流れる
 * - 足した `CLAUDE.md` は、マージの後に、実装のエージェントが従う指示になる(足したときだけ)
 *
 * @param facts PR の中身。
 * @returns 前置きの行と、箇条書きの行を、改行でつないだ文。空の行は含まない。
 */
export function setupPrNotice({
  addedClaudeMd,
  usesDocker,
}: SetupPrFacts): string {
  const place = usesDocker ? "このマシンの VM の中" : "このマシンの囲いの中";
  return [
    "この PR はエージェントが書いた初期設定です。マージの前に次の点を確認してください。",
    `- 下の「${PR_SECTIONS.yourTurn}」と「入れなかったコマンド」はエージェントの説明で、内容は未確認です。`,
    `- マージするとファクトリーがこの設定のコマンドをタスクごとに${place}で実行します。`,
    ...(addedClaudeMd
      ? [
          "- 追加した `CLAUDE.md` はこのリポジトリで作業するエージェントが従う指示になります。",
        ]
      : []),
  ].join("\n");
}

// エージェントが、決まった形で返さなかったときの、2つの節に入れる文。
const NOT_REPORTED = "エージェントは決まった形で返しませんでした";
// PR の文を書く段が、実行の上限に達して、エージェントに書かせられなかったときの、同じ2つの節に入れる文。
const NOT_ASKED_AT_LIMIT =
  "PR の文を書く段が実行の上限に達したため、エージェントは書いていません";

/**
 * 初期設定の PR で、点の代わりに入れた文かを見分ける。人が決める点ではないので、点の数に入れない(`openPointCount`)。
 *
 * @param text 「あなたがすること」の1項目の文。
 */
export function isMissingSetupNote(text: string): boolean {
  return text === NOT_REPORTED || text === NOT_ASKED_AT_LIMIT;
}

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
 * 決まった文(`setupPrNotice`)と、人が決める点と、入れなかったコマンドと、CI の3つの節を、この順に並べる。
 * CI の節は、呼ぶ側が作ったもの(`ciSection`)をそのまま置く。ファクトリーが GitHub の設定から書く文で、エージェントの文を含まない。
 * エージェントの文(点、理由)は、ふつうの文として置く。`@` の通知、`#12` の参照、リンク、HTML などは、読めなくする(`proseText`)。
 * 入れなかったコマンドは、コードの範囲に入れる。
 * どの行も、決まった文か、`- ` に続く1行である。`proseText` は、行の頭の見出しや引用や番号も読めなくするので、エージェントの文は、前後の行を巻き込まない。
 * 空の文は、点は外し、理由は「理由なし」にする。
 *
 * @param notes エージェントが決まった形で返した値。返さなかったときは undefined。
 * @param ci CI の節(`ciSection`)。
 * @param facts PR の中身。決まった文が、それを伝える。
 * @param limitReached PR の文を書く段が、上限に達したか。`notes` がないとき、2つの節に、決まった形で返さなかったとは書かず、上限に達したと書く。
 * @returns 本文の後に足す、空の行でつないだ文。
 */
export function setupPrSections(
  notes: SetupPrNotes | undefined,
  ci: string,
  facts: SetupPrFacts,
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
              `${codeSpanWithoutImages(command.run, HIDDEN_COMMAND)}: ${reasonText(command.reason)}`,
          );
  return [
    setupPrNotice(facts),
    `#### ${PR_SECTIONS.yourTurn}`,
    bulletsOrNone(points),
    "#### 入れなかったコマンド",
    bulletsOrNone(excluded),
    ci,
  ].join("\n\n");
}

/**
 * 節に入れる、エージェントの文の、記号を整える前の文を並べる。秘密の値の走査に渡す(`flatText`)。
 *
 * コマンドは含まない。記号を整えずに、コードの範囲に入れるため。
 *
 * @param notes エージェントが決まった形で返した値。返さなかったときは undefined。
 * @returns 人が決める点と、コマンドを入れなかった理由。
 */
export function setupNoteSources(notes: SetupPrNotes | undefined): string[] {
  if (notes === undefined) return [];
  return [
    ...notes.reviewPoints,
    ...notes.excluded.map(({ reason }) => reason),
  ].map(flatText);
}

/**
 * 初期設定の PR の本文を作る。ファクトリーの文を先に置き、エージェントの本文を、区切り線の後に置く。
 *
 * エージェントの本文が、閉じていないコードの囲い(` ``` ` や `~~~`)や HTML のブロックを残しても、先に置いたファクトリーの文を巻き込めないようにするため。
 * エージェントの本文に、同じ見出し(`#### あなたがすること`)を書かれても、ファクトリーの節が先に読まれる。
 *
 * @param notes エージェントが決まった形で返した値。返さなかったときは undefined。
 * @param body エージェントが書いた本文。
 * @param ci CI の節(`ciSection`)。
 * @param facts PR の中身(`setupPrNotice`)。
 * @param limitReached PR の文を書く段が、上限に達したか(`setupPrSections`)。
 * @returns PR の本文。この後に、ファクトリーの記録が足される。
 */
export function setupPrBody(
  notes: SetupPrNotes | undefined,
  body: string,
  ci: string,
  facts: SetupPrFacts,
  limitReached = false,
): string {
  return [setupPrSections(notes, ci, facts, limitReached), "---", body].join(
    "\n\n",
  );
}

// 画像への参照だけで、除くと空になるコマンドの代わりに書く、決まった文。
const HIDDEN_COMMAND = "表示できないコマンド";

function reasonText(reason: string): string {
  const text = proseText(reason);
  return text === "" ? "理由なし" : text;
}

function bulletsOrNone(lines: readonly string[]): string {
  return (lines.length === 0 ? ["なし"] : lines)
    .map((line) => `- ${line}`)
    .join("\n");
}
