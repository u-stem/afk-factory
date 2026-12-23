// 木の写しに変異を1つずつ当てて、型検査を流す。

import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { applyMutant, type MutantCheck } from "./exclude";
import { stopTree, watchDescendants } from "./processes";

// 並べる型検査の数。1つに1つの写しを使う。
const COPIES = 3;

// Stryker と同じく、道具の側の依存から解決する。`bin` は公開されていないので、package.json からの相対で求める。
const TSC = fileURLToPath(
  new URL("bin/tsc", import.meta.resolve("typescript/package.json")),
);

/** 木の直下で型検査を起こす関数。誤りは、標準出力に書かせる。子は、呼ぶ側が止める。 */
export type StartTypecheck = (
  tree: string,
) => Bun.Subprocess<"ignore", "pipe", "ignore">;

/**
 * `tsc --noEmit` を Bun で起こす。
 *
 * `bunx tsc` は、入口が `node` を呼ぶので使わない。`detached` にしない理由は、`startStryker` と同じである。
 *
 * @param tree 調べる木の直下。
 * @returns 起こした子。
 */
export const startTypecheck: StartTypecheck = (tree) =>
  Bun.spawn(
    [
      process.execPath,
      "--bun",
      TSC,
      "--noEmit",
      // tsc は、1つでも複数のコアを使う。並べて流すと取り合い、1つずつ流すより遅くなりうる。
      "--singleThreaded",
      // 色が付くと、`error TS` の間に制御文字が入る。
      "--pretty",
      "false",
      // 使われなくなっただけの誤りは、足りないテストを隠す。リポジトリの設定が有効にしていても、切る。
      "--noUnusedLocals",
      "false",
      "--noUnusedParameters",
      "false",
    ],
    { cwd: tree, stdio: ["ignore", "pipe", "ignore"] },
  );

/** 型検査の用意に渡すもの。 */
export type TypecheckInput = {
  /** 流す木の直下。`node_modules` を、写しから使う。 */
  readonly root: string;
  /** 流す木の HEAD の tar。 */
  readonly archive: string;
  /** 写しを置く一時フォルダ。消すのは、呼ぶ側である。 */
  readonly workDir: string;
  readonly start: StartTypecheck;
  /** 締め切りか中断を伝える。届いたら、流している型検査を止める。 */
  readonly signal: AbortSignal;
};

async function extract(archive: string, tree: string): Promise<void> {
  mkdirSync(tree);
  const tar = Bun.spawn(["tar", "-xf", archive, "-C", tree], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  if ((await tar.exited) !== 0) throw new Error("tar failed.");
}

async function typecheck(
  tree: string,
  start: StartTypecheck,
  signal: AbortSignal,
): ReturnType<MutantCheck> {
  if (signal.aborted) return "unknown";
  const stopped = Promise.withResolvers<undefined>();
  const onAbort = () => stopped.resolve(undefined);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    const child = start(tree);
    const finished = await Promise.race([
      Promise.all([child.exited, new Response(child.stdout).text()]),
      stopped.promise,
    ]);
    if (finished === undefined) {
      // tsc は、本体を別のプロセスで動かす。子が生きている間に調べれば、本体もたどれる。
      await stopTree(child, watchDescendants(child.pid));
      return "unknown";
    }
    const [exitCode, output] = finished;
    if (exitCode === 0) return "passed";
    // 起動の失敗や異常終了を、型の誤りに数えない。
    return /\berror TS\d/.test(output) ? "caught" : "unknown";
  } catch (error) {
    // この1件だけを残し、ほかの変異は続けて確かめる。
    console.error("The type check could not run.", error);
    return "unknown";
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

/**
 * 木の写しを作り、変異を確かめる関数を用意する。
 *
 * @param input 流す木、その tar、一時フォルダ、型検査の起こし方、中断。
 * @returns 写しごとの関数。変異なしの型検査が通らないか、その前に中断が届けば、空になる。
 * @throws 写しを作れないとき。
 */
export async function prepareChecks({
  root,
  archive,
  workDir,
  start,
  signal,
}: TypecheckInput): Promise<readonly MutantCheck[]> {
  const trees = Array.from({ length: COPIES }, (_, index) =>
    join(workDir, `tree-${index}`),
  );
  for (const tree of trees) {
    await extract(archive, tree);
    symlinkSync(join(root, "node_modules"), join(tree, "node_modules"));
  }
  const [first] = trees;
  if (
    first === undefined ||
    (await typecheck(first, start, signal)) !== "passed"
  ) {
    return [];
  }
  return trees.map((tree): MutantCheck => async (path, mutant) => {
    const file = join(tree, path);
    const source = await Bun.file(file).text();
    await Bun.write(file, applyMutant(source, mutant));
    try {
      return await typecheck(tree, start, signal);
    } finally {
      await Bun.write(file, source);
    }
  });
}
