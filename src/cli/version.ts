import { join } from "node:path";

import { z } from "zod";

/** `afkctl` の版。ソースから動かすので、チェックアウトの git のタグとコミットと、`package.json` の版を持つ。 */
export type VersionInfo = {
  /**
   * `package.json` の版。リリースでは書き換えないので、動いている版の正ではない。
   * git のチェックアウトを読めないときにだけ、画面に出す(`afkctl version`)。
   */
  readonly version: string;
  /** チェックアウトの HEAD を指すリリースのタグ(`vX.Y.Z`)。なければ undefined。 */
  readonly tag: string | undefined;
  /**
   * チェックアウトの HEAD の、40桁のコミット。git がないか、リポジトリでなければ undefined。
   * 出すときは、画面と同じ桁に切る(`shortCommit`)。git の `--short` は、リポジトリの大きさで桁を変えるため。
   */
  readonly commit: string | undefined;
};

const PackageJson = z.object({ version: z.string() });

// git のコミット。16進の文字だけを、短く切ったもの(7桁)から40桁まで受ける。
const COMMIT = /^[0-9a-f]{7,40}$/;

// タグの3つの数(major、minor、patch)。
type Numbers = readonly [number, number, number];

// リリースのタグ。`src/server/domain/release-tag.ts` と同じ形(`vX.Y.Z`、先頭に 0 を付けない)。
// 層の規則で、CLI は server の domain を import できないので写している。食い違いは `version-parity.small.test.ts` が見つける。
const RELEASE_TAG = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

// タグの名前から、major、minor、patch の3つの数を読む。形が合わないか、数が安全な整数に収まらなければ undefined。
function releaseNumbers(name: string): Numbers | undefined {
  const match = RELEASE_TAG.exec(name);
  if (match === null) return undefined;
  const numbers = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ] as const;
  return numbers.every(Number.isSafeInteger) ? numbers : undefined;
}

/**
 * 名前が、リリースのタグ(`vX.Y.Z`)の形か。
 *
 * 数は、安全な整数に収まるものだけを受ける(server の domain と同じ)。
 */
export function isReleaseTag(name: string): boolean {
  return releaseNumbers(name) !== undefined;
}

/**
 * 名前の中から、版がいちばん大きいリリースのタグを選ぶ。
 *
 * 文字の並びではなく、数の大きさで比べる(server の domain の `highestReleaseTag` と同じ)。
 *
 * @param names タグの名前。リリースのタグでないものは、無視する。
 * @returns いちばん新しいリリースのタグ。1つもなければ undefined。
 */
export function highestReleaseTag(
  names: readonly string[],
): string | undefined {
  let best: { readonly name: string; readonly numbers: Numbers } | undefined;
  for (const name of names) {
    const numbers = releaseNumbers(name);
    if (numbers === undefined) continue;
    if (best === undefined || isLater(numbers, best.numbers)) {
      best = { name, numbers };
    }
  }
  return best?.name;
}

// major、minor、patch の順に比べて、a が後か。
function isLater(a: Numbers, b: Numbers): boolean {
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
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
  timeoutMs: number,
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
      timeout: timeoutMs,
      // 終了の合図(SIGTERM)を無視する git でも、`afkctl` を止めたままにしないため。
      killSignal: "SIGKILL",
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

// git を動かして、標準出力を返す。失敗は undefined。
type Git = (args: readonly string[]) => Promise<string | undefined>;

// HEAD の40桁のコミット。
async function readCommit(git: Git): Promise<string | undefined> {
  const commit = (await git(["rev-parse", "HEAD"]))?.trim();
  return isCommit(commit ?? "") ? commit : undefined;
}

// HEAD を指すリリースのタグ。複数あれば、版の大きいもの。
async function readTag(git: Git): Promise<string | undefined> {
  const text = await git(["tag", "--points-at", "HEAD"]);
  return highestReleaseTag((text ?? "").split("\n"));
}

// チェックアウトの一番上か。別のリポジトリの中に展開しただけのフォルダは、外のリポジトリの版を、自分の版と読み違えないよう、一番上と見なさない。
// 一番上では、`git rev-parse --is-inside-work-tree --show-cdup` が `true` の後に空行を出す。
async function atTopOfCheckout(git: Git): Promise<boolean> {
  return (
    (await git(["rev-parse", "--is-inside-work-tree", "--show-cdup"])) ===
    "true\n\n"
  );
}

/**
 * `afkctl` の版を読む。
 *
 * @param root リポジトリの絶対パス。`package.json` と git のチェックアウトがある場所。
 * @param env 環境変数。git を探すのに使う。
 * @param options `timeoutMs` は、git 1回ごとに待つ時間の上限(ミリ秒)。
 * @returns 版とタグとコミット。読めなければ、版は `unknown`、タグとコミットは undefined。
 *   フォルダが、チェックアウトの一番上でないときも、タグとコミットは undefined。
 */
export async function readVersion(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
  options: { readonly timeoutMs?: number } = {},
): Promise<VersionInfo> {
  const timeoutMs = options.timeoutMs ?? GIT_TIMEOUT_MS;
  const git: Git = (args) => gitOutput(root, args, env, timeoutMs);
  const [version, top] = await Promise.all([
    readPackageVersion(root),
    atTopOfCheckout(git),
  ]);
  if (!top) return { version, tag: undefined, commit: undefined };
  const [tag, commit] = await Promise.all([readTag(git), readCommit(git)]);
  return { version, tag, commit };
}
