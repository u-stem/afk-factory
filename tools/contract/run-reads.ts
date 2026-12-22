// 読み出しを1つずつ流し、結果と、gh が返した答えを控える。
// 中継ぎ(`guard.ts`)が、呼び出しごとに1つのファイルを、控えのフォルダに書く。

import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { shellQuote } from "@tools/fakes/fakes";
import { z } from "zod";

import { takeSchemaIssues } from "./schema-issues";

const GUARD = join(import.meta.dir, "guard.ts");

const captureSchema = z.object({
  args: z.array(z.string()),
  stdout: z.string().optional(),
  exitCode: z.number().optional(),
  refusal: z.string().optional(),
});

/** 中継ぎが控えた、1回の呼び出し。 */
export type Call = z.infer<typeof captureSchema>;

/** 1つの読み出しの結果。 */
export type ReadResult = {
  readonly name: string;
  /** 読めなかった理由。読めたら undefined。 */
  readonly failure: string | undefined;
  /** 失敗したスキーマのパス。読めても、一部の要素を落としたときは入る。 */
  readonly schemaIssues: readonly string[];
  readonly calls: readonly Call[];
};

/**
 * 中継ぎを動かすコマンドを、置き場に書く。アダプターは、これを gh として動かす。
 *
 * @param folder 置き場。なければ作る。
 * @param target 中継ぎが呼び出しを渡す先の gh。
 * @returns 書いたコマンドと、控えのフォルダ。
 */
export function placeGuard(folder: string, target: string) {
  const captureDir = join(folder, "captures");
  mkdirSync(captureDir, { recursive: true });
  const command = join(folder, "gh");
  const words = [process.execPath, GUARD, target, captureDir].map(shellQuote);
  writeFileSync(command, `#!/bin/sh\nexec ${words.join(" ")} "$@"\n`);
  chmodSync(command, 0o700);
  return { command, captureDir };
}

function takeCalls(captureDir: string): Call[] {
  return readdirSync(captureDir).map((file) => {
    const path = join(captureDir, file);
    const call = captureSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    // 答えは、他人の文を含むので、読んだらすぐ消す。
    rmSync(path);
    return call;
  });
}

/**
 * 読み出しを流す道具を作る。結果は、`results` に順に溜まる。
 *
 * @param captureDir 中継ぎの控えのフォルダ。
 */
export function createReadRunner(captureDir: string) {
  const results: ReadResult[] = [];

  // `problem` は、値を見て、読めなかった理由を返す。読めたら undefined。
  async function read<T>(
    name: string,
    run: () => Promise<T>,
    problem: (value: T) => string | undefined,
  ): Promise<T | undefined> {
    takeSchemaIssues();
    let value: T | undefined;
    let failure: string | undefined;
    try {
      value = await run();
      failure = problem(value);
    } catch (error) {
      // 例外の文は、答えの中身を含みうるので、種類だけを出す。
      failure = `threw ${error instanceof Error ? error.name : "an error"}`;
    }
    const calls = takeCalls(captureDir);
    const refused = calls.find((call) => call.refusal !== undefined);
    if (refused !== undefined) {
      failure = `blocked by the guard: ${refused.refusal}`;
    }
    results.push({
      name,
      failure,
      schemaIssues: takeSchemaIssues(),
      calls,
    });
    return value;
  }

  return { read, results };
}

/** 読み出しを流す道具。 */
export type ReadRunner = ReturnType<typeof createReadRunner>;
