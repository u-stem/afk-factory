/**
 * 画面を撮って確かめる道具。`bun ui-check` で動かす。
 *
 * 本番モードのサーバーを空いているポートで起動し、Bun.WebView で各画面を撮る。
 * 見本を登録する前に 0 件の一覧と設定画面を撮り、API から見本の GitHub の owner、プロダクト、作業項目を登録してから残りを撮る。
 * リポジトリの登録で GitHub に出ないよう、サーバーには偽の gh を使わせる。
 * 画像は .ui-check/<実行時刻>/ に保存する。画面で console.error が出たら失敗する。
 * 仕組みと使い方は CLAUDE.md の「フロントエンド」にある。
 */

import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { z } from "zod";

import { ACCENT_STORAGE_KEY } from "@/client/lib/accent";
import { THEME_STORAGE_KEY } from "@/client/lib/theme";

import {
  buildScenarios,
  parseFilters,
  resolvePath,
  type Scenario,
  scenarioName,
  type SeededIds,
} from "./scenarios";
import { SEED_GITHUB_OWNERS, SEED_PRODUCTS, SEED_WORK_ITEMS } from "./seed";

const REPO_ROOT = join(import.meta.dir, "..", "..");

// motion の JS で動く登場の動き(サイドバー、約 0.7 秒)は Web Animations に出ないので、
// 読み込みからこの時間がたつまで待ってから撮る。
const SETTLE_MS = 1000;

const RENDER_TIMEOUT_MS = 10_000;

// 本体側の待ちは、ページ側の待ち時間に余裕を足したもの。
// evaluate は同時に 1 つしか持てないので、ページ側で先に諦めさせて、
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

const BODY_EXCERPT_CHARS = 300;

// 偽の gh。`repo view` だけに答え、受け取った最後の引数(`owner/name`)を、そのまま正式な表記として返す。
// フォークではないものとして答える(`isFork` は false、`parent` は null)。
// `src/server/infrastructure/gh/gh-repository-lookup.ts` が呼ぶ `gh repo view --json nameWithOwner,isFork,parent -- <ref>` に合わせている。
// 問い合わせは必ず見つかるので、「ない」ときにだけ呼ばれる `gh auth status` には答えない。
// それ以外の呼び出しは、気づけるように標準エラーに出して失敗させる。
// 製品のコードには、テストのための分岐を入れない。PATH の先頭に置いて、本物の代わりに見つけさせる。
const FAKE_GH = [
  "#!/bin/sh",
  'case "$1 $2" in',
  '  "repo view")',
  "    for last; do :; done",
  `    printf '{"isFork":false,"nameWithOwner":"%s","parent":null}\\n' "$last"`,
  "    ;;",
  "  *)",
  '    echo "fake gh: unsupported call: $*" >&2',
  "    exit 2",
  "    ;;",
  "esac",
  "",
].join("\n");

// 一時フォルダに偽の gh を置き、そのフォルダを返す。
async function createFakeGh(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "afk-ui-check-gh-"));
  try {
    const file = join(folder, "gh");
    await Bun.write(file, FAKE_GH);
    await chmod(file, 0o755);
    return folder;
  } catch (error) {
    // 呼び出し側は戻り値がないと消せないので、ここで片付ける。
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}

function heightFor(width: number): number {
  return width <= 480 ? 844 : 800;
}

// 起動したサーバーを止める関数。後片付けが、通常の終わりでもシグナルでも同じ道を通るために持つ。
let stopServer: (() => Promise<void>) | undefined;

async function startServer(
  ghFolder: string,
  dataFolder: string,
): Promise<{
  url: string;
  stop: () => Promise<void>;
}> {
  // サーバーは PORT を読む。固定のポートに当たらないよう、0（OS が選ぶ空きポート）にする。
  // 実行中の Bun をそのまま使い、mise で固定した版でサーバーも動かす。
  const server = Bun.spawn([process.execPath, "src/server/main.ts"], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: "0",
      // 本番モードでは普段使う DB を開くので、撮るときは使い捨ての DB にする。
      DATABASE_PATH: ":memory:",
      // 複製と実行のフォルダも、普段使うデータの置き場に作らず、使い捨ての一時フォルダに置く。
      AFK_FACTORY_DATA_DIR: dataFolder,
      // リポジトリの登録で、本物の gh より先に偽の gh を見つけさせる。
      PATH: `${ghFolder}:${process.env.PATH ?? ""}`,
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  const stop = async () => {
    server.kill();
    await server.exited;
  };
  // 起動の途中で止められても、サーバーを残さないよう、すぐ登録する。
  stopServer = stop;

  // 起動のログに出る URL から、実際に割り当てられたポートを知る。
  const decoder = new TextDecoder();
  let output = "";
  for await (const chunk of server.stdout) {
    output += decoder.decode(chunk, { stream: true });
    const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(output)?.[0];
    if (url !== undefined) return { url, stop };
  }
  await stop();
  throw new Error(`Server exited before printing its URL:\n${output}`);
}

const createdSchema = z.object({ id: z.string() });

/**
 * API に POST して、作ったものの ID を返す。
 *
 * ブラウザを通さないので Origin などのヘッダーが付かず、API のリクエストの検査を通る。
 */
async function postForId(
  baseUrl: string,
  path: string,
  body: unknown,
  label: string,
): Promise<string> {
  const response = await fetch(new URL(path, baseUrl), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    // サーバーが止まっても、実行が止まらずに失敗にする。
    signal: AbortSignal.timeout(BACKSTOP_MS),
  });
  if (response.status !== 201) {
    throw new Error(
      `Failed to seed ${label}: ${response.status} ${await response.text()}`,
    );
  }
  return createdSchema.parse(await response.json()).id;
}

