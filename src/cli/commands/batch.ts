import { advise, type Context, printSuccess } from "@/cli/context";
import { CliError, failure, ReportedFailure } from "@/cli/errors";
import { failureLine, hintText } from "@/cli/lib/message";
import { outliveReader } from "@/cli/lib/stream-errors";
import type { Style } from "@/cli/lib/style";
import { toOneLine } from "@/cli/lib/text";

/** タスク1件の操作の結果。 */
export type Outcome =
  | { readonly kind: "done"; readonly line: string }
  | {
      readonly kind: "rejected";
      /** タスクの名前。複数のタスクを操作したときの、できなかった行の頭に出す。 */
      readonly label: string;
      readonly error: CliError;
    };

// できなかったタスクの行。文と、次の手を1行にして、タスクの名前の後ろに続ける。次の手は、薄く書く。
function rejectedLine(style: Style, label: string, error: CliError): string {
  const hint = toOneLine(error.hint ?? "");
  const message = `${label}: ${toOneLine(error.message)}`;
  const tail = hint === "" ? "" : hintText(style, `（${hint}）`);
  return `${failureLine(style, message)}${tail}\n`;
}

// 途中で止まった失敗に、残りのタスクに手を付けていないことを添える。
function stoppedAt(error: unknown, remaining: number): unknown {
  if (!(error instanceof CliError) || remaining === 0) return error;
  const note = `ここで止めました。残りの${remaining}件には何もしていません。`;
  return new CliError(
    error.message,
    error.exitCode,
    [error.hint, note].filter((line) => line !== undefined).join("\n"),
  );
}

/**
 * 解いたタスクを、順に1件ずつ操作する。
 *
 * 1件ができなくても、残りを続ける。できたタスクは標準出力に、できなかったタスクは標準エラーに、1行ずつ書く。
 * タスクが1つだけなら、できなかった理由を、そのまま失敗として投げる。
 * 出力の読み手が先に閉じても(`afktory hold 3 4 | head -n1`)、残りを続ける。
 * サーバーに届かないなど、操作の外の失敗は、そこで止める。止める前に、できたタスクの次の手を書く。
 *
 * @param context 呼び出しの文脈。
 * @param targets 操作するタスク。
 * @param apply タスク1件の操作。できなかったときは、`rejected` を返す。
 * @param next できたタスクの後に、標準エラーへ薄く添える次の手。できたタスクを受ける。
 * @throws {CliError} できなかったタスクがあったとき。混ざっていれば、件数を書く。すべてできなければ、何も書かず、終了コードだけを 1 にする。
 */
export async function applyAll<T>(
  context: Context,
  targets: readonly T[],
  apply: (target: T) => Promise<Outcome>,
  next?: (done: readonly T[]) => string | undefined,
): Promise<void> {
  outliveReader();
  const done: T[] = [];
  let rejected = 0;
  // できたタスクの次の手を書く。途中で止まったときも、できたタスクの分は書く。戻すコマンドを、失敗の文の前に見せるため。
  const adviseNext = () => {
    const after = done.length === 0 ? undefined : next?.(done);
    if (after !== undefined) advise(context, after);
  };
  for (const [index, target] of targets.entries()) {
    let outcome: Outcome;
    try {
      outcome = await apply(target);
    } catch (error) {
      adviseNext();
      throw stoppedAt(error, targets.length - index - 1);
    }
    if (outcome.kind === "done") {
      done.push(target);
      printSuccess(context, outcome.line);
      continue;
    }
    if (targets.length === 1) throw outcome.error;
    rejected += 1;
    context.io.err(
      rejectedLine(context.errStyle, outcome.label, outcome.error),
    );
  }
  adviseNext();
  if (rejected === 0) return;
  if (done.length === 0) throw new ReportedFailure();
  throw failure(`${targets.length}件のうち${rejected}件ができませんでした。`);
}
