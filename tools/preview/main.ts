/**
 * 見本の画面を、Chrome で見るためのサーバーを起こす道具。`bun preview` で動かす。
 *
 * 見本(`tools/showcase/`)を新しい一時フォルダに作り(子のプロセスで、いつも今のコードで作る)、開発モードのサーバー(`bun --hot src/server/main.ts`)を、
 * 空いているポートで起こす。画面のコードを変えると、HMR で映る。
 * 自動実行は切のまま、パスには作業を始めない偽の gh と claude を置くので、見本のタスクに着手しない。
 * `src/` の下でファイルが増えたか減ったときは、`bun dev` と同じく、サーバーを起こし直す。起こし直すたびに、見本を新しい一時フォルダに作り直す。
 * 止めるのは Ctrl-C か SIGTERM。サーバーと一時フォルダを片付けて終わる。
 * 使い方と、見せられないものは docs/development/preview.md にある。
 */

import { existsSync, readdirSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { watchSourceFiles } from "@tools/dev/source-watcher";
import {
  assertNoOutsideRequests,
  startFakeRegistry,
  startNetworkGuard,
} from "@tools/fakes/fake-registry";
import { type Fakes, writeFakes } from "@tools/fakes/fakes";
import { createOrigins } from "@tools/fakes/origins";
import { buildShowcaseInChild } from "@tools/showcase/build-in-child";
import { writeLeftoverIssues } from "@tools/showcase/leftover-github";
import { writeSandboxes } from "@tools/showcase/sandboxes";

import { formatPreviewReport, parsePreviewPort } from "./preview-args";
import { chooseFreePort, previewEnv } from "./preview-env";

const REPO_ROOT = join(import.meta.dir, "..", "..");
const SRC_DIR = join(REPO_ROOT, "src");

// サーバーが URL を出すのを待つ時間と、止まるのを待つ時間。
const START_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 10_000;

const startedAt = performance.now();

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: { port: { type: "string" } },
  strict: true,
});
// 本物のファクトリーのポートは断る。指定がなければ、サーバーを起こす直前に選ぶ。先に選ぶと、見本を作る間に、ほかのプロセスに取られることがあるため。
let port = parsePreviewPort(values.port);

const realGit = Bun.which("git");
if (realGit === null) throw new Error("git is not on the PATH");
const session = await mkdtemp(join(tmpdir(), "afk-preview-"));

let fakes: Fakes | undefined;
let stopRegistry: (() => Promise<void>) | undefined;
let stopGuard: (() => Promise<void>) | undefined;
let child: Bun.Subprocess<"ignore", "pipe", "inherit"> | undefined;
// 今のサーバーが読んでいる、見本の一時フォルダ。起こし直すたびに作り直す。
let generation = 0;
let showcaseRoot: string | undefined;

// サーバーを止める。SIGTERM で、サーバーが子をプロセスグループごと止めて終わる。時間内に終わらなければ SIGKILL にする。
async function stopServer(): Promise<void> {
  const target = child;
  child = undefined;
  if (target === undefined) return;
  target.kill("SIGTERM");
  const timer = setTimeout(() => target.kill("SIGKILL"), STOP_TIMEOUT_MS);
  await target.exited;
  clearTimeout(timer);
}

// サーバーが SIGKILL で終わったときに残りうる、眠っている偽の claude と偽の caffeinate を止める。
function stopStrays(target: Fakes): void {
  const folders = [
    join(target.claudeState, "sleeping"),
    target.caffeinateState,
  ];
  for (const folder of folders) {
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder)) {
      const pid = Number(name);
      if (!Number.isInteger(pid)) continue;
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // すでに終わっていれば、止める相手がいないだけである。
      }
    }
  }
}

let cleaning: Promise<void> | undefined;
// 何度呼んでも、片付けは1回だけ行う。
function cleanup(): Promise<void> {
  cleaning ??= (async () => {
    await stopServer();
    if (fakes !== undefined) stopStrays(fakes);
    await stopRegistry?.();
    await stopGuard?.();
    await rm(session, { recursive: true, force: true });
  })();
  return cleaning;
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    console.log(`Stopped by ${signal}.`);
    void cleanup().finally(() => process.exit(0));
  });
}

