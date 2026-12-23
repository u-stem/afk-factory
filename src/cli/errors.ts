/**
 * `afkctl wait` が、待ち終えずに返るときの終了コード。
 *
 * `timeout` は、待つ上限に達した。`deleted` は、待っている間に項目が消された。
 * `stalled` は、PR を確かめられるまで待つ指定(`--for checkable`)で、待っても進まなくなったか、人の出番がある。確認待ちの PR では、人の出番だけでは返らない。
 * 5 は `UNREACHABLE_EXIT_CODE` が使うので、飛ばす。
 * 1 と 2 は、ほかのコマンドと同じ意味のままにする。
 */
export const WAIT_EXIT_CODES = { timeout: 3, deleted: 4, stalled: 6 } as const;

/**
 * サーバーに届かず、何も変わっていないときの終了コード。同じコマンドを、そのままやり直せる。どのコマンドでも同じである。
 *
 * 当てはまるのは、次の2つである。
 * - 接続を拒まれた
 * - 読むだけの要求が、つながらないか、時間内に答えがない
 *
 * 変える要求は、拒まれたのでなければ、サーバーの側で済んでいるかもしれないので 1 にする。
 * 先に変更を送った呼び出しも 1 にする。
 * アクセスキーを断られたときと、想定外の応答のときは、サーバーが答えているので 1 にする。
 */
const UNREACHABLE_EXIT_CODE = 5;

/** 失敗で終えるときの終了コード。 */
type ExitCode =
  | 1
  | 2
  | (typeof WAIT_EXIT_CODES)[keyof typeof WAIT_EXIT_CODES]
  | typeof UNREACHABLE_EXIT_CODE;

/**
 * 利用者に見せて終える失敗。`afkctl` はこの例外を受けて、文と次の手を stderr に出し、終了コードを返す。
 *
 * 終了コード: 1 は実行時の失敗(見つからない、今はできない、入力の誤り)、2 は使い方の誤り。
 * 3 と 4 と 6 は、`afkctl wait` だけが使う(`WAIT_EXIT_CODES`)。5 は、届かず何も変わっていない(`unreachable`)。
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

/**
 * サーバーに届かず、何も変わっていない失敗(終了コード 5)を作る。
 *
 * @param message 何が起きたかの1文。
 * @param hint 次にすることの文。
 */
export function unreachable(message: string, hint: string): CliError {
  return new CliError(message, UNREACHABLE_EXIT_CODE, hint);
}
