import { failure } from "@/cli/errors";
import { shellWord } from "@/cli/lib/shell";
import { toOneLine } from "@/cli/lib/text";
import type { ServiceHost, ToolResult } from "@/cli/service/host";
import { highestReleaseTag } from "@/cli/version";

// git の読み出しの待ち時間の上限(ミリ秒)。手元の読み書きだけなので短い。
const GIT_TIMEOUT_MS = 15_000;
// 取得の待ち時間の上限(ミリ秒)。ネットワークを待つ。
const FETCH_TIMEOUT_MS = 90_000;

// チェックアウトを動かす git の待ち時間の上限(ミリ秒)。ファイルを書き換えるので、短い時間で止めない。
// 自分のプロセスグループで動かし、端末の Ctrl-C も受けない。途中で止まると、ファイルだけが書き換わって、HEAD が動かないことがある。
const MOVE: GitOptions = { timeoutMs: 5 * 60_000, killGroup: true };

// 取る枝。`remote.origin.fetch` の設定に関わらず、`origin/main` を更新するため、取り込み先まで書く。
const FETCH_REFSPEC = "+refs/heads/main:refs/remotes/origin/main";

// git が出す完全なコミット(SHA-1 は40桁、SHA-256 は64桁)。
const COMMIT = /^[0-9a-f]{40,64}$/;

/** `Git` の呼び方の指定。 */
type GitOptions = {
  /** 待つ時間の上限(ミリ秒)。 */
  readonly timeoutMs?: number;
  /** 自分のプロセスグループで動かすか。端末の Ctrl-C は届かず、時間切れでは孫まで止める。 */
  readonly killGroup?: boolean;
  /** 標準エラーも受け取るか。 */
  readonly captureStderr?: boolean;
};

/** git の引数を、チェックアウトの中で動かす。起動できないときと、時間内に終わらないときは undefined。 */
export type Git = (
  args: readonly string[],
  options?: GitOptions,
) => Promise<ToolResult | undefined>;

/**
 * チェックアウトの中で git を動かす関数を作る。
 *
 * 作業のフォルダは、`-C` で決める。呼んだシェルの環境は混ぜず、`env` だけを渡す。
 *
 * @param run 道具を動かす関数。
 * @param gitPath git の絶対パス。
 * @param root チェックアウトの絶対パス。
 * @param env git に渡す環境変数のすべて。
 */
export function createGit(
  run: ServiceHost["runTool"],
  gitPath: string,
  root: string,
  env: Readonly<Record<string, string>>,
): Git {
  return (args, options = {}) =>
    run([gitPath, "-C", root, ...args], {
      env,
      timeoutMs: options.timeoutMs ?? GIT_TIMEOUT_MS,
      ...(options.killGroup === true ? { killGroup: true } : {}),
      ...(options.captureStderr === true ? { captureStderr: true } : {}),
    });
}

/** チェックアウトの今の位置。 */
export type Head = {
  /** HEAD の完全なコミット。 */
  readonly commit: string;
  /** HEAD を指すリリースのタグ。なければ undefined。 */
  readonly tag: string | undefined;
  /** 今いるブランチ。HEAD が切り離されていれば undefined。 */
  readonly branch: string | undefined;
};

// 標準出力の1行目の、コミット。終了コードが 0 で、形が合うときだけ。
function commitOf(result: ToolResult | undefined): string | undefined {
  if (result?.code !== 0) return undefined;
  const text = result.stdout.trim();
  return COMMIT.test(text) ? text : undefined;
}

/** `fetchRelease` が取る先と、その認証。 */
export type FetchSource = {
  /** 取る先の URL。GitHub では `https://github.com/<所有者>/<名前>.git`。 */
  readonly url: string;
  /** gh の絶対パス。HTTPS の認証に、gh のログインを使う。 */
  readonly gh: string;
  /** ミリ秒、待つ。取り直す前の間に使う。 */
  readonly sleep: (ms: number) => Promise<void>;
};

// 別の git が同じ参照を更新していて、取得が失敗したときの、標準エラーの文。
// - `cannot lock ref`: 更新の前の値が、ほかの git に変えられた(`is at X but expected Y`)
// - `Unable to create '….lock'`: 参照の鍵を、ほかの git が持っている
// 文は、利用者の言語で訳される。`afktory update` は、git の環境に `LC_ALL=C` を渡して、いつも同じ文にする。
const REF_CLASH = /cannot lock ref|Unable to create '[^']*\.lock'/;

// 取得を、取り直す回数の上限(最初の1回を含む)。
// ほかの git が同じ参照を更新した直後は、更新の前の値を見ていた取得が、先に失敗する。
// 取り直せば、更新した後の値から始めるので、通る。
const FETCH_ATTEMPTS = 3;
// 取り直す前の待ち(ミリ秒)。同じ参照を更新している git が、終わるのを待つ。
const FETCH_RETRY_WAIT_MS = 500;

