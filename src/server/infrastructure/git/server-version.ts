import type { ServerVersion } from "@/server/application/ports/server-version";
import { highestReleaseTag } from "@/server/domain/release-tag";

// git の応答を待つ時間の上限(ミリ秒)。起動を、git の遅れで長く止めないため。
const GIT_TIMEOUT_MS = 2000;

// `git rev-parse --is-inside-work-tree --show-cdup` が、作業ツリーの一番上で出す答え。
// 一番上でなければ、2行目に `../` のような、一番上までの道が出る。
const AT_TOP_OF_WORK_TREE = "true\n\n";

// git が出すコミット。小文字の16進で40桁だけを受ける。
const FULL_COMMIT = /^[0-9a-f]{40}$/;

// 標準出力を返す。失敗(git がない、リポジトリでない、時間切れ)は空の文字列。投げない。
// 呼んだ場所の git の設定が混ざらないよう、`GIT_` で始まる環境変数は渡さない。
async function gitOutput(
  root: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  timeoutMs: number,
): Promise<string> {
  const clean = Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith("GIT_")),
  );
  try {
    const child = Bun.spawn(["git", ...args], {
      cwd: root,
      env: clean,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: timeoutMs,
      // 終了の合図(SIGTERM)を無視する git でも、起動を止めたままにしないため。
      killSignal: "SIGKILL",
    });
    const [text, code] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    return code === 0 ? text : "";
  } catch {
    // git が PATH にないときは、起動の時点で投げられる。
    return "";
  }
}

/**
 * サーバーを動かしているチェックアウトの版を読む。
 *
 * HEAD のコミットと、そのコミットを指すリリースのタグ(`vX.Y.Z`)を、git から読む。
 * 読めないもの(git がない、リポジトリでない、時間切れ)は null にし、投げない。
 * フォルダが作業ツリーの一番上でないとき(別のリポジトリの中に展開しただけのとき)も、どちらも null にする。
 * 時間切れの git は、SIGKILL で止める。
 * 作業ツリーに加えた、まだコミットしていない変更は見ない。
 *
 * @param root チェックアウトの絶対パス。
 * @param env 環境変数。git を探すのに使う。`GIT_` で始まるものは、git に渡さない。
 * @param options `timeoutMs` は、git 1回ごとに待つ時間の上限(ミリ秒)。
 * @returns コミットとタグ。
 */
export async function readServerVersion(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
  options: { readonly timeoutMs?: number } = {},
): Promise<ServerVersion> {
  const timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
  const [top, head, tags] = await Promise.all([
    gitOutput(
      root,
      ["rev-parse", "--is-inside-work-tree", "--show-cdup"],
      env,
      timeoutMs,
    ),
    gitOutput(root, ["rev-parse", "HEAD"], env, timeoutMs),
    gitOutput(root, ["tag", "--points-at", "HEAD"], env, timeoutMs),
  ]);
  const commit = head.trim();
  // 別のリポジトリの中に展開しただけのフォルダは、外のリポジトリの版を、自分の版と読み違えないよう、分からないことにする。
  if (top !== AT_TOP_OF_WORK_TREE || !FULL_COMMIT.test(commit)) {
    return { commit: null, tag: null };
  }
  return { commit, tag: highestReleaseTag(tags.split("\n")) };
}
