/**
 * 画面を撮って確かめる道具。`bun ui-check` で動かす。
 *
 * 本番モードのサーバーを空いているポートで起動し、Bun.WebView で各画面をページの全体まで撮る。
 * 見本を登録する前に0件の一覧を撮り、見本を登録して実行を流してから(`flow.ts`)残りを撮る。
 * GitHub と本物の claude に触れないよう、サーバーには偽の claude、gh、caffeinate と git の包みを使わせる(`fakes.ts`)。
 * 画像は .ui-check/<実行時刻>/ に保存する。`--compare <フォルダ>` を渡すと、撮り終えた後に基準の画像と比べ、変わった画像だけを一覧にする。
 * `--serve` は、同じ見本の流れを流した後、撮らずに URL と置き場のパスの一覧を出し、止められるまで起動したままにする。
 * `--port <n>` を足すと、そのポートで待ち受ける。止めるときは、通常の実行と同じ片付けをする。
 * `--flow-only` は、同じ見本の流れを流して、撮らずに終わる。ブラウザを使わないので、CI で動かせる。
 * 画面で console.error が出たら失敗する。
 * 仕組みと使い方は docs/development/ui-check.md にある。
 * 撮影は重いので、ほかの重い実行と同時には流さない(docs/development/testing.md の「重い実行の順番待ち」)。
 */

import { Database } from "bun:sqlite";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { enterHeavyRun } from "@tools/run-queue/heavy-run";

import { ACCENT_STORAGE_KEY } from "@/client/lib/accent";
import { THEME_STORAGE_KEY } from "@/client/lib/theme";

import { seedAuditHistoryAt } from "./audit-fixtures";
import { seedAuditableItemAt } from "./auditable-fixtures";
import {
  compareImages,
  compareShapes,
  formatReport,
  type Outcome,
} from "./compare";
import {
  assertNoOutsideRequests,
  startFakeRegistry,
  startNetworkGuard,
} from "./fake-registry";
import { type Fakes, writeFakes } from "./fakes";
import { assertIsolatedLogin, seedAndRun } from "./flow";
import { parseFlowOnly } from "./flow-only";
import {
  allRects,
  COLLECT_MASKS,
  type Masks,
  MASKS_FILE,
  type MaskSet,
  maskSetSchema,
  masksSchema,
  shapesOf,
} from "./masks";
import { CLEAR_DRAFTS, performOpener } from "./openers";
import { createOrigins } from "./origins";
import { chooseRoutedPatternAt } from "./pattern-fixtures";
import { decodePng, encodePng, type RgbaImage } from "./png";
import {
  buildScenarios,
  parseFilters,
  resolvePath,
  type Scenario,
  scenarioName,
  type SeededIds,
  seededPaths,
} from "./scenarios";
import { formatServeReport, parseServeMode } from "./serve-mode";
import { serverEnv } from "./server-env";
import { settle, unsettledReport } from "./settle";
import { seedStatsHistoryAt } from "./stats-fixtures";
import { seedStoppedItemAt } from "./stopped-fixtures";

const REPO_ROOT = join(import.meta.dir, "..", "..");

// motion の JS で動く登場の動き(サイドバー、約0.7秒)は Web Animations に出ないので、
// 読み込みからこの時間がたつまで待ってから撮る。
const SETTLE_MS = 1000;

const RENDER_TIMEOUT_MS = 10_000;

// 本体側の待ちは、ページ側の待ち時間に余裕を足したもの。
// evaluate は同時に1つしか持てないので、ページ側で先に諦めさせて、
// 失敗の画像と本文を取れるようにする。
const BACKSTOP_MS = RENDER_TIMEOUT_MS + 2000;

// 見出しが現れ、CSS と Web Animations の動きが終わるまで待つ。
// 時間内に終わらなければ false を返す。
// 終わりのない動き(回り続ける読み込み表示など)は待たない。終わらないため。
const WAIT_FOR_RENDER = `Promise.race([
  new Promise((resolve) => setTimeout(() => resolve(false), ${RENDER_TIMEOUT_MS})),
  new Promise((resolve) => {
    const check = () =>
      document.querySelector("h1") ? resolve(true) : requestAnimationFrame(check);
    check();
  }).then(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  ).then(() => true),
])`;

