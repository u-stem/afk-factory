import { type CommandSpec, type ParsedArgs, takeOptional } from "@/cli/command";
import { readPeriod, SINCE_OPTION, UNTIL_OPTION } from "@/cli/commands/period";
import { JSON_OPTION } from "@/cli/commands/shared";
import { type Context, printJson, println } from "@/cli/context";
import { failure, usageError } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import { excerpt } from "@/cli/lib/text";
import {
  renderAuditProposalEvidence,
  renderAuditProposals,
} from "@/cli/render/audit-proposals";
import { NUMBER_REF } from "@/cli/resolve";

// 案の番号。項目の番号と同じ書き方(`NUMBER_REF`)で読む。そのような案があるかは、サーバーの答えで決まる。
function readNumber(text: string): number {
  const match = NUMBER_REF.exec(text);
  if (match?.[1] === undefined) {
    throw usageError(
      `案の番号を読めません: ${excerpt(text)}`,
      "整数を書いてください（例: 3 か #3）。",
    );
  }
  return Number(match[1]);
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOptional(auditsCommand, args.positionals);
  const number = ref === undefined ? undefined : readNumber(ref);
  const report = await context.api.getAuditProposals(readPeriod(args));
  if (number === undefined) {
    if (context.json) return printJson(context, report);
    for (const line of renderAuditProposals(toSafe(report), context)) {
      println(context, line);
    }
    return;
  }
  const proposal = report.proposals.find((entry) => entry.number === number);
  if (proposal === undefined) {
    throw failure(
      `案 #${number} は、この期間に見つかりません。`,
      "afkctl audits で、この期間の案の番号を確かめてください。",
    );
  }
  if (context.json) return printJson(context, proposal);
  for (const line of renderAuditProposalEvidence(toSafe(proposal), context)) {
    println(context, line);
  }
}

export const auditsCommand: CommandSpec = {
  name: "audits",
  group: "ファクトリー",
  summary: "監査が挙げた、ファクトリーの改善の案（回数の多い順）",
  positionals: [{ name: "番号", optional: true }],
  options: {
    since: SINCE_OPTION,
    until: UNTIL_OPTION,
    json: JSON_OPTION,
  },
  examples: [
    ["afkctl audits", "改善の案を、挙げられた回数の多い順に見る"],
    ["afkctl audits 3", "案 #3 を挙げた監査と、見直した PR を見る"],
    [
      "afkctl audits --since 2026-12-01 --until 2026-12-06",
      "期間を決めて見る。日付は日本時間",
    ],
  ],
  run,
};
