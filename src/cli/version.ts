import { join } from "node:path";

import { z } from "zod";

/** `afkctl` の版。ソースから動かすので、`package.json` の版と、チェックアウトの git のコミットを示す。 */
export type VersionInfo = {
  /** `package.json` の版。リリースでは書き換えないので、動いている版の正ではない。 */
  readonly version: string;
  /** チェックアウトの HEAD を指すリリースのタグ(`vX.Y.Z`)。なければ undefined。 */
  readonly tag: string | undefined;
  /** チェックアウトの HEAD の短いコミット。git がないか、リポジトリでなければ undefined。 */
  readonly commit: string | undefined;
};

const PackageJson = z.object({ version: z.string() });

// git が出す短いコミット。16進の文字だけを受ける。
const COMMIT = /^[0-9a-f]{7,40}$/;

// リリースのタグ。`src/server/domain/release-tag.ts` と同じ形(`vX.Y.Z`、先頭に 0 を付けない)。
// 層の規則で、CLI は server の domain を import できないので写している。食い違いは `version-parity.small.test.ts` が見つける。
const RELEASE_TAG = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

/**
 * 名前が、リリースのタグ(`vX.Y.Z`)の形か。
 *
 * 数は、安全な整数に収まるものだけを受ける(server の domain と同じ)。
 */
export function isReleaseTag(name: string): boolean {
  const match = RELEASE_TAG.exec(name);
  return (
    match !== null &&
    match.slice(1).every((digits) => Number.isSafeInteger(Number(digits)))
  );
}

/** git が出す、16進のコミット(短い形も、完全な形も)か。 */
export function isCommit(text: string): boolean {
  return COMMIT.test(text);
}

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

// git の標準出力を返す。失敗(git がない、リポジトリでない、時間切れ)は undefined。
// 呼んだ場所の git の設定が混ざらないよう、`GIT_` で始まる環境変数は渡さない。
async function gitOutput(
  root: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | undefined> {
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
      timeout: GIT_TIMEOUT_MS,
    });
    const [text, code] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    return code === 0 ? text : undefined;
  } catch {
    // git がない(PATH にない)ときは、起動の時点で投げられる。
    return undefined;
  }
}

// HEAD の短いコミット。
async function readCommit(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | undefined> {
  const commit = (
    await gitOutput(root, ["rev-parse", "--short", "HEAD"], env)
  )?.trim();
  return commit !== undefined && isCommit(commit) ? commit : undefined;
}

// HEAD を指すリリースのタグ。複数あれば、版の大きいもの(git の版の並びで先頭)。
async function readTag(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<string | undefined> {
  const text = await gitOutput(
    root,
    ["tag", "--points-at", "HEAD", "--sort=-version:refname"],
    env,
  );
  return text?.split("\n").find(isReleaseTag);
}

// チェックアウトの一番上か。別のリポジトリの中に展開しただけのフォルダは、外のリポジトリの版を、自分の版と読み違えないよう、一番上と見なさない。
// 一番上では、`git rev-parse --is-inside-work-tree --show-cdup` が `true` の後に空行を出す。
async function atTopOfCheckout(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<boolean> {
  return (
    (await gitOutput(
      root,
      ["rev-parse", "--is-inside-work-tree", "--show-cdup"],
      env,
    )) === "true\n\n"
  );
}

/**
 * `afkctl` の版を読む。
 *
 * @param root リポジトリの絶対パス。`package.json` と git のチェックアウトがある場所。
 * @param env 環境変数。git を探すのに使う。
 * @returns 版とタグとコミット。読めなければ、版は `unknown`、タグとコミットは undefined。
 *   フォルダが、チェックアウトの一番上でないときも、タグとコミットは undefined。
 */
export async function readVersion(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<VersionInfo> {
  const [version, top] = await Promise.all([
    readPackageVersion(root),
    atTopOfCheckout(root, env),
  ]);
  if (!top) return { version, tag: undefined, commit: undefined };
  const [tag, commit] = await Promise.all([
    readTag(root, env),
    readCommit(root, env),
  ]);
  return { version, tag, commit };
}