// 取得の git に付ける設定。利用者の設定には書かず、この1回のコマンドの間だけ効く。
// - `credential.helper` の空の値が、利用者の設定の認証(キーチェーンなど)をすべて外す。次の行で、gh のログインを使う
// - 自動の保守は動かさない。サービスの裏で、残るプロセスを増やさないため
// - 取る先の URL を、同じ URL に書き換える設定を足す。利用者の `url.<ベース>.insteadOf`(`https://github.com/` を SSH に替えるものなど)に、HTTPS を書き換えられないため。
//   git は、いちばん長く一致する書き換えを使う。完全な URL の一致は、ベースだけの一致より長い
// - 認証の問い合わせ(`core.askPass`)は、空にする。ログインに失敗しても、問い合わせの窓を出さないため
// - 参照のロックは、少し待つ。別の git が、同じ参照を更新している間に、すぐ失敗しないため
function fetchArguments(source: FetchSource): string[] {
  return [
    "-c",
    "credential.helper=",
    "-c",
    `credential.helper=!${shellWord(source.gh)} auth git-credential`,
    "-c",
    `url.${source.url}.insteadOf=${source.url}`,
    "-c",
    "core.askPass=",
    "-c",
    "gc.auto=0",
    "-c",
    "maintenance.auto=false",
    "-c",
    "core.filesRefLockTimeout=5000",
    "fetch",
    "--tags",
    source.url,
    FETCH_REFSPEC,
  ];
}

/**
 * `source` から、`main` とタグを取る。作業のフォルダと、ブランチは動かさない。
 *
 * `origin` の設定には頼らず、URL を直に渡す。`origin` が SSH でも、同じ HTTPS で取る。
 * サービスの環境では、SSH の鍵が使えるとは限らないためである。
 * `afktory update` とサーバーの見張りの取得が重なると、一方の参照の更新が、もう一方の読んだ値とずれて失敗する。
 * 標準エラーが、ほかの git との参照の取り合い(`REF_CLASH`)を示すときだけ、短く待って、取り直す。
 * ネットワークとログインの失敗、時間切れ、起動の失敗は、取り直さない。
 *
 * @param git チェックアウトの中で git を動かす関数。
 * @param root チェックアウトの絶対パス。失敗の案内に、手で動かすコマンドとして出す。
 * @param source 取る先と、認証に使う gh と、待つ関数。
 * @throws {CliError} 取れなかったとき。何も変わっていない。
 */
export async function fetchRelease(
  git: Git,
  root: string,
  source: FetchSource,
): Promise<void> {
  const args = fetchArguments(source);
  for (let attempt = 1; ; attempt += 1) {
    const result = await git(args, {
      timeoutMs: FETCH_TIMEOUT_MS,
      captureStderr: true,
    });
    if (result?.code === 0) return;
    // 参照の取り合いのときだけ取り直す。ネットワークとログインの失敗は、待たずに断る。
    if (
      result === undefined ||
      attempt === FETCH_ATTEMPTS ||
      !REF_CLASH.test(result.stderr ?? "")
    ) {
      break;
    }
    await source.sleep(FETCH_RETRY_WAIT_MS);
  }
  // git の標準エラーは捨てているので、理由は、手で動かして見てもらう。
  throw failure(
    "origin から最新のバージョンを取得できませんでした。",
    [
      "ネットワークと gh のログインを確認してください。",
      "  gh auth status",
      "理由は、次のコマンドを手で実行すると、見えます。",
      `  git -C ${shellWord(root)} ${args.map(shellWord).join(" ")}`,
      "チェックアウトとサービスは、変えていません。",
    ].join("\n"),
  );
}

/**
 * `origin` の URL を読む。
 *
 * @throws {CliError} 読めなかったとき。
 */
export async function readOriginUrl(git: Git): Promise<string> {
  const result = await git(["remote", "get-url", "origin"]);
  if (result?.code !== 0 || result.stdout.trim() === "") {
    throw failure(
      "origin の URL を読めませんでした。",
      "チェックアウトに origin があるかを確認してください。",
    );
  }
  return result.stdout.trim();
}

/**
 * チェックアウトにある、すべてのタグの名前。
 *
 * @throws {CliError} 読めなかったとき。
 */
export async function listTags(git: Git): Promise<string[]> {
  const result = await git(["tag", "--list"]);
  if (result?.code !== 0) {
    throw failure("タグの一覧を読めませんでした。");
  }
  return result.stdout.split("\n").filter((name) => name !== "");
}

/**
 * タグが指すコミットの、完全な名前。
 *
 * @param tag リリースのタグ(`vX.Y.Z`)。
 * @returns コミット。タグが指すものを読めなければ undefined。
 */