// 読み込み後に起きた例外を console.error に流す。
// WebView の console には例外が届かないため。
// リスナーを付ける前に起きた例外は捕まえられない。
const FORWARD_PAGE_ERRORS = `(
  addEventListener("error", (e) => console.error("Uncaught error:", e.message)),
  addEventListener("unhandledrejection", (e) =>
    console.error("Unhandled rejection:", String(e.reason)),
  ),
  true
)`;

// 点滅するキャレットを画像に写さない。ページごとに撮り直すので、足した style は残らない。
const HIDE_CARET = `(() => {
  const style = document.createElement("style");
  style.textContent = "* { caret-color: transparent !important; }";
  document.head.append(style);
  return true;
})()`;

const BODY_EXCERPT_CHARS = 300;

// Bun.WebView の画面の高さの上限。これより長いページは、ここで切れる。
const MAX_VIEWPORT_HEIGHT = 16_384;

// 画面の大きさを変えた後の描き直しを待つ。2回待つのは、1回目の時点ではまだ描いていないことがあるため。
const NEXT_FRAMES = `new Promise((resolve) =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
)`;

// サーバーが止まるのを待つ時間。過ぎたら SIGKILL で止める。
const SERVER_STOP_MS = 10_000;

// サーバーが起動して URL を出すのを待つ時間。過ぎたら失敗にする。起動が詰まったときに、いつまでも待たないため。
const SERVER_START_MS = 30_000;

// サーバーを止めた後に、眠っていた偽の claude と偽の caffeinate が消えるのを待つ時間。
const SLEEPER_STOP_MS = 5_000;

function heightFor(width: number): number {
  return width <= 480 ? 844 : 800;
}

/** 起動したサーバー。 */
type Server = { readonly url: string; readonly stop: () => Promise<void> };

// 起動したサーバーを止める関数。後片付けが、通常の終わりでもシグナルでも同じ道を通るために持つ。
let stopServer: (() => Promise<void>) | undefined;
// 今のサーバーが終わるのを待つ。--serve で、サーバーが勝手に終わったことに気づくために持つ。
let serverExited: Promise<unknown> | undefined;

async function startServer(env: Record<string, string>): Promise<Server> {
  // 実行中の Bun をそのまま使い、mise で固定した版でサーバーも動かす。
  const server = Bun.spawn([process.execPath, "src/server/main.ts"], {
    cwd: REPO_ROOT,
    env,
    stdout: "pipe",
    stderr: "inherit",
  });
  // SIGTERM で止める。サーバーは、子(偽の claude など)をプロセスグループごと止めてから終わる。
  const stop = async () => {
    server.kill("SIGTERM");
    const timer = setTimeout(() => server.kill("SIGKILL"), SERVER_STOP_MS);
    await server.exited;
    clearTimeout(timer);
  };
  // 起動の途中で止められても、サーバーを残さないよう、すぐ登録する。
  stopServer = stop;
  serverExited = server.exited;

  // 起動のログに出る URL から、実際に割り当てられたポートを知る。
  // URL を見つけた後も、読み続けて捨てる。読まないと、ログがパイプに詰まってサーバーが止まるため。
  const { promise: found, resolve } = Promise.withResolvers<
    string | undefined
  >();
  let output = "";
  let listening = false;
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of server.stdout) {
      if (listening) continue;
      output += decoder.decode(chunk, { stream: true });
      const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(output)?.[0];
      if (url !== undefined) {
        listening = true;
        resolve(url);
      }
    }
    resolve(undefined);
  })();
  let timer: Timer | undefined;
  const timedOut = new Promise<"timed_out">((resolve) => {
    timer = setTimeout(() => resolve("timed_out"), SERVER_START_MS);
  });
  let url: string | undefined;
  try {
    url = await Promise.race([found, timedOut]);
  } finally {
    clearTimeout(timer);
  }
  if (url !== undefined && url !== "timed_out") return { url, stop };
  await stop();
  throw new Error(
    url === "timed_out"
      ? `Server did not print its URL within ${SERVER_START_MS} ms:\n${output}`
      : `Server exited before printing its URL:\n${output}`,
  );
}

