/**
 * チェックアウトの `mise.toml` が決める Betterleaks の絶対パスを求める。
 *
 * PATH からは探さない。常駐するサービスの PATH は、入れたときのもので、後から足した道具のフォルダを含まない。
 * mise の shims は、走査の作業のフォルダでは版を決められず、PATH の先にある別の版を動かす。
 * 版が違うと、引数の意味も変わる。
 *
 * @param root チェックアウトの絶対パス。
 * @param env `mise` を PATH から探すのに使う環境変数。
 * @param timeoutMs mise の答えを諦めるまでのミリ秒。
 * @returns Betterleaks のパス。mise が答えなければ、PATH から探すための名前。版は `available` が確かめる。
 */
export function resolveBetterleaks(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
  timeoutMs: number,
): string {
  try {
    const found = Bun.spawnSync(["mise", "-C", root, "which", "betterleaks"], {
      env: { ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: timeoutMs,
      killSignal: "SIGKILL",
    });
    const path = found.stdout.toString().trim();
    if (found.exitCode === 0 && path !== "") return path;
  } catch {
    // mise が PATH にないときは、起動の時点で投げられる。
  }
  return "betterleaks";
}
