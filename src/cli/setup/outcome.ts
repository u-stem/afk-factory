/**
 * セットアップの1つの確かめの結果の状態。
 *
 * - `done`: 今回、変えて、整えた
 * - `ok`: すでに整っていた
 * - `needs`: 利用者の手が要る(`--check` では、変えれば整うものも含む)
 * - `skipped`: この環境では対象でない
 */
const OUTCOME_STATES = ["done", "ok", "needs", "skipped"] as const;

type OutcomeState = (typeof OUTCOME_STATES)[number];

/** セットアップの1つの確かめの結果。 */
export type Outcome = {
  readonly state: OutcomeState;
  /** 何がどうなったかの1文。 */
  readonly text: string;
  /** 次の手や、補足の行。1行が1つの事柄である。 */
  readonly next?: readonly string[];
};

/** 結果と途中の行を書く先。 */
export type Reporter = {
  /** 結果を書く。 */
  readonly outcome: (outcome: Outcome) => void;
  /** 結果ではない、途中の1行を書く。 */
  readonly line: (text: string) => void;
};

const LABELS: Readonly<Record<OutcomeState, string>> = {
  done: "完了",
  ok: "済み",
  needs: "要対応",
  skipped: "省略",
};

/**
 * 結果を、書く行にする。
 *
 * 1行目に状態と文を、続く行に次の手や補足を、深く下げて並べる。
 *
 * @param outcome 結果。
 */
export function outcomeLines(outcome: Outcome): string[] {
  return [
    `  [${LABELS[outcome.state]}] ${outcome.text}`,
    ...(outcome.next ?? []).map((line) => `      ${line}`),
  ];
}
