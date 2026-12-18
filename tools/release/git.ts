import type { Commit } from "./bump";
import type { ReleaseGit } from "./plan";

// 1つのコミットを区切る印と、その中の欄を区切る印。コミットの本文に出ない制御文字を使う。
const RECORD_SEPARATOR = "\u001e";
const FIELD_SEPARATOR = "\u001f";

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

// `git log` の1件分。欄は、コミット、親、件名、本文の順。
function toCommit(record: string): Commit {
  const [, parents, subject, body] = record.split(FIELD_SEPARATOR);
  return {
    subject: subject ?? "",
    body: body ?? "",
    isMerge: (parents ?? "").split(" ").filter((id) => id !== "").length > 1,
  };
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
    commitsAfter: async (tag, sha) => {
      const format = ["%H", "%P", "%s", "%b"].join(FIELD_SEPARATOR);
      const text = await run(root, env, [
        "log",
        `--format=${format}${RECORD_SEPARATOR}`,
        `${tag}..${sha}`,
      ]);
      return text
        .split(RECORD_SEPARATOR)
        .map((record) => record.replace(/^\n/, ""))
        .filter((record) => record !== "")
        .map(toCommit);
    },
    tagExists: async (name) => {
      const child = Bun.spawn(
        ["git", "rev-parse", "--verify", "--quiet", `refs/tags/${name}`],
        { cwd: root, env, stdin: "ignore", stdout: "ignore", stderr: "ignore" },
      );
      return (await child.exited) === 0;
    },
  };
}
