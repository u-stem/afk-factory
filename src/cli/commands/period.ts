import { type OptionSpec, type ParsedArgs, stringOption } from "@/cli/command";
import { usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const DAY_HINT = "暦にある日付を YYYY-MM-DD の形で書いてください（日本時間）。";

/** 期間の始まりを指す `--since`。期間を取るコマンドが、同じ説明で持つ。 */
export const SINCE_OPTION: OptionSpec = {
  type: "string",
  value: "日付",
  description: "この日から数える（日本時間、YYYY-MM-DD）。省くと最初から",
};

/** 期間の終わりを指す `--until`。 */
export const UNTIL_OPTION: OptionSpec = {
  type: "string",
  value: "日付",
  description: "この日の終わりまで数える（日本時間）。省くと今まで",
};

/** 日付で絞った期間。省いた側は undefined で、端を置かない。 */
export type Period = {
  readonly since: string | undefined;
  readonly until: string | undefined;
};

// 日付の指定を確かめる。サーバーが断る日付は、サーバーを呼ぶ前に、使い方の誤りにする。
// 暦にない日付は、`Date.UTC` が繰り上げるので、書き戻して同じ日付かで見分ける。
function checkDay(
  option: string,
  text: string | undefined,
): string | undefined {
  if (text === undefined) return undefined;
  const valid =
    DAY.test(text) &&
    new Date(
      Date.UTC(
        Number(text.slice(0, 4)),
        Number(text.slice(5, 7)) - 1,
        Number(text.slice(8, 10)),
      ),
    )
      .toISOString()
      .slice(0, 10) === text;
  if (!valid) {
    throw usageError(`${option} を読めません: ${excerpt(text)}`, DAY_HINT);
  }
  return text;
}

/**
 * `--since` と `--until` から、期間を読む。
 *
 * @param args 解釈した引数。
 * @returns 暦にある日付だけの期間。
 * @throws 日付を読めないか、始まりが終わりより後のときは、使い方の誤り(終了コード 2)。
 */
export function readPeriod(args: ParsedArgs): Period {
  const period = {
    since: checkDay("--since", stringOption(args, "since")),
    until: checkDay("--until", stringOption(args, "until")),
  };
  // 形が合う日付は、文字列のまま日の順に比べられる。
  if (
    period.since !== undefined &&
    period.until !== undefined &&
    period.since > period.until
  ) {
    throw usageError("--since は --until より後にできません。");
  }
  return period;
}
