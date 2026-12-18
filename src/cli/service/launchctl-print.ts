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
  return {
    state,
    pid,
    running,
    lastExit: fields.get("last exit code") ?? fields.get("last exit status"),
  };
}

/**
 * `launchctl` の失敗が「そのサービスは読み込まれていない」ことを指すか。
 *
 * 終了コードと文は、macOS の版で違う。コード 113 と、文の言い回しの両方で見る。
 *
 * @param result `launchctl` の結果。
 */
export function isNotLoaded(result: LaunchctlResult): boolean {
  if (result.code === 0) return false;
  return (
    result.code === 113 ||
    /could not find|no such process/i.test(`${result.stderr}${result.stdout}`)
  );
}
