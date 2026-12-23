import { z } from "zod";

import type { ComplexFunction } from "./compare";

const REPORT = z.object({
  diagnostics: z.array(
    z.object({
      filename: z.string(),
      message: z.string(),
      labels: z.tuple([z.object({ span: z.object({ line: z.number() }) })]),
    }),
  ),
});

// 例: "async function `postFor` has a complexity of 68. Maximum allowed is 15."
const MESSAGE = /^(.+) has a complexity of (\d+)\./;

/**
 * oxlint の JSON の出力から、複雑さが上限を超えた関数を読む。
 *
 * @param output `complexity` の規則だけを流した、`--format=json` の出力。
 * @returns 上限を超えた関数。出力の順に並ぶ。
 */
export function parseReport(output: string): ComplexFunction[] {
  return REPORT.parse(JSON.parse(output)).diagnostics.map(
    ({ filename, message, labels: [{ span }] }) => {
      const [, name, complexity] = MESSAGE.exec(message) ?? [];
      // 読めない文を飛ばすと、文の形が変わったときに、検査が黙って通る。
      if (name === undefined) {
        throw new Error(`Unexpected message of oxlint: ${message}`);
      }
      return {
        path: filename,
        line: span.line,
        name,
        complexity: Number(complexity),
      };
    },
  );
}
