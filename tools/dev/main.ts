/**
 * 開発サーバーを動かす道具。`bun dev` で動かす。
 *
 * `bun --hot src/server/main.ts` を子プロセスとして起こし、
 * src/ の下でファイルが増えたか減ったときだけ、子プロセスを起こし直す。
 * 中身の変更は Bun の HMR に任せるので、起こし直さない。
 * 理由と見直す時期は CLAUDE.md の「ツール」にある。
 */

import { watch } from "node:fs";
import { join } from "node:path";

import {
  findPortOverride,
  isAddressInUseError,
} from "@/server/infrastructure/listen-port";

import { haveFilesChanged } from "./files";
import { chooseDevPort, NoFreeDevPortError, WORKTREE_PORTS } from "./port";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const SRC_DIR = join(REPO_ROOT, "src");

// 保存の一連の書き込みをひとまとめにするための待ち時間。
const DEBOUNCE_MS = 100;

/** src/ の下にあるファイルの相対パスを集める。 */
async function scanFiles(): Promise<Set<string>> {
  const files = new Set<string>();
  for await (const path of new Bun.Glob("**/*").scan({
    cwd: SRC_DIR,
    onlyFiles: true,
  })) {
    files.add(path);
  }
  return files;
}

/**
 * git の worktree で動いているかを返す。
 *
 * worktree では `--git-dir` が worktree 専用の場所を指し、`--git-common-dir` と食い違う。
 * git で調べられないとき（git が入っていない、リポジトリでない）は、メインの checkout とみなす。
 */
async function isGitWorktree(): Promise<boolean> {
  const result =
    await Bun.$`git rev-parse --path-format=absolute --git-dir --git-common-dir`
      .cwd(REPO_ROOT)
      .quiet()
      .nothrow();
  if (result.exitCode !== 0) return false;
  const [gitDir, commonDir] = result.text().trim().split("\n");
  return gitDir !== commonDir;
}

/** 実際に bind できるかで、使用中かを調べる。 */
function isPortBusy(port: number): boolean {
  try {
    Bun.listen({ hostname: "127.0.0.1", port, socket: { data() {} } }).stop(
      true,
    );
    return false;
  } catch (error) {
    if (isAddressInUseError(error)) return true;
    throw error;
  }
}

/**
 * 子プロセスに渡すポートを、起動時に1度だけ決める。
 *
 * 調べてから手放すまでの間に、別のプロセスが取る可能性は残る。
 * 取られたときは、サーバー自身の「使用中」のメッセージで止まるので、やり直さない。
 * 起こし直しで選び直すと、URL が変わってしまう。決めたポートは起こし直しでも使い続ける。
 */
async function decidePort(): Promise<number | undefined> {
  const explicitPort = findPortOverride(process.env) !== undefined;
  const isWorktree = explicitPort ? false : await isGitWorktree();
  const busyPorts = new Set(
    isWorktree ? WORKTREE_PORTS.filter(isPortBusy) : [],
  );
  try {
    return chooseDevPort({ explicitPort, isWorktree, busyPorts });
  } catch (error) {
    if (error instanceof NoFreeDevPortError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

const devPort = await decidePort();
if (devPort !== undefined) {
  console.log(`afk-factory dev server: http://localhost:${devPort}`);
}

function spawnServer() {
  return Bun.spawn([process.execPath, "--hot", "src/server/main.ts"], {
    cwd: REPO_ROOT,
    // 決めたポートがあるときだけ、PORT を上書きする。ないときは、呼び出し元の環境をそのまま渡す。
    env:
      devPort === undefined
        ? process.env
        : { ...process.env, PORT: String(devPort) },
    stdio: ["inherit", "inherit", "inherit"],
  });
}

let knownFiles = await scanFiles();
let child = spawnServer();

// こちらから止めた子プロセス。勝手に終わったものと区別するために覚える。
const stoppedByUs = new WeakSet<object>();

async function stopChild(target: typeof child): Promise<void> {
  stoppedByUs.add(target);
  target.kill();
  await target.exited;
}

// 子プロセスが勝手に終わったら、監視をやめて同じ終了コードで終わる。
function exitWithChild(target: typeof child): void {
  void target.exited.then((code) => {
    if (stoppedByUs.has(target)) return;
    watcher.close();
    process.exit(code);
  });
}

// 起こし直しは 1 度に 1 つだけ走らせる。
// 走っている間に変更が来たら、終わってからもう一度だけ調べる。
let checking = false;
let shuttingDown = false;
let recheck = false;

async function restartIfFilesChanged(): Promise<void> {
  if (checking) {
    recheck = true;
    return;
  }
  checking = true;
  try {
    do {
      recheck = false;
      const next = await scanFiles();
      if (!haveFilesChanged(knownFiles, next)) continue;
      console.log("[dev] files were added or removed; restarting the server");
      await stopChild(child);
      // 止めている間に終了の合図が来ていたら、新しく起こさない。
      if (shuttingDown) return;
      knownFiles = next;
      child = spawnServer();
      exitWithChild(child);
    } while (recheck);
  } finally {
    checking = false;
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;

const watcher = watch(SRC_DIR, { recursive: true }, () => {
  clearTimeout(timer);
  timer = setTimeout(() => void restartIfFilesChanged(), DEBOUNCE_MS);
});

exitWithChild(child);

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  clearTimeout(timer);
  watcher.close();
  await stopChild(child);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