// 眠っている偽物。起動のたびに、自分の pid を名前にしたファイルを `folder` に置く。
type Sleeper = { readonly name: string; readonly folder: string };

function sleepers(fakes: Fakes): readonly Sleeper[] {
  return [
    { name: "claude", folder: join(fakes.claudeState, "sleeping") },
    { name: "caffeinate", folder: fakes.caffeinateState },
  ];
}

// 眠っている偽物が書いた pid。
function sleepingPids(sleeper: Sleeper): number[] {
  return existsSync(sleeper.folder)
    ? readdirSync(sleeper.folder).map(Number)
    : [];
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * サーバーを止めた後に、眠っていた偽の claude と偽の caffeinate が残っていないことを確かめる。
 *
 * サーバーは、エージェントと caffeinate をプロセスグループごと止める。その止め方が効いているかを、ここで確かめる。
 * どちらも、見本の流れの中で一度は起動しているはず。1つも起動していなければ、確かめられないので失敗にする。
 */
async function assertSleepersStopped(fakes: Fakes): Promise<void> {
  for (const sleeper of sleepers(fakes)) {
    const pids = sleepingPids(sleeper);
    if (pids.length === 0) {
      throw new Error(`No fake ${sleeper.name} was left running`);
    }
    const deadline = performance.now() + SLEEPER_STOP_MS;
    while (pids.some(isAlive) && performance.now() < deadline) {
      await Bun.sleep(100);
    }
    const alive = pids.filter(isAlive);
    if (alive.length > 0) {
      throw new Error(
        `Fake ${sleeper.name} outlived the server: ${alive.join(", ")}`,
      );
    }
    for (const pid of pids) forgetSleeper(sleeper, pid);
  }
}

// 眠っている偽物が書いた pid のファイルを消す。止まったと確かめた pid にだけ使う。
// 消しておくと、後で同じ pid が別のプロセスに使われても、そこへシグナルを送らない。
function forgetSleeper(sleeper: Sleeper, pid: number): void {
  rmSync(join(sleeper.folder, String(pid)), { force: true });
}

// 失敗で抜けたときに、残った偽の claude と偽の caffeinate をプロセスグループごと止める。
// シグナルは、まだ生きている pid にだけ送る。止まったと確かめた pid は、ファイルを消す。
async function killSleepers(fakes: Fakes): Promise<void> {
  const found = sleepers(fakes).flatMap((sleeper) =>
    sleepingPids(sleeper).map((pid) => ({ sleeper, pid })),
  );
  for (const { pid } of found) {
    if (!isAlive(pid)) continue;
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // 確かめた後に止まっていれば、止める相手がいないだけなので無視する。
    }
  }
  const deadline = performance.now() + SLEEPER_STOP_MS;
  while (
    found.some(({ pid }) => isAlive(pid)) &&
    performance.now() < deadline
  ) {
    await Bun.sleep(100);
  }
  for (const { sleeper, pid } of found) {
    if (!isAlive(pid)) forgetSleeper(sleeper, pid);
  }
}