/**
 * 見本の作業項目を登録し、詳細の画面で開く最初の項目の ID を返す。
 *
 * プロダクトは、見本のプロダクトの名前から ID を引いて付ける。リポジトリは、選んだ項目だけに付ける。
 */
async function seedWorkItems(
  baseUrl: string,
  productIds: ReadonlyMap<string, string>,
): Promise<string> {
  const ids: string[] = [];
  for (const { product, repository, ...item } of SEED_WORK_ITEMS) {
    const productId = product === undefined ? null : productIds.get(product);
    if (productId === undefined) {
      throw new Error(`Unknown seed product: ${product}`);
    }
    ids.push(
      await postForId(
        baseUrl,
        "api/work-items",
        { ...item, productId, repository: repository ?? null },
        "a work item",
      ),
    );
  }
  const [first] = ids;
  if (first === undefined) throw new Error("No work item to seed");
  return first;
}

/** 見本の GitHub の owner を、登録した順に登録する。 */
async function seedGithubOwners(baseUrl: string): Promise<void> {
  for (const name of SEED_GITHUB_OWNERS) {
    await postForId(baseUrl, "api/github-owners", { name }, "a GitHub owner");
  }
}

/** 見本のプロダクトとリポジトリを登録し、登録した順に名前と ID を返す。 */
async function seedProducts(
  baseUrl: string,
): Promise<{ readonly name: string; readonly id: string }[]> {
  const seeded: { readonly name: string; readonly id: string }[] = [];
  for (const product of SEED_PRODUCTS) {
    const id = await postForId(
      baseUrl,
      "api/products",
      { name: product.name },
      "a product",
    );
    for (const repository of product.repositories) {
      await postForId(
        baseUrl,
        `api/products/${id}/repositories`,
        { repository },
        "a repository",
      );
    }
    seeded.push({ name: product.name, id });
  }
  return seeded;
}

/** 見本をすべて登録し、置き場のパスを差し替える ID を返す。 */
async function seed(baseUrl: string): Promise<SeededIds> {
  await seedGithubOwners(baseUrl);
  // 作業項目にプロダクトを付けるので、プロダクトを先に登録する。
  const products = await seedProducts(baseUrl);
  const [emptyProduct, product] = products;
  if (emptyProduct === undefined || product === undefined) {
    throw new Error("Expected two seeded products");
  }
  const workItem = await seedWorkItems(
    baseUrl,
    new Map(products.map(({ name, id }) => [name, id])),
  );
  return { workItem, product: product.id, emptyProduct: emptyProduct.id };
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

async function capture(
  view: Bun.WebView,
  baseUrl: string,
  path: string,
  scenario: Scenario,
  outDir: string,
): Promise<Blob> {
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

  const image = await view.screenshot();
  if (!(image instanceof Blob)) throw new Error("Expected a Blob screenshot");
  return image;
}

function describeArg(arg: unknown): string {
  return typeof arg === "string" ? arg : JSON.stringify(arg);
}

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    path: { type: "string" },
    theme: { type: "string" },
    accent: { type: "string" },
    width: { type: "string" },
  },
  strict: true,
});
const scenarios = buildScenarios(parseFilters(values));

const outDir = join(
  REPO_ROOT,
  ".ui-check",
  new Date().toISOString().replaceAll(":", "-"),
);
await mkdir(outDir, { recursive: true });

const errors: string[] = [];

function reportPageErrors(): void {
  if (errors.length === 0) return;
  console.error("Console errors on the page:");
  for (const error of errors) console.error(`  ${error}`);
}

let current = "";
let ghFolder: string | undefined;
let dataFolder: string | undefined;

// サーバーと一時フォルダを片付ける。何度呼んでも、片付けは1回だけ行う。
const cleanup = (() => {
  let done: Promise<void> | undefined;
  return () => {
    done ??= (async () => {
      await stopServer?.();
      for (const folder of [ghFolder, dataFolder]) {
        if (folder !== undefined) {
          await rm(folder, { recursive: true, force: true });
        }
      }
    })();
    return done;
  };
})();

// Ctrl-C などで止められても、片付けてから慣例の終了コード(128 + シグナル番号)で終わる。
for (const [signal, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
] as const) {
  process.on(signal, () => {
    void cleanup().finally(() => process.exit(code));
  });
}

try {
  ghFolder = await createFakeGh();
  dataFolder = await mkdtemp(join(tmpdir(), "afk-ui-check-data-"));
  const server = await startServer(ghFolder, dataFolder);
  {
    await using view = new Bun.WebView({
      console: (type, ...args) => {
        if (type === "error") {
          errors.push(`${current}: ${args.map(describeArg).join(" ")}`);
        }
      },
    });
    // 0 件の画面を撮り終えてから、最初に見本が要る撮影の前で一度だけ登録する。
    let seeded: SeededIds | undefined;
    for (const scenario of scenarios) {
      current = scenarioName(scenario);
      if (scenario.data === "seeded") {
        seeded ??= await seed(server.url);
      }
      const path =
        seeded === undefined
          ? scenario.path
          : resolvePath(scenario.path, seeded);
      const file = join(outDir, `${current}.png`);
      await Bun.write(
        file,
        await capture(view, server.url, path, scenario, outDir),
      );
      console.log(file);
    }
  }
} catch (error) {
  // 途中で失敗しても、それまでに集めたページの errors を先に見せる。
  reportPageErrors();
  throw error;
} finally {
  await cleanup();
}

if (errors.length > 0) {
  reportPageErrors();
  process.exit(1);
}
console.log(`${scenarios.length} screenshots in ${outDir}`);
