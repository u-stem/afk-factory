/**
 * 開発サーバーを動かす道具。`bun dev` で動かす。
 *
 * `bun --hot src/server/main.ts` を子プロセスとして起こし、
 * src/ の下でファイルが増えたか減ったときだけ、子プロセスを起こし直す。
 * 中身の変更は Bun の HMR に任せるので、起こし直さない。
 * 理由と見直す時期は CLAUDE.md の「ツール」にある。
 */

import { join } from "node:path";

import {
  isAddressInUseError,
  readPortOverride,
} from "@/server/infrastructure/listen-port";

import { chooseDevPort, NoFreeDevPortError, WORKTREE_PORTS } from "./port";
import { watchSourceFiles } from "./source-watcher";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const SRC_DIR = join(REPO_ROOT, "src");

/**
 * git の linked worktree で動いているかを返す。
 *
 * linked worktree では、リポジトリ直下の `.git` がディレクトリではなくファイルになる。
 * メインの checkout では、`.git` はディレクトリである。
 * `.git` がないときは、どちらとも決められないので、メインの checkout とみなさずに止まる。
 */
async function isGitWorktree(): Promise<boolean> {
  try {
    return (await Bun.file(join(REPO_ROOT, ".git")).stat()).isFile();
  } catch {
    console.error(
      `Cannot find .git in ${REPO_ROOT}. Run bun dev in a git checkout, or start with PORT=<free port>.`,
    );
    process.exit(1);
  }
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
 * `PORT` があるときは、それを優先し、何も決めない。
 *
 * 調べてから手放すまでの間に、別のプロセスが取る可能性は残る。
 * 起こし直しでも同じで、子プロセスを止めてから起こすまでの間は、ポートが空いている。
 * どちらも、起こるのは稀なので受け入れる。
 * 取られたときは、サーバー自身の「使用中」のメッセージで止まるので、やり直さない。
 * 起こし直しで選び直すと URL が変わるので、決めたポートは起こし直しでも使い続ける。
 */
async function decidePort(): Promise<number | undefined> {
  if (readPortOverride(process.env) !== undefined) return undefined;
  const isWorktree = await isGitWorktree();
  const busyPorts = new Set(
    isWorktree ? WORKTREE_PORTS.filter(isPortBusy) : [],
  );
  try {
    return chooseDevPort({ isWorktree, busyPorts });
  } catch (error) {
    if (error instanceof NoFreeDevPortError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }
}

const devPort = await decidePort();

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

let child = spawnServer();

// こちらから止めた子プロセス。勝手に終わったものと区別するために覚える。
const stoppedByUs = new WeakSet<object>();

async function stopChild(target: typeof child): Promise<void> {
  stoppedByUs.add(target);
  target.kill();
  await target.exited;
}

let shuttingDown = false;

// src/ の下でファイルが増えたか減ったときだけ、子プロセスを起こし直す。
// 中身の変更は Bun の HMR に任せる。起こし直しは1度に1つだけ走る(`watchSourceFiles`)。
const watcher = await watchSourceFiles({
  directory: SRC_DIR,
  onChange: async () => {
    console.log("[dev] files were added or removed; restarting the server");
    await stopChild(child);
    // 止めている間に終了の合図が来ていたら、新しく起こさない。
    if (shuttingDown) return;
    child = spawnServer();
    exitWithChild(child);
  },
  onError: (error) => {
    console.error(error instanceof Error ? error.message : String(error));
  },
});

// 子プロセスが勝手に終わったら、監視をやめて同じ終了コードで終わる。
function exitWithChild(target: typeof child): void {
  void target.exited.then((code) => {
    if (stoppedByUs.has(target)) return;
    watcher.close();
    process.exit(code);
  });
}

exitWithChild(child);

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  watcher.close();
  await stopChild(child);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
