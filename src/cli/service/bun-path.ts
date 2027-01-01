// mise の応答を待つ時間の上限(ミリ秒)。
const TIMEOUT_MS = 10_000;

/**
 * チェックアウトの `mise.toml` が決める Bun の絶対パスを求める。
 *
 * `bin/afktory` が Bun を選ぶのと同じ問い合わせ(`mise -C <root> which bun`)をする。
 * 新しいセッションで動かす。更新を元に戻す間の Ctrl-C で死ぬと、サービスを起こせずに終わるため。
 * CLI を動かしている Bun(`process.execPath`)は使わない。直に呼ばれたときに、別の版を指しうるため。
 *
 * @param root チェックアウトの絶対パス。
 * @param env 環境変数。`mise` を PATH から探すのに使う。
 * @param timeoutMs 待つ時間の上限(ミリ秒)。
 * @returns Bun のパス。mise がないか、失敗したか、答えが空なら undefined。
 */
export async function resolveBun(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
  timeoutMs = TIMEOUT_MS,
): Promise<string | undefined> {
  const clean = Object.fromEntries(
    Object.entries(env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
  try {
    const child = Bun.spawn(["mise", "-C", root, "which", "bun"], {
      env: clean,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: timeoutMs,
      killSignal: "SIGKILL",
      detached: true,
    });
    const [text, code] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    const path = text.trim();
    return code === 0 && path !== "" ? path : undefined;
  } catch {
    // mise がない(PATH にない)ときは、起動の時点で投げられる。
    return undefined;
  }
}
