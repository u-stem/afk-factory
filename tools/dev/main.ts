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

import { haveFilesChanged } from "./files";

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

function spawnServer() {
  return Bun.spawn([process.execPath, "--hot", "src/server/main.ts"], {
    cwd: REPO_ROOT,
    env: process.env,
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
