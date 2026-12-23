import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ComplexFunction } from "./compare";
import { parseReport } from "./report";

// `bunx` は、探すフォルダに oxlint がないと npm から取りに行くので、入れたものを直に動かす。
const OXLINT = join(import.meta.dir, "../../node_modules/.bin/oxlint");

/**
 * 複雑さが上限を超えた関数を、oxlint で探す。テストと、テストだけが使う補助は見ない。
 *
 * 上限は `.oxlintrc.json` に書かない。書くと、記録した関数も lint で落ちるためである。
 * リポジトリのほかの場所には lint の設定を置かない決まりなので、一時フォルダに書いて渡す。
 *
 * @param root 探すフォルダ。git が無視するファイルは見ない。
 * @param max 複雑さの上限。
 * @returns 上限を超えた関数。パスは `root` から始まる。
 */
export async function measureComplexity(
  root: string,
  max: number,
): Promise<ComplexFunction[]> {
  const folder = await mkdtemp(join(tmpdir(), "complexity-"));
  try {
    const config = join(folder, "config.json");
    await Bun.write(
      config,
      JSON.stringify({
        plugins: ["eslint"],
        categories: { correctness: "off" },
        rules: { complexity: ["warn", { max }] },
      }),
    );
    const child = Bun.spawn(
      [
        process.execPath,
        OXLINT,
        `--config=${config}`,
        "--format=json",
        "--ignore-pattern=**/*.test.*",
        "--ignore-pattern=**/*.test-support.*",
        ".",
      ],
      { cwd: root, stdin: "ignore", stdout: "pipe", stderr: "inherit" },
    );
    const output = await new Response(child.stdout).text();
    // 上限を超えた関数は警告なので、見つかっても 0 で終わる。0 でなければ、測れていない。
    // 出力は、記録した関数の警告に埋もれて読めないので、載せない。
    const exitCode = await child.exited;
    if (exitCode !== 0) {
      throw new Error(
        `oxlint failed (exit code ${exitCode}). Run "bunx oxlint" to see why.`,
      );
    }
    return parseReport(output);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
