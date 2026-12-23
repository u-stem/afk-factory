/**
 * 関数の複雑さを、上限と記録に照らす検査。`bun run check` と CI が流す。
 */

import { complexityProblems } from "./compare";
import { MAX_COMPLEXITY, RECORDED } from "./limits";
import { measureComplexity } from "./measure";

const problems = complexityProblems(
  await measureComplexity(process.cwd(), MAX_COMPLEXITY),
  RECORDED,
);
if (problems.length > 0) {
  console.error(
    [
      ...problems,
      "",
      `A function may have a complexity of up to ${MAX_COMPLEXITY}, or the value recorded in tools/complexity/limits.ts.`,
      "Split a function that grew into parts that can be read on their own, each within the limit. Do not raise the record or suppress the rule.",
    ].join("\n"),
  );
  process.exitCode = 1;
}
