/** `launchctl` を1回動かした結果。 */
export type LaunchctlResult = {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
};

/** `launchctl print` の出力から読めた事実。読めなかった欄は undefined。 */
export type PrintFacts = {
  /** `state` の欄の値。例: `running`、`waiting`。 */
  readonly state: string | undefined;
  /** 動いているプロセスの pid。動いていなければ undefined。 */
  readonly pid: number | undefined;
  /** 動いているか。`state` も `pid` も読めなければ undefined。 */
  readonly running: boolean | undefined;
  /** 最後の終了の欄の値。例: `0`、`1`、`(never exited)`。 */
  readonly lastExit: string | undefined;
  /** 起動した回数(`runs` の欄)。 */
  readonly runs: number | undefined;
};

// サービスの辞書の直下の欄。字下げは、タブ1つか、空白4つまで。入れ子の欄(`environment = {` の中など)は読まない。
const FIELD = /^(?:\t| {1,4})(?!\s)([a-z ]+?) = (.+)$/;

function topFields(text: string): ReadonlyMap<string, string> {
  const fields = new Map<string, string>();
  for (const line of text.split("\n")) {
    const match = FIELD.exec(line.replace(/\r$/, ""));
    const name = match?.[1];
    const value = match?.[2];
    if (name === undefined || value === undefined) continue;
    if (!fields.has(name)) fields.set(name, value.trim());
  }
  return fields;
}

/**
 * `launchctl print gui/<uid>/<label>` の出力から、状態と pid と最後の終了を読む。
 *
 * 出力の書式は、文書にない。変わりうるので、読めない欄は undefined にして、失敗にしない。
 *
 * @param text 標準出力。
 */
export function parsePrint(text: string): PrintFacts {
  const fields = topFields(text);
  const state = fields.get("state");
  const pidText = fields.get("pid");
  const pid =
    pidText !== undefined && /^[0-9]+$/.test(pidText) && Number(pidText) > 0
      ? Number(pidText)
      : undefined;
  const running =
    pid !== undefined || state === "running"
      ? true
      : state === undefined
        ? undefined
        : false;
  const runsText = fields.get("runs");
  return {
    state,
    pid,
    runs:
      runsText !== undefined && /^[0-9]+$/.test(runsText)
        ? Number(runsText)
        : undefined,
    running,
    lastExit: fields.get("last exit code") ?? fields.get("last exit status"),
  };
}

/**
 * `launchctl` の失敗が「そのサービスは見つからない」ことを指すか。
 *
 * 終了コード 113 か、`Could not find service` の文だけを、これとみなす。
 * ドメインがない失敗(`isNoDomain`)は、別の、致命的な失敗である。
 *
 * @param result `launchctl` の結果。
 */
export function isNotLoaded(result: LaunchctlResult): boolean {
  return (
    result.code === 113 ||
    (result.code !== 0 &&
      /Could not find service/i.test(`${result.stderr}${result.stdout}`))
  );
}

/**
 * `launchctl` の失敗が「ログインのセッション(`gui/<uid>` のドメイン)がない」ことを指すか。
 *
 * SSH だけで入っているときなどに起きる。どの操作も、できない。
 *
 * @param result `launchctl` の結果。
 */
export function isNoDomain(result: LaunchctlResult): boolean {
  return (
    result.code === 112 ||
    (result.code !== 0 &&
      /Could not find domain/i.test(`${result.stderr}${result.stdout}`))
  );
}