async function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  // Bun.sleep のタイマーは競争が終わっても残り、プロセスの終了を遅らせる。
  // 自分で止められる setTimeout を使う。
  let timer: Timer | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Timed out after ${BACKSTOP_MS} ms: ${label}`)),
      BACKSTOP_MS,
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 描画が間に合わなかったときの、原因の手がかりを付けたエラーを作る。
 * 画像と本文のどちらかが取れなくても、タイムアウトのエラーは必ず返す。
 */
async function timeoutError(
  view: Bun.WebView,
  outDir: string,
  name: string,
): Promise<Error> {
  let message = `Timed out after ${RENDER_TIMEOUT_MS} ms: ${name}`;
  try {
    const image = await withTimeout(view.screenshot(), name);
    if (image instanceof Blob) {
      const file = join(outDir, `${name}-timeout.png`);
      await Bun.write(file, image);
      message += `\nScreenshot: ${file}`;
    }
  } catch {
    // 画像が取れなくても、タイムアウトの報告を優先する。
  }
  try {
    const text = await withTimeout(
      view.evaluate("document.body.innerText"),
      name,
    );
    if (typeof text === "string") {
      message += `\nPage text: ${text.slice(0, BODY_EXCERPT_CHARS)}`;
    }
  } catch {
    // 本文が取れなくても、タイムアウトの報告を優先する。
  }
  return new Error(message);
}

// 画面の高さを伸ばし直す回数の上限。
const FIT_ATTEMPTS = 3;

/**
 * 画面の高さを、ページの全体が入るまで伸ばす。
 *
 * Bun.WebView の撮影は、見えている範囲だけを撮る。ページ全体を撮る指定がないので、画面のほうを伸ばす。
 * 伸ばすと、画面の高さに合わせた部品(サイドバーなど)も伸び、ページの高さが変わりうるので、変わらなくなるまで繰り返す。
 * 上限の回数を伸ばしても収まらなければ、下が切れているかもしれないことを、警告として出す。
 * 警告は ui-check 自身の出力で、ページの console.error の検査とは別なので、失敗にはしない。
 */
async function fitWholePage(
  view: Bun.WebView,
  width: number,
  name: string,
): Promise<void> {
  let height = heightFor(width);
  for (let resized = 0; ; resized += 1) {
    const page = await view.evaluate("document.documentElement.scrollHeight");
    // 上限の高さで切れるのは、決まった振る舞いなので、警告しない。
    if (typeof page !== "number" || page <= height) return;
    if (height >= MAX_VIEWPORT_HEIGHT) return;
    if (resized === FIT_ATTEMPTS) {
      console.warn(
        `${name}: the page height did not settle after ${FIT_ATTEMPTS} resizes (page ${page}px, view ${height}px); the bottom may be cut`,
      );
      return;
    }
    height = Math.min(page, MAX_VIEWPORT_HEIGHT);
    await view.resize(width, height);
    await view.evaluate(NEXT_FRAMES);
  }
}

async function capture(
  view: Bun.WebView,
  baseUrl: string,
  path: string,
  scenario: Scenario,
  outDir: string,
): Promise<{ image: Blob; masks: MaskSet; settled: boolean }> {
  await view.resize(scenario.width, heightFor(scenario.width));

  // 描画前のインラインスクリプトが読む値を、先に保存しておく。
  // 保存は、アプリを動かさない同じオリジンのページで行う。
  // アプリの画面だと、読み込みの通信の途中で離れることになり、中断のエラーが console.error に出るため。
  await view.navigate(new URL("api", baseUrl).href);
  await view.evaluate(
    `(localStorage.setItem(${JSON.stringify(THEME_STORAGE_KEY)}, ${JSON.stringify(scenario.theme)}),
      localStorage.setItem(${JSON.stringify(ACCENT_STORAGE_KEY)}, ${JSON.stringify(scenario.accent)}),
      true)`,
  );

  const startedAt = performance.now();
  await view.navigate(new URL(path, baseUrl).href);
  await view.evaluate(FORWARD_PAGE_ERRORS);
  const name = scenarioName(scenario);
  const rendered = await withTimeout(view.evaluate(WAIT_FOR_RENDER), name);
  if (rendered !== true) throw await timeoutError(view, outDir, name);
  await Bun.sleep(Math.max(0, SETTLE_MS - (performance.now() - startedAt)));
  let settled = true;
  if (scenario.opener === undefined) {
    await fitWholePage(view, scenario.width, name);
  } else {
    settled = await performOpener(view, scenario.opener);
    // ダイアログは、見えている範囲だけを撮る。ページの高さまで伸ばすと、ダイアログが画面の外へ離れる。
  }
  // 固定の時間を待っても、マシンが忙しいと動きが終わっていない。撮る直前に、画面が落ち着くまで待つ。
  if (!(await settle(view, 0))) settled = false;

  const json = await view.evaluate(COLLECT_MASKS);
  if (typeof json !== "string") throw new Error("Expected the masks as JSON");
  const masks = maskSetSchema.parse(JSON.parse(json));

  // 入力欄の点滅するキャレットは、撮る瞬間の位相で写り方が変わる。画像に写らないよう、色を消す。
  await view.evaluate(HIDE_CARET);
  const image = await view.screenshot();
  if (!(image instanceof Blob)) throw new Error("Expected a Blob screenshot");
  // ダイアログの入力が残した下書きを消す。次の撮影に、入力が戻らないようにする。
  await view.evaluate(CLEAR_DRAFTS);
  return { image, masks, settled };
}

function describeArg(arg: unknown): string {
  return typeof arg === "string" ? arg : JSON.stringify(arg);
}

function readPng(file: string, bytes: Uint8Array): RgbaImage {
  try {
    return decodePng(bytes);
  } catch (error) {
    throw new Error(`Cannot read ${file}`, { cause: error });
  }
}

// 基準のフォルダの矩形を読む。矩形を書く前の実行を基準にしたときは、矩形なしで比べる。
// 時刻の形の書き方を記録する前の実行を基準にしたときは、その画像の書き方は比べない。
async function readBaselineMasks(dir: string): Promise<Masks> {
  const path = join(dir, MASKS_FILE);
  const file = Bun.file(path);
  if (!(await file.exists())) {
    console.warn(`${dir} has no ${MASKS_FILE}; comparing without masks`);
    return {};
  }
  let masks: Masks;
  try {
    masks = masksSchema.parse(await file.json());
  } catch (error) {
    throw new Error(`Cannot read ${path}`, { cause: error });
  }
  if (Object.values(masks).some((set) => set.clocks === undefined)) {
    console.warn(
      `${dir} has no text shapes for some images; comparing those without shapes`,
    );
  }
  return masks;
}

/**
 * 今回撮った画像を、基準のフォルダの同じ名前の画像と比べる。
 *
 * 変わった画像には、差分の画像を `<実行のフォルダ>/diff/` に書く。基準にだけある画像は見ない。
 * 今回撮った画像の名前は、`currentMasks` のキーの並び(撮った順)から得る。
 */
async function compareWithBaseline(
  baselineDir: string,
  outDir: string,
  currentMasks: Masks,
): Promise<Outcome[]> {
  const baselineMasks = await readBaselineMasks(baselineDir);
  const outcomes: Outcome[] = [];
  for (const name of Object.keys(currentMasks)) {
    const baselineFile = join(baselineDir, `${name}.png`);
    if (!(await Bun.file(baselineFile).exists())) {
      outcomes.push({ kind: "missing", name });
      continue;
    }
    const currentFile = join(outDir, `${name}.png`);
    // バイト列が同じなら画素も同じ。実行の間でバイト列まで同じ画像が約4割あり、比べる時間の大半は PNG を読む時間なので、読む前に除く。
    const currentBytes = await Bun.file(currentFile).bytes();
    const baselineBytes = await Bun.file(baselineFile).bytes();
    if (Buffer.compare(currentBytes, baselineBytes) === 0) {
      outcomes.push({ kind: "same", name });
      continue;
    }
    const currentImage = readPng(currentFile, currentBytes);
    const baselineImage = readPng(baselineFile, baselineBytes);
    const currentSet = currentMasks[name] ?? { rects: [] };
    const baselineSet = baselineMasks[name] ?? { rects: [] };
    const comparison = compareImages(currentImage, baselineImage, [
      ...allRects(currentSet),
      ...allRects(baselineSet),
    ]);
    // 矩形の中の時刻の形は、画素では比べられないので、書き方を比べる。
    const shapes = compareShapes(shapesOf(baselineSet), shapesOf(currentSet));
    if (comparison.changedPixels === 0 && shapes === null) {
      outcomes.push({ kind: "same", name });
      continue;
    }
    // 画素に違いがなく、書き方だけが違う画像には、差分の画像を書かない。
    let diffFile: string | null = null;
    if (comparison.changedPixels > 0) {
      diffFile = join(outDir, "diff", `${name}.png`);
      await Bun.write(diffFile, encodePng(comparison.diff));
    }
    const sameSize =
      currentImage.width === baselineImage.width &&
      currentImage.height === baselineImage.height;
    outcomes.push({
      kind: "changed",
      name,
      ratio: comparison.ratio,
      diffFile,
      shapes,
      sizes: sameSize
        ? null
        : {
            baseline: {
              width: baselineImage.width,
              height: baselineImage.height,
            },
            current: { width: currentImage.width, height: currentImage.height },
          },
    });
  }
  return outcomes;
}

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    path: { type: "string" },
    theme: { type: "string" },
    accent: { type: "string" },
    width: { type: "string" },
    compare: { type: "string" },
    serve: { type: "boolean" },
    port: { type: "string" },
    "flow-only": { type: "boolean" },
  },
  strict: true,
});
// 組み合わせの誤りは、サーバーを起動する前に知らせる。
// --flow-only を先に読むのは、--port との組み合わせを、その名前で断るため。
const flowOnly = parseFlowOnly(values);
const serveMode = parseServeMode(values);
// --serve と --flow-only は撮らないので、撮る組み合わせを作らない。
const shoots = serveMode === undefined && !flowOnly;
const scenarios = shoots ? buildScenarios(parseFilters(values)) : [];

// 基準のフォルダの書き間違いに、何分もかかる撮影の後で気づかないよう、撮る前に確かめる。
const baselineDir =
  values.compare === undefined ? undefined : resolve(values.compare);
if (
  baselineDir !== undefined &&
  !(await stat(baselineDir).then(
    (info) => info.isDirectory(),
    () => false,
  ))
) {
  throw new Error(`Baseline folder not found: ${baselineDir}`);
}

// 重い実行は、マシン全体で1つずつ流す。待つ仕組みは tools/run-queue/ にある。
// 鍵は、プロセスが終わるときに自動で返る。`--serve` だけは、見本の流れが終わったところで返す。
const lease = await enterHeavyRun({
  label: ["ui-check", ...Bun.argv.slice(2)].join(" "),
  cwd: REPO_ROOT,
});

const outDir = join(
  REPO_ROOT,
  ".ui-check",
  new Date().toISOString().replaceAll(":", "-"),
);
// --serve と --flow-only は、画像を保存しないので、フォルダも作らない。
if (shoots) await mkdir(outDir, { recursive: true });

const errors: string[] = [];

function reportPageErrors(): void {
  if (errors.length === 0) return;
  console.error("Console errors on the page:");
  for (const error of errors) console.error(`  ${error}`);
}

let current = "";
// 撮った画像の名前(撮った順)ごとの、撮るたびに変わる表示の矩形。比べるときと、masks.json に使う。
const masks: Masks = {};
// 撮る直前までに落ち着かなかった画像の名前(撮った順)。最後に一覧で知らせる。
const unsettled: string[] = [];
let root: string | undefined;
let fakes: Fakes | undefined;
// 偽のレジストリと、外への通信の見張りを止める関数。後片付けが止める。
let stopRegistry: (() => Promise<void>) | undefined;
let stopGuard: (() => Promise<void>) | undefined;

// サーバー、眠っている偽の claude と偽の caffeinate、一時フォルダを片付ける。何度呼んでも、片付けは1回だけ行う。
const cleanup = (() => {
  let done: Promise<void> | undefined;
  return () => {
    done ??= (async () => {
      await stopServer?.();
      await stopRegistry?.();
      await stopGuard?.();
      if (fakes !== undefined) await killSleepers(fakes);
      if (root !== undefined) await rm(root, { recursive: true, force: true });
    })();
    return done;
  };
})();

// 止められたあとか。--serve で、サーバーが勝手に終わったのと見分けるために持つ。
let interrupted = false;
// --serve で、URL を出して起動したままにしている間か。この間に止められるのは、決まった終わり方である。
let serving = false;

// Ctrl-C などで止められても、片付けてから慣例の終了コード(128 + シグナル番号)で終わる。
// 起動したままにしている間に止められたときは、決まった終わり方なので、終了コードは 0 にする。
for (const [signal, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
  ["SIGHUP", 129],
] as const) {
  process.on(signal, () => {
    interrupted = true;
    // 起動したままにしている間は、終了コードが 0 で、何も出さないと、自分で終わったのか、止められたのか見分けられない。止めた合図を出す。
    if (serving) console.log(`Stopped by ${signal}.`);
    void cleanup().finally(() => process.exit(serving ? 0 : code));
  });
}

try {
  // 偽物、origin、DB、データの置き場を、1つの一時フォルダにまとめる。片付けで丸ごと消すため。
  root = await mkdtemp(join(tmpdir(), "afk-ui-check-"));
  const realGit = Bun.which("git");
  if (realGit === null) throw new Error("git is not on the PATH");
  fakes = await writeFakes(join(root, "fakes"), realGit);
  await createOrigins(fakes);
  // npm のレジストリは偽物に向け、外へ出ようとする通信は見張りに届かせる。足した依存の確かめが、本物のレジストリに出ないため。
  const registry = startFakeRegistry();
  stopRegistry = registry.stop;
  const guard = await startNetworkGuard();
  stopGuard = guard.stop;
  // 許す環境変数は、--serve でも同じ。変わるのは、--port を渡したときのポートだけである。
  const env = serverEnv(
    root,
    fakes.bin,
    process.env,
    { registryUrl: registry.url, guardUrl: guard.url },
    serveMode?.port,
  );
  // サーバーは gitleaks を PATH から探し、見つからなければ着手しない。見本の流れが待ちきれずに時間切れになる前に、理由を出して止める。
  if (Bun.which("gitleaks", { PATH: env.PATH ?? "" }) === null) {
    throw new Error("gitleaks is not on the PATH");
  }
  let url = (await startServer(env)).url;
  await assertIsolatedLogin(url, root);
  const restart = async () => {
    await stopServer?.();
    url = (await startServer(env)).url;
    return url;
  };
  // 項目の追加元を `audit` に書き換える。画面と API の入口は、追加元を `audit` にできないので、見本の DB を直に書く。
  const databasePath = env.DATABASE_PATH;
  if (databasePath === undefined) throw new Error("DATABASE_PATH is not set");
  const markAsAudit = (workItemId: string) => {
    const database = new Database(databasePath);
    try {
      database.run("PRAGMA busy_timeout = 5000");
      database.run("UPDATE work_items SET source = 'audit' WHERE id = ?", [
        workItemId,
      ]);
    } finally {
      database.close();
    }
  };
  const seedAuditHistory = () => seedAuditHistoryAt(databasePath, new Date());
  const seedStatsHistory = () => seedStatsHistoryAt(databasePath, new Date());
  const seedAuditableItem = (target: {
    readonly productId: string;
    readonly repository: string;
  }) => seedAuditableItemAt(databasePath, new Date(), target);
  const seedStoppedItem = (target: {
    readonly id: string;
    readonly productId: string;
    readonly repository: string;
  }) => seedStoppedItemAt(databasePath, new Date(), target);
  const chooseRoutedPattern = (
    workItemId: string,
    choice: Parameters<typeof chooseRoutedPatternAt>[2],
  ) => chooseRoutedPatternAt(databasePath, workItemId, choice);
  if (!shoots) {
    // 撮らずに、見本の流れを流す。
    const result = await seedAndRun({
      url,
      fakes,
      restart,
      markAsAudit,
      seedAuditHistory,
      seedStatsHistory,
      seedAuditableItem,
      seedStoppedItem,
      chooseRoutedPattern,
    });
    if (flowOnly) {
      // 流れが通るかだけを確かめる。通常の実行の終わりと同じ確かめをして、片付けてから終わる。
      // ブラウザは開かない。ここで終わるので、下の撮影には進まない。
      // 修正の実行を進行中にする段階も、撮影では通るので、ここで通す。後から見る画面がないので、状態が変わってよい。
      await result.startRevision();
      await stopServer?.();
      await assertSleepersStopped(fakes);
      assertNoOutsideRequests(guard);
      await cleanup();
      console.log("The seeded flow passed.");
      process.exit(0);
    }
    // --serve は、修正の実行を進行中にする `startRevision` を呼ばない。
    // 呼ぶと `running` を一時停止するので、人が見る画面の状態が変わってしまう。
    // 見本の流れで、外へ出ようとした通信があれば、見本を使わせずに失敗にする。
    assertNoOutsideRequests(guard);
    // 見本を起こしたまま人が見る間は、長く続く。ほかの重い実行を待たせないよう、流し終えたところで返す。
    lease.release();
    for (const line of formatServeReport(result.url, seededPaths(result.ids))) {
      console.log(line);
    }
    serving = true;
    // 止められたら、上のシグナルの処理が片付けて終わる。サーバーが勝手に終わったときだけ、ここで失敗にする。
    await serverExited;
    if (!interrupted) throw new Error("The server exited while serving");
    await new Promise<never>(() => {});
  }
  // 0件の画面を撮り終えてから、最初に見本が要る撮影の前で一度だけ、見本を登録して実行を流す。
  let seeded: SeededIds | undefined;
  // 修正の実行が進行中になる状態へ移す関数。移した後は undefined に戻し、2回は呼ばない。
  let startRevision: (() => Promise<void>) | undefined;
  {
    await using view = new Bun.WebView({
      console: (type, ...args) => {
        if (type === "error") {
          errors.push(`${current}: ${args.map(describeArg).join(" ")}`);
        }
      },
    });
    for (const scenario of scenarios) {
      current = scenarioName(scenario);
      if (scenario.data !== "empty" && seeded === undefined) {
        const result = await seedAndRun({
          url,
          fakes,
          restart,
          markAsAudit,
          seedAuditHistory,
          seedStatsHistory,
          seedAuditableItem,
          seedStoppedItem,
          chooseRoutedPattern,
        });
        url = result.url;
        seeded = result.ids;
        startRevision = result.startRevision;
      }
      // 修正の実行が進行中の画面は、ほかを撮り終えた後に撮る。見本の流れは、そのために枠を空ける。
      if (scenario.data === "revising") {
        await startRevision?.();
        startRevision = undefined;
      }
      const path =
        seeded === undefined
          ? scenario.path
          : resolvePath(scenario.path, seeded);
      const file = join(outDir, `${current}.png`);
      const captured = await capture(view, url, path, scenario, outDir);
      await Bun.write(file, captured.image);
      masks[current] = captured.masks;
      if (!captured.settled) unsettled.push(current);
      console.log(file);
    }
  }
  // --compare の有無にかかわらず書く。どの実行も、後で基準に使えるようにするため。
  await Bun.write(join(outDir, MASKS_FILE), JSON.stringify(masks, null, 2));
  // 眠っている偽の claude と偽の caffeinate は、サーバーを止めると一緒に止まるはず。片付けの前に確かめる。
  await stopServer?.();
  if (seeded !== undefined) await assertSleepersStopped(fakes);
  // 撮り終えるまでに、サーバーが外へ出ようとしていれば、失敗にする。
  assertNoOutsideRequests(guard);
} catch (error) {
  // 途中で失敗しても、それまでに集めたページの errors を先に見せる。
  reportPageErrors();
  throw error;
} finally {
  await cleanup();
}

if (baselineDir !== undefined) {
  try {
    console.log(
      formatReport(
        await compareWithBaseline(baselineDir, outDir, masks),
        baselineDir,
      ),
    );
  } catch (error) {
    // 比べる途中で失敗しても、撮る間に集めたページの errors を先に見せる。
    reportPageErrors();
    throw error;
  }
}

// 落ち着かなかった画像は、1つの一覧にして知らせる。失敗にはしない。
const unsettledText = unsettledReport(unsettled, scenarios.length);
if (unsettledText !== undefined) console.warn(unsettledText);

if (errors.length > 0) {
  reportPageErrors();
  process.exit(1);
}

console.log(`${scenarios.length} screenshots in ${outDir}`);
