import { join } from "node:path";

import { z } from "zod";

/** `afkctl` の版。ソースから動かすので、`package.json` の版と、チェックアウトの git のコミットを示す。 */
export type VersionInfo = {
  readonly version: string;
  /** チェックアウトの HEAD の短いコミット。git がないか、リポジトリでなければ undefined。 */
  readonly commit: string | undefined;
};

const PackageJson = z.object({ version: z.string() });

// git が出す短いコミット。16 進の文字だけを受ける。
const COMMIT = /^[0-9a-f]{7,40}$/;

// git の応答を待つ時間の上限(ミリ秒)。
const GIT_TIMEOUT_MS = 2000;

async function readPackageVersion(root: string): Promise<string> {
  try {
    const text = await Bun.file(join(root, "package.json")).text();
    return PackageJson.parse(JSON.parse(text)).version;
  } catch {
    return "unknown";
  }
}

// HEAD の短いコミット。呼んだ場所の git の設定が混ざらないよう、`GIT_` で始まる環境変数は渡さない。
async function readCommit(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | undefined> {
  const clean = Object.fromEntries(
    Object.entries(env).filter(([name]) => !name.startsWith("GIT_")),
  );
  try {
    const child = Bun.spawn(["git", "rev-parse", "--short", "HEAD"], {
      cwd: root,
      env: clean,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: GIT_TIMEOUT_MS,
    });
    const [text, code] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    const commit = text.trim();
    return code === 0 && COMMIT.test(commit) ? commit : undefined;
  } catch {
    // git がない(PATH にない)ときは、起動の時点で投げられる。
    return undefined;
  }
}

/**
 * `afkctl` の版を読む。
 *
 * @param root リポジトリの絶対パス。`package.json` と git のチェックアウトがある場所。
 * @param env 環境変数。git を探すのに使う。
 * @returns 版とコミット。読めなければ、版は `unknown`、コミットは undefined。
 */
export async function readVersion(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<VersionInfo> {
  const [version, commit] = await Promise.all([
    readPackageVersion(root),
    readCommit(root, env),
  ]);
  return { version, commit };
}
