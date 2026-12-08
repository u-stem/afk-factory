import { codeSpan } from "@/server/domain/markdown-code";

/**
 * 初期設定の PR の本文に、いつも足す決まった文。2文である。
 *
 * 判断が要る点と入れなかった理由は、エージェントの説明で、ファクトリーは確かめていない。
 * 設定のコマンドは、マージの後、人のいない間に、作業項目ごとに流れる。
 * 足した `CLAUDE.md` は、マージの後に、実装のエージェントが従う指示になる。
 */
export const SETUP_PR_NOTICE =
  "入れなかった理由と判断が要る点は、エージェントの説明で、ファクトリーは確かめておらず、マージすると、ファクトリーがこの設定のコマンドを、作業項目ごとにこのマシンで流します。足した `CLAUDE.md` は、これから作業するエージェントが従う指示になります。";

// エージェントが、決まった形で返さなかったときの、2つの節に入れる文。
const NOT_REPORTED = "エージェントは、決まった形で返しませんでした";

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
 * 決まった文(`SETUP_PR_NOTICE`)と、判断が要る点と、入れなかったコマンドと、CI の3つの節を、この順に並べる。
 * CI の節は、呼ぶ側が作ったもの(`ciSection`)をそのまま置く。ファクトリーが GitHub の設定から書く文で、エージェントの文を含まない。
 * エージェントの文(点、コマンド、理由)は、すべてコードの範囲に入れる。`@` の通知と `#12` の参照が効かず、HTML としても読まれないため。
 * どの行も、決まった文か、`- ` に続く決まった文かコードの範囲で始まる。行の頭にエージェントの文が来ないので、開いたままのコメントや折りたたみは残らない。
 * 空の文は、コードの範囲にできないので、点は外し、理由は「理由なし」にする。
 *
 * @param notes エージェントが決まった形で返した値。返さなかったときは undefined。
 * @param ci CI の節(`ciSection`)。
 * @returns 本文の後に足す、空の行でつないだ文。
 */
export function setupPrSections(
  notes: SetupPrNotes | undefined,
  ci: string,
): string {
  const points =
    notes === undefined
      ? [NOT_REPORTED]
      : notes.reviewPoints.filter((point) => point.trim() !== "").map(codeSpan);
  const excluded =
    notes === undefined
      ? [NOT_REPORTED]
      : notes.excluded
          .filter((command) => command.run.trim() !== "")
          .map(
            (command) =>
              `${codeSpan(command.run)}: ${reasonText(command.reason)}`,
          );
  return [
    SETUP_PR_NOTICE,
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
 * @returns PR の本文。この後に、ファクトリーの記録が足される。
 */
export function setupPrBody(
  notes: SetupPrNotes | undefined,
  body: string,
  ci: string,
): string {
  return [setupPrSections(notes, ci), "---", body].join("\n\n");
}

function reasonText(reason: string): string {
  return reason.trim() === "" ? "理由なし" : codeSpan(reason);
}

function bulletsOrNone(lines: readonly string[]): string {
  return (lines.length === 0 ? ["なし"] : lines)
    .map((line) => `- ${line}`)
    .join("\n");
}