export async function commitOfTag(
  git: Git,
  tag: string,
): Promise<string | undefined> {
  return commitOf(
    await git([
      "rev-parse",
      "--verify",
      "--quiet",
      `refs/tags/${tag}^{commit}`,
    ]),
  );
}

/**
 * `ancestor` が、`descendant` の祖先(同じコミットを含む)か。
 *
 * @throws {CliError} git が、はい・いいえ以外で終わったとき。
 */
export async function isAncestor(
  git: Git,
  ancestor: string,
  descendant: string,
): Promise<boolean> {
  const result = await git([
    "merge-base",
    "--is-ancestor",
    ancestor,
    descendant,
  ]);
  if (result?.code === 0) return true;
  if (result?.code === 1) return false;
  throw failure(
    "コミットの前後を調べられませんでした。",
    `調べたもの: ${toOneLine(ancestor)} と ${toOneLine(descendant)}`,
  );
}

/**
 * チェックアウトの今の位置を読む。
 *
 * @throws {CliError} HEAD を読めなかったとき。
 */
export async function readHead(git: Git): Promise<Head> {
  const commit = commitOf(await git(["rev-parse", "HEAD"]));
  if (commit === undefined) {
    throw failure("チェックアウトの HEAD を読めませんでした。");
  }
  const tags = await git(["tag", "--points-at", "HEAD"]);
  const branch = await git(["symbolic-ref", "--quiet", "--short", "HEAD"]);
  return {
    commit,
    tag:
      tags?.code === 0 ? highestReleaseTag(tags.stdout.split("\n")) : undefined,
    branch: branch?.code === 0 ? branch.stdout.trim() : undefined,
  };
}

/**
 * 作業のフォルダに、コミットしていない変更と、追跡していないファイルがないか。
 *
 * @param options git の動かし方。省くと、ほかの読み出しと同じにする。
 * @throws {CliError} 状態を読めなかったとき。
 */
export async function isClean(
  git: Git,
  options?: GitOptions,
): Promise<boolean> {
  const result = await git(["status", "--porcelain"], options);
  if (result?.code !== 0) {
    throw failure("チェックアウトの状態を読めませんでした。");
  }
  return result.stdout === "";
}

/**
 * チェックアウトを、`commit` に進める。ブランチにいれば早送りで、切り離されていれば切り離したまま。
 *
 * @param head 進める前の位置。
 * @param commit 進める先の、完全なコミット。
 * @throws {CliError} 進められなかったとき。
 */
export async function advanceTo(
  git: Git,
  head: Head,
  commit: string,
): Promise<void> {
  const result = await git(
    head.branch === undefined
      ? ["checkout", "--quiet", "--detach", commit]
      : ["merge", "--quiet", "--ff-only", commit],
    MOVE,
  );
  if (result?.code !== 0) {
    throw failure("チェックアウトを新しいバージョンに進められませんでした。");
  }
}

/**
 * チェックアウトを、`head` の位置に戻す。作業のフォルダの未コミットの変更は、守る(`reset --keep`)。
 *
 * 戻した後に、HEAD が元のコミットで、作業のフォルダがきれいかを確かめる。
 *
 * @param head 戻す先の位置。
 * @throws {CliError} 戻せなかったとき、戻した後の状態が元と違うとき。
 */
export async function rewindTo(git: Git, head: Head): Promise<void> {
  const result = await git(
    head.branch === undefined
      ? ["checkout", "--quiet", "--detach", head.commit]
      : ["reset", "--quiet", "--keep", head.commit],
    MOVE,
  );
  if (result?.code !== 0) {
    throw failure("チェックアウトを元のバージョンに戻せませんでした。");
  }
  // 途中で止まった操作は、ファイルだけを書き換えて、HEAD を動かさないことがある。戻した後の状態を確かめる。
  // 確かめも、Ctrl-C を受けないように動かす。ここで死ぬと、戻せているのに失敗と読み、サービスを起こさずに終わるため。
  const commit = commitOf(await git(["rev-parse", "HEAD"], MOVE));
  if (commit !== head.commit || !(await isClean(git, MOVE))) {
    throw failure(
      "チェックアウトを元のバージョンに戻した後の状態が、元と違います。",
    );
  }
}

/**
 * `from` から `to` の間に、フォルダの下へ足されたファイルがあるか。
 *
 * @param folder チェックアウトの一番上からの、フォルダのパス。
 * @returns あるか。git が答えなければ undefined。
 */
export async function hasAddedFiles(
  git: Git,
  from: string,
  to: string,
  folder: string,
): Promise<boolean | undefined> {
  const result = await git([
    "diff",
    // 名前の変更と見なされると、足されたファイルが、足したことにならない。似た古いファイルを消して、新しいマイグレーションを足したときも、足したと数える。
    "--no-renames",
    "--name-only",
    "--diff-filter=A",
    from,
    to,
    "--",
    folder,
  ]);
  return result?.code === 0 ? result.stdout.trim() !== "" : undefined;
}
