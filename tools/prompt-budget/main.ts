/**
 * エージェントに渡る指示の長さと上限を、表で出す道具。`bun run prompt:sizes` で動かす。
 *
 * 見るための道具なので、上限を超えていても失敗にしない。超えたら落とすのは、隣のテストである。
 */

import { join } from "node:path";

import { LIMITS } from "./limits";
import { budgetsOf, overLimitMessages, sizesTable } from "./report";
import { STANDARD_SAMPLE } from "./sample";
import { measureSampled, measureStageFiles } from "./targets";

const claudeMd = await Bun.file(
  join(import.meta.dir, "../../CLAUDE.md"),
).text();
const budgets = budgetsOf(
  new Map([...measureSampled(STANDARD_SAMPLE), ...(await measureStageFiles())]),
  LIMITS,
);
console.log(sizesTable(budgets, Array.from(claudeMd).length));
for (const message of overLimitMessages(budgets)) console.log(`\n${message}`);
