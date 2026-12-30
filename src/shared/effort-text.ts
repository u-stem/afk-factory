import { modelsText } from "@/shared/model-text";

/** effort の前に書く、見出し。設定の行の名前と同じ。 */
const EFFORT_LABEL = "effort";

/** 起動の、頼んだ effort と、実際に使われた effort の組。 */
type Effort = {
  readonly requested: string | null;
  readonly actual: string | null;
  readonly pending: boolean;
};

/**
 * 実行の起動で動いたモデルと、実際に使われた effort を、画面と `afktory show` が同じ1文で出す(`モデル claude-opus-5-6 · effort medium（指定なし）`)。
 *
 * 実際の値が分からないときは、推測せず、頼んだ値と、分からない理由(起動中か、記録なし)を書く。
 *
 * @param run 実行の、動いたモデル(`models`)、モデルの食い違いの有無(`modelMismatch`)、起動した順の effort の組(`efforts`)。
 * @returns モデルと effort を「·」でつないだ文。片方がなければ、ある方だけ。起動の記録がなく、どちらもなければ undefined。
 */
export function modelAndEffortText(run: {
  readonly models: readonly string[];
  readonly modelMismatch: boolean;
  readonly efforts: readonly Effort[];
}): string | undefined {
  const parts = [
    ...(run.models.length === 0
      ? []
      : [modelsText(run.models, run.modelMismatch)]),
    ...(run.efforts.length === 0 ? [] : [effortsText(run.efforts)]),
  ];
  return parts.length === 0 ? undefined : parts.join(" · ");
}

// 頼んだ値ごとに、使われた値を並べる。
// 頼んだ値が途中で変わった実行では、どの値がどの頼みの分かを取り違えないよう、頼みどおりの値にも、頼んだ値を添える。
function effortsText(efforts: readonly Effort[]): string {
  const requests = [...new Set(efforts.map(({ requested }) => requested))];
  const texts = requests.map((requested) =>
    requestText(
      requested,
      efforts.filter((effort) => effort.requested === requested),
      requests.length > 1,
    ),
  );
  return `${EFFORT_LABEL} ${texts.join("、")}`;
}

// 同じ値を頼んだ起動の分の文。
function requestText(
  requested: string | null,
  efforts: readonly Effort[],
  several: boolean,
): string {
  const actuals = efforts.flatMap(({ actual }) =>
    actual === null ? [] : [actual],
  );
  if (actuals.length === 0) {
    return unknownText(
      requested,
      efforts.some(({ pending }) => pending),
    );
  }
  const names = actuals.join("、");
  if (requested === null) return `${names}（指定なし）`;
  const asRequested = actuals.every((actual) => actual === requested);
  return asRequested && !several ? names : `${names}（指定は ${requested}）`;
}

// 実際の値が分からない分の文。起動中の値は後で分かるので、記録なしとは書き分ける。
function unknownText(requested: string | null, pending: boolean): string {
  if (requested === null) return pending ? "指定なし（起動中）" : "指定なし";
  return pending
    ? `${requested}（指定した値。起動中）`
    : `${requested}（指定した値。実際の値の記録なし）`;
}
