import { type CommandSpec, type ParsedArgs, stringOption } from "@/cli/command";
import { readPeriod, SINCE_OPTION, UNTIL_OPTION } from "@/cli/commands/period";
import { fieldErrorsFailure, JSON_OPTION } from "@/cli/commands/shared";
import {
  advise,
  type Context,
  printJson,
  println,
  printSuccess,
} from "@/cli/context";
import { failure, usageError } from "@/cli/errors";
import { toSafe } from "@/cli/lib/safe";
import { excerpt } from "@/cli/lib/text";
import {
  renderAuditProposalEvidence,
  renderAuditProposals,
} from "@/cli/render/audit-proposals";
import type { AuditProposalTreatment } from "@/shared/api-types";
import { COMMAND_NAME } from "@/shared/app-name";
import { AUDIT_TREATMENT_LABELS } from "@/shared/audit-proposal-text";
import { workItemRef } from "@/shared/work-item-ref";

// 扱いを変える語と、その語が選ぶ扱い。画面の選択肢(未決、対応する、見送る)の順に並べる。
const ACTIONS = {
  reopen: "open",
  accept: "accepted",
  dismiss: "dismissed",
} as const satisfies Record<string, AuditProposalTreatment>;

type Action = keyof typeof ACTIONS;

function isAction(word: string): word is Action {
  return Object.hasOwn(ACTIONS, word);
}

// 扱いを変えたあとの助言。頼みの文にどう効くかを、1行で伝える。未決に戻したときは、助言しない。
// 「対応する」は、タスクを作ったかで、続きの助言が変わる(`NO_ITEM_ADVICE`)。
const ADVICE: Readonly<Record<AuditProposalTreatment, string | undefined>> = {
  open: undefined,
  accepted: "次の監査の指示で、提案の一覧の先頭に載ります。",
  dismissed:
    "次の監査の指示には載せません。同じ題が挙がったら、回数だけ増えます。",
};

// 「対応する」にしたが、タスクを作らなかったときの助言。作るのは、設定に行き先があり、提案に生きているタスクがないときだけである。
const NO_ITEM_ADVICE =
  "タスクは、この操作では作っていません。作るのは、設定の「提案のタスクの行き先」があり、提案に生きているタスクがないときです。";

const PROPOSAL_REF = /^#?(\d+)$/;

// 提案の番号。`3` と `#3` のどちらも受ける。タスクの番号(`AFK-3`)とは、別の番号である。そのような提案があるかは、サーバーの答えで決まる。
function readNumber(text: string): number {
  const match = PROPOSAL_REF.exec(text);
  if (match?.[1] === undefined) {
    throw usageError(
      `提案の番号を読めません: ${excerpt(text)}`,
      "整数を書いてください（例: 3 か #3）。",
    );
  }
  return Number(match[1]);
}

// 扱いを変える。提案の番号は、期間にかかわらず、いまある提案を指す。
async function setTreatment(
  action: Action,
  numberText: string | undefined,
  args: ParsedArgs,
  context: Context,
): Promise<void> {
  if (numberText === undefined) {
    throw usageError("<番号> を指定してください。");
  }
  if (
    stringOption(args, "since") !== undefined ||
    stringOption(args, "until") !== undefined
  ) {
    throw usageError(
      "--since と --until は、扱いを変えるときは使えません。",
      "提案の番号は、期間にかかわらず今ある提案を指します。",
    );
  }
  const number = readNumber(numberText);
  const treatment = ACTIONS[action];
  const result = await context.api.setAuditProposalTreatment(number, treatment);
  if (result.kind === "not_found") {
    throw failure(
      `提案 #${number} は見つかりません。`,
      `${COMMAND_NAME} audits で提案の番号を確認してください。`,
    );
  }
  if (result.kind === "invalid") {
    // 扱いは変えていない。作るタスクが、タスクの決まりに合わなかった。
    throw fieldErrorsFailure(toSafe(result.errors));
  }
  const { workItem } = result;
  if (context.json) {
    return printJson(context, {
      number,
      treatment,
      ...(workItem === undefined ? {} : { workItem }),
    });
  }
  printSuccess(
    context,
    `提案 #${number} の扱いを「${AUDIT_TREATMENT_LABELS[treatment]}」にしました。`,
  );
  if (workItem !== undefined) {
    printSuccess(
      context,
      `提案 #${number} のタスク ${workItemRef(workItem.number)} を作りました。`,
    );
  }
  const advice = ADVICE[treatment];
  if (advice !== undefined) advise(context, advice);
  if (treatment === "accepted" && workItem === undefined) {
    advise(context, NO_ITEM_ADVICE);
  }
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const [first, second] = args.positionals;
  if (first !== undefined && isAction(first)) {
    return setTreatment(first, second, args, context);
  }
  if (second !== undefined) {
    throw usageError(`余分な引数があります: ${excerpt(second)}`);
  }
  const number = first === undefined ? undefined : readNumber(first);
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
      `提案 #${number} は、この期間に見つかりません。`,
      `${COMMAND_NAME} audits でこの期間の提案の番号を確認してください。`,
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
  summary: "監査が挙げた提案を見る。扱いを選ぶ",
  positionals: [
    {
      name: "番号|accept|dismiss|reopen",
      optional: true,
      candidates: [
        { value: "accept", note: "提案を、対応するにする" },
        { value: "dismiss", note: "提案を、見送るにする" },
        { value: "reopen", note: "提案を、未決に戻す" },
      ],
    },
    { name: "番号", optional: true },
  ],
  options: {
    since: SINCE_OPTION,
    until: UNTIL_OPTION,
    json: JSON_OPTION,
  },
  examples: [
    [`${COMMAND_NAME} audits`, "提案を、挙げられた回数の多い順に見る"],
    [`${COMMAND_NAME} audits 3`, "提案 #3 を挙げた監査と、見直した PR を見る"],
    [
      `${COMMAND_NAME} audits --since 2026-12-01 --until 2026-12-06`,
      "期間を決めて見る。日付は日本時間",
    ],
    [`${COMMAND_NAME} audits accept 3`, "提案 #3 に対応すると決める"],
    [`${COMMAND_NAME} audits dismiss 3`, "提案 #3 を見送る"],
    [`${COMMAND_NAME} audits reopen 3`, "提案 #3 を未決に戻す"],
  ],
  run,
};
