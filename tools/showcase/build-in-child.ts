/**
 * 見本を、子のプロセスで作る。`bun preview` と e2e が使う。
 *
 * 動かし続ける親のプロセスは `--hot` ではないので、DB の作りが変わった後も、いつも今の保存先のコードで書くには、
 * 子のプロセス(`build-cli.ts`)で作る必要がある。
 */

import { join } from "node:path";

import { z } from "zod";

// 見本を作る道具の出力。開ける画面のパスだけを読む。
const buildOutput = z.object({
  paths: z.array(z.object({ template: z.string(), path: z.string() })),
});

/** 子のプロセスが出した、開ける画面のパス。 */
export type BuiltShowcase = z.infer<typeof buildOutput>;

/**
 * 見本を子のプロセスで作る。
 *
 * @param root 見本を置く、新しい一時フォルダ。
 * @param repoRoot リポジトリの根。子のプロセスの作業フォルダにする。
 * @returns 開ける画面のパス。子が失敗したときは投げる。
 */
export async function buildShowcaseInChild(
  root: string,
  repoRoot: string,
): Promise<BuiltShowcase> {
  // 子は `process.execPath` で起こす。Node で動いていると、子が Bun の API で落ち、原因の分からないエラーになる。
  if (process.versions.bun === undefined) {
    throw new Error(
      "The showcase must be built under Bun: run the e2e with `bun run e2e` or `bunx --bun playwright test`",
    );
  }
  const built = Bun.spawn(
    [process.execPath, join(repoRoot, "tools/showcase/build-cli.ts"), root],
    { cwd: repoRoot, stdout: "pipe", stderr: "inherit" },
  );
  const [code, output] = await Promise.all([
    built.exited,
    new Response(built.stdout).text(),
  ]);
  if (code !== 0)
    throw new Error(`Building the showcase failed (exit code ${code})`);
  return buildOutput.parse(JSON.parse(output));
}
