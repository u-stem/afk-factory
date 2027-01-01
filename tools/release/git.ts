import type { Commit } from "./bump";
import type { ReleaseGit } from "./plan";

/**
 * git の標準出力を返す。失敗は投げる。
 *
 * 失敗を「何もない」と読み違えると、リリースの版が誤って決まるので、読めなかったら必ず止める。
 */
async function run(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
  args: readonly string[],
): Promise<string> {
  const child = Bun.spawn(["git", ...args], {
    cwd: root,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) {
    throw new Error(`git ${args.join(" ")} failed (${code}): ${stderr.trim()}`);
  }
  return stdout;
}

function lines(text: string): readonly string[] {
  return text.split("\n").filter((line) => line !== "");
}

// `git log -z` が1件ごとに出す欄の数。コミット、親、件名、本文の順。
const FIELDS_PER_COMMIT = 4;

// 欄の区切りには NUL を使う。git は、コミットのメッセージに NUL を入れさせないので、本文の中の文字が、欄や件の区切りを偽れない。
// `-z` では、1件の終わりにも NUL が付く。そのため、全体を NUL で分けると、欄が4つずつ並び、最後に空が1つ残る。
export function parseCommits(text: string): readonly Commit[] {
  const fields = text.split("\0");
  fields.pop();
  if (fields.length % FIELDS_PER_COMMIT !== 0) {
    throw new Error("Could not read the output of git log.");
  }
  const commits: Commit[] = [];
  for (let at = 0; at < fields.length; at += FIELDS_PER_COMMIT) {
    commits.push({
      subject: fields[at + 2] ?? "",
      body: fields[at + 3] ?? "",
      isMerge:
        (fields[at + 1] ?? "").split(" ").filter((id) => id !== "").length > 1,
    });
  }
  return commits;
}

/**
 * チェックアウトから、リリースの版を決めるものを読む。
 *
 * @param root チェックアウトの絶対パス。履歴とタグを、すべて取ってあること。
 * @param env git を動かす環境変数。
 */
export function createReleaseGit(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): ReleaseGit {
  return {
    tagsAt: async (sha) =>
      lines(await run(root, env, ["tag", "--points-at", sha])),
    reachableTags: async (sha) =>
      lines(await run(root, env, ["tag", "--merged", sha])),
    commitsAfter: async (tag, sha) =>
      parseCommits(
        await run(root, env, [
          "log",
          "-z",
          "--format=%H%x00%P%x00%s%x00%b",
          `${tag}..${sha}`,
        ]),
      ),
    // 名前の変更は、消したファイルと足したファイルに分ける。使うファイルを、使わない場所へ移したことに気づくため。
    // `-z` は、日本語などの名前を、引用符で囲まずに出す。
    changedFiles: async (tag, sha) =>
      (
        await run(root, env, [
          "diff",
          "-z",
          "--name-only",
          "--no-renames",
          tag,
          sha,
        ])
      )
        .split("\0")
        .filter((path) => path !== ""),
    tagExists: async (name) => {
      const child = Bun.spawn(
        ["git", "rev-parse", "--verify", "--quiet", `refs/tags/${name}`],
        { cwd: root, env, stdin: "ignore", stdout: "ignore", stderr: "ignore" },
      );
      return (await child.exited) === 0;
    },
  };
}
