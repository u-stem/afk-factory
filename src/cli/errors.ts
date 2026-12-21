/**
 * `afkctl wait` が、待ち終えずに返るときの終了コード。
 *
 * `timeout` は、待つ上限に達した。`deleted` は、待っている間に項目が消された。
 * 1 と 2 は、ほかのコマンドと同じ意味のままにする。
 */
export const WAIT_EXIT_CODES = { timeout: 3, deleted: 4 } as const;

/** 失敗で終えるときの終了コード。 */
type ExitCode = 1 | 2 | (typeof WAIT_EXIT_CODES)[keyof typeof WAIT_EXIT_CODES];

/**
 * 利用者に見せて終える失敗。`afkctl` はこの例外を受けて、文と次の手を stderr に出し、終了コードを返す。
 *
 * 終了コード: 1 は実行時の失敗(つながらない、見つからない、入力の誤り)、2 は使い方の誤り。
 * 3 と 4 は、`afkctl wait` だけが使う(`WAIT_EXIT_CODES`)。
 */
export class CliError extends Error {
  readonly exitCode: ExitCode;
  /** 次にすることの文。なければ undefined。複数行でもよい。 */
  readonly hint: string | undefined;

  /**
   * @param message 何が起きたかの1文。
   * @param exitCode 終了コード。
   * @param hint 次にすることの文。
   */
  constructor(message: string, exitCode: ExitCode, hint?: string) {
    super(message);
    this.exitCode = exitCode;
    this.hint = hint;
  }
}

/**
 * 利用者に伝え終えた失敗。`afkctl` は、何も書かずに、終了コード 1 を返す。
 *
 * 複数の項目を順に操作して、できなかった項目をそれぞれ伝えた後に、終了コードだけを 1 にするために使う。
 */
export class ReportedFailure extends CliError {
  constructor() {
    super("", 1);
  }
}

/**
 * 使い方の誤り(終了コード 2)を作る。
 *
 * @param message 何が誤りかの1文。
 * @param hint 正しい使い方など、次にすることの文。
 */
export function usageError(message: string, hint?: string): CliError {
  return new CliError(message, 2, hint);
}

/**
 * 実行時の失敗(終了コード 1)を作る。
 *
 * @param message 何が起きたかの1文。
 * @param hint 次にすることの文。
 */
export function failure(message: string, hint?: string): CliError {
  return new CliError(message, 1, hint);
}