// サーバーを起こし、出した URL を読む。URL が出る前に終わるか、時間が過ぎたら投げる。
async function startServer(
  env: Record<string, string>,
): Promise<{ url: string; process: NonNullable<typeof child> }> {
  const spawned = Bun.spawn([process.execPath, "--hot", "src/server/main.ts"], {
    cwd: REPO_ROOT,
    env,
    stdout: "pipe",
    stderr: "inherit",
  });
  child = spawned;
  // こちらから止めたときは、`stopServer` が先に `child` を外す。外れていないのに終わったときは、サーバーが勝手に終わった。
  void spawned.exited.then((code) => {
    if (child !== spawned) return;
    console.error(`The server exited by itself (exit code ${code}).`);
    void cleanup().finally(() => process.exit(1));
  });
  const { promise, resolve } = Promise.withResolvers<string | undefined>();
  let output = "";
  let found = false;
  // URL を見つけた後も、読み続けて捨てる。読まないと、ログがパイプに詰まってサーバーが止まる。
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of spawned.stdout) {
      if (found) continue;
      output += decoder.decode(chunk, { stream: true });
      const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(output)?.[0];
      if (url !== undefined) {
        found = true;
        resolve(url);
      }
    }
    resolve(undefined);
  })();
  let timer: Timer | undefined;
  const timedOut = new Promise<"timed_out">((done) => {
    timer = setTimeout(() => done("timed_out"), START_TIMEOUT_MS);
  });
  const url = await Promise.race([promise, timedOut]).finally(() =>
    clearTimeout(timer),
  );
  if (url === undefined || url === "timed_out") {
    await stopServer();
    throw new Error(
      url === "timed_out"
        ? `The server did not print its URL in time:\n${output}`
        : `The server exited before printing its URL:\n${output}`,
    );
  }
  return { url, process: spawned };
}

try {
  fakes = await writeFakes(join(session, "fakes"), realGit);
  // 偽の gh が、見本のリポジトリを候補に答え、設定のファイルの確かめが通るよう、origin を置く。
  await createOrigins(fakes);
  const registry = startFakeRegistry();
  stopRegistry = registry.stop;
  const guard = await startNetworkGuard();
  stopGuard = guard.stop;
  const network = { registryUrl: registry.url, guardUrl: guard.url };
  const { bin: fakesBin, ghState, sbxState } = fakes;

  // 見本を作って、サーバーを起こす。URL と、開ける画面のパスを出す。
  const launch = async (from: number): Promise<void> => {
    generation += 1;
    const previous = showcaseRoot;
    showcaseRoot = join(session, `showcase-${generation}`);
    const showcase = await buildShowcaseInChild(showcaseRoot, REPO_ROOT);
    // 作っている間に止められたときは、サーバーを起こさない。後片づけの後に、起こしたサーバーが残らないため。
    if (cleaning !== undefined) return;
    if (previous !== undefined)
      rmSync(previous, { recursive: true, force: true });
    // 見本を作り直すたびに書き直す。前の見本で閉じた Issue が、閉じたまま残らないため。
    await writeLeftoverIssues(ghState);
    await writeSandboxes(sbxState);
    // 作り直した後も、開いている画面の URL が変わらないよう、初めに選んだものを使い続ける。
    port ??= chooseFreePort();
    const env = previewEnv(showcaseRoot, fakesBin, process.env, network, port);
    const { url } = await startServer(env);
    const seconds = ((performance.now() - from) / 1000).toFixed(1);
    for (const line of formatPreviewReport(url, showcase.paths))
      console.log(line);
    // 設定の「版の行」の状態は、偽の CLI が出す報告と、「更新する」への答えで決まる。別の状態を見るときに、書き換える場所を出す。
    if (fakes !== undefined) {
      console.log(`Release report of the fake afktory: ${fakes.cliReport}`);
      console.log(`Update scenario of the fake afktory: ${fakes.cliUpdate}`);
    }
    console.log(`Ready in ${seconds} s.`);
  };
  await launch(startedAt);

  // `src/` の下でファイルが増えたか減ったときに、見本とサーバーを作り直す。
  // 作り直しが失敗したら、片付けて失敗にする。一時フォルダを残さないため。
  await watchSourceFiles({
    directory: SRC_DIR,
    onChange: async () => {
      console.log("[preview] files were added or removed; rebuilding");
      await stopServer();
      if (cleaning !== undefined) return;
      await launch(performance.now());
    },
    onError: (error) => {
      console.error(error instanceof Error ? error.message : String(error));
      void cleanup().finally(() => process.exit(1));
    },
  });

  // 外へ出ようとした通信は、止めるときに知らせる。見本の画面を見る間は、失敗にしない。
  process.on("exit", () => {
    try {
      assertNoOutsideRequests(guard);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise<never>(() => {});
} catch (error) {
  await cleanup();
  throw error;
}
