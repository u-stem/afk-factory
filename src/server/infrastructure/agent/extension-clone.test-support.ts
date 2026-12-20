import { afterEach, beforeEach } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import type { GitWorkspace } from "@/server/application/ports/git-workspace";
import { cloneDir } from "@/server/infrastructure/git/clone-path";
import { createGitWorkspace } from "@/server/infrastructure/git/git-workspace";
import {
  commitIndex,
  runTestGit,
  type Snapshots,
  testGitEnv,
  useSnapshots,
} from "@/server/infrastructure/git/test-git.test-support";

// 拡張を本物の git の複製から読む試験が共有する、作業の場所と複製を作る道具。
// 読み手は、複製の中のコミットを SHA で読むだけで、origin とは話さない。
// そこで、コミットは複製に直に足す。origin から取り込む `sync` は、`git-workspace-sync.medium.test.ts` が確かめる。
// `let` の値は、ES モジュールの生きた束縛なので、読み込む側から、そのつどの値が見える。

// テストの上限。git はすぐ終わるが、負荷の高い CI でも間に合う長さにする。
const TIMEOUT_MS = 10_000;

export let folder: string;
export let seed: string;
export let git: GitWorkspace;
let home: string;
let origin: string;
let repos: string;
let clones: Snapshots<true>;

/**
 * 試験のたびに、使い捨ての作業の場所を作り、終わったら消す。試験のファイルが、先頭で1回呼ぶ。
 */
export function useScratch(): void {
  clones = useSnapshots<true>();

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "extension-clone-"));
    home = join(folder, "home");
    origin = join(folder, "origin.git");
    seed = join(folder, "seed");
    repos = join(folder, "repos");
    mkdirSync(home);
    mkdirSync(seed);
    git = createGitWorkspace({
      reposDir: repos,
      env: { PATH: process.env.PATH ?? "", HOME: home },
      timeoutMs: TIMEOUT_MS,
      cloneUrl: () => pathToFileURL(origin).href,
    });
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });
}

// テストの準備のために git を動かし、標準出力を返す。失敗したら、テストを止める。
function gitOk(
  args: readonly string[],
  env: Readonly<Record<string, string>> = {},
): string {
  return runTestGit(args, {
    cwd: folder,
    env: { ...testGitEnv(home), ...env },
  });
}

// `fullName` の複製を、空のコミットが1つある origin から、ファクトリーの `sync` で作る。2回目からは写しで済ませる。
async function ensureClone(fullName: string): Promise<string> {
  const clone = cloneDir(repos, fullName);
  if (existsSync(clone)) return clone;
  if (clones.restore(fullName, folder) !== undefined) return clone;
  gitOk(["init", "--quiet", "--bare", "--initial-branch=trunk", origin]);
  const at = `--git-dir=${origin}`;
  const tree = gitOk([at, "write-tree"]).trim();
  const base = gitOk([at, "commit-tree", tree, "-m", "base"]).trim();
  gitOk([at, "update-ref", "refs/heads/trunk", base]);
  const synced = await git.sync(fullName);
  if (!synced.ok) throw new Error(synced.detail);
  rmSync(origin, { recursive: true, force: true });
  clones.take(fullName, folder, [join("repos", `${fullName}.git`)], true);
  return clone;
}

/**
 * `files` を作業のフォルダに書き、その中身の全部を、複製の1つのコミットにして足す。
 *
 * 作業のフォルダは、複製どうしで共有する。前のコミットのファイルも、次のコミットに入る。
 *
 * @param files パスから中身への対応。
 * @param extra `fullName` は足す先の複製の名前(なければ複製から作る)。省くと `acme/blog`。
 *   `links` はパスから指す先への対応で、シンボリックリンクとして入れる。
 *   `gitlinks` はパスからサブモジュールのコミットへの対応。中身は、複製から `cat-file` で読めない。
 *   `blobs` は、作業のフォルダを通さずに索引へ直に足すファイル。大文字と小文字を区別しないファイルシステムでも、綴りだけが違う名前を並べて置ける。
 *   `allowEmpty` は、前のコミットから変更がなくてもコミットする。省くと、変更がなければ例外を投げる。
 * @returns 足したコミットの SHA。
 */
export async function commitToClone(
  files: Readonly<Record<string, string>>,
  extra: {
    readonly fullName?: string;
    readonly links?: Readonly<Record<string, string>>;
    readonly gitlinks?: Readonly<Record<string, string>>;
    readonly blobs?: Readonly<Record<string, string>>;
    readonly allowEmpty?: boolean;
  } = {},
): Promise<string> {
  const {
    fullName = "acme/blog",
    links = {},
    gitlinks = {},
    blobs = {},
    allowEmpty = false,
  } = extra;
  const clone = await ensureClone(fullName);
  for (const [path, target] of Object.entries(links)) {
    mkdirSync(dirname(join(seed, path)), { recursive: true });
    symlinkSync(target, join(seed, path));
  }
  for (const [path, content] of Object.entries(files)) {
    const target = join(seed, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  // 索引は複製の外に置く。ファクトリーが作る複製に、索引はないため。
  const env = { GIT_INDEX_FILE: `${clone}.index` };
  const at = (args: readonly string[]) =>
    gitOk([`--git-dir=${clone}`, `--work-tree=${seed}`, ...args], env);
  const stage = (mode: string, oid: string, path: string) =>
    at(["update-index", "--add", "--cacheinfo", `${mode},${oid},${path}`]);
  at(["add", "--all"]);
  for (const [path, content] of Object.entries(blobs)) {
    const source = join(folder, "blob.tmp");
    writeFileSync(source, content);
    stage("100644", at(["hash-object", "-w", source]).trim(), path);
  }
  for (const [path, commit] of Object.entries(gitlinks)) {
    stage("160000", commit, path);
  }
  return commitIndex(at, [
    ...(allowEmpty ? ["--allow-empty"] : []),
    "--message",
    "change",
  ]);
}
