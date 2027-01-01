/**
 * MCP の入口の `approve_document` が、承認を送ってよいかを決める。
 *
 * 画面は、見せた文書と見本の上で承認を押させる。この入口では、見せたことにする代わりに、読んだ版の指紋と印を送らせる。
 * 分類と理由は、`docs/development/entries.md` の「出す基準」にある。
 */
import { z } from "zod";

import { OVERVIEW_QUESTIONS_MAX } from "@/server/domain/design-overview";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import type { ConflictReason } from "@/server/presentation/conflict-reasons";
import {
  type McpAnswerChoice,
  type McpGate,
  type McpGateRules,
  type McpGateState,
  type McpQuestion,
  type McpRun,
  mockupSealOf,
  questionsDigestOf,
  toQuestions,
} from "@/server/presentation/mcp-gate-view";
import type { ApprovedDocuments } from "@/server/presentation/mcp-results";
import { idInput } from "@/server/presentation/mcp-tool-parts";
import { visibleText } from "@/server/presentation/mcp-unseen-text";
import { GATE_ANSWER_MAX_LENGTH } from "@/server/presentation/request-limits";
import type { InvalidType } from "@/server/presentation/responses/errors";
import { documentDigest, textWithin } from "@/server/presentation/schemas/runs";

const questionNumber = z
  .int()
  .positive()
  .describe("The number of the question.");

const answerInput = z.union([
  z.strictObject({
    question: questionNumber,
    option: z.int().positive().describe("The number of the chosen option."),
  }),
  z.strictObject({
    question: questionNumber,
    text: textWithin(GATE_ANSWER_MAX_LENGTH).describe(
      "An answer on one line, stating your own judgement in your own words. Do not copy sentences from the documents.",
    ),
  }),
]);

/** `approve_document` の入力。 */
export const approvalInput = z.strictObject({
  ...idInput.shape,
  digest: documentDigest.describe(
    "digest of get_waiting_document, for the version that you read.",
  ),
  // 指紋の2つは、`get_waiting_document` の null を、そのまま渡せる。
  requirementsDigest: documentDigest
    .nullish()
    .describe(
      "requirementsDigest of get_waiting_document. Required when it is not null.",
    ),
  questionsDigest: documentDigest
    .nullish()
    .describe(
      "questionsDigest of get_waiting_document. Required when it is not null.",
    ),
  answers: z
    .array(answerInput)
    .max(OVERVIEW_QUESTIONS_MAX)
    .optional()
    .describe(
      "Answers to the questions of the design. A question that you leave out gets its recommended option.",
    ),
  mockup: z
    .string()
    .optional()
    .describe(
      "mockup of get_design_mockup, for the version that you read. Required when a mockup was drawn.",
    ),
});

type ApprovalInput = Omit<z.infer<typeof approvalInput>, "id">;

type Answer = z.infer<typeof answerInput>;

/** 承認を送ってよいかの判断。 */
export type ApprovalJudgement =
  | {
      /** 読んだ版は、もう承認されている。何も送らずに、成功にする。 */
      readonly kind: "already";
      readonly approved: ApprovedDocuments;
      readonly splitChildren: number;
    }
  | { readonly kind: "refused"; readonly reason: ConflictReason }
  | { readonly kind: "invalid"; readonly errors: readonly InvalidType[] }
  | {
      readonly kind: "approve";
      readonly gate: McpGate;
      /** 一緒に承認する要件の指紋。なければ undefined。 */
      readonly requirementsDigest: string | undefined;
      /** 送る答え。`question` は、問いの位置(0から)。 */
      readonly answers: readonly {
        readonly question: number;
        readonly answer: string;
      }[];
      /** 答えずに承認する、意味のある問いの番号(1から)。 */
      readonly unanswered: readonly number[];
      /** 承認で分けるサブタスクの数。 */
      readonly splitChildren: number;
      /** 読んだ問いの数。送るまでに問いが足されたら、ユースケースが断る。 */
      readonly questionCount: number;
    };

const refused = (reason: ConflictReason): ApprovalJudgement => ({
  kind: "refused",
  reason,
});

const splitChildrenOf = (run: McpRun): number =>
  run.design?.split?.children.length ?? 0;

// その指紋の版を承認した記録か。
const isApproved = (
  content: McpRun["requirements"] | McpRun["design"],
  digest: string | null | undefined,
): boolean =>
  content !== null && content.digest === digest && content.approvedAt !== null;

// 一番新しい実行に、読んだ版を承認した記録があるか。前の実行の承認は、今の判断ではないので、見ない。
// 要件と設計を一緒に承認した呼び出しのやり直しには、初めの呼び出しと同じものを承認済みと返す。その要件は、前の実行の行にもありうる。
function approvedAlready(
  runs: readonly McpRun[],
  { digest, requirementsDigest }: ApprovalInput,
): ApprovalJudgement | undefined {
  const [latest] = runs;
  if (latest === undefined) return undefined;
  if (isApproved(latest.requirements, digest)) {
    return { kind: "already", approved: "requirements", splitChildren: 0 };
  }
  if (!isApproved(latest.design, digest)) return undefined;
  const together = runs.some((run) =>
    isApproved(run.requirements, requirementsDigest),
  );
  return {
    kind: "already",
    approved: together ? "requirements_and_design" : "design",
    splitChildren: splitChildrenOf(latest),
  };
}

// 描けた見本があれば、今の版の印を送っているか。読んでいない見本を、承認させない。
function hasReadMockup(
  useCases: Pick<ApiUseCases, "readDesignMockup">,
  id: string,
  gate: McpGate,
  seal: string | undefined,
): boolean {
  if (gate.document !== "design" || gate.content.mockup?.outcome !== "drawn") {
    return true;
  }
  const read = useCases.readDesignMockup(id, gate.run.id);
  return read !== undefined && seal === mockupSealOf(read.html);
}

// 番号で受けた答えを、問いごとの並びにする。ない番号、同じ問いへの2つ目、ない選択肢は、入力の誤りにする。
function givenByQuestion(
  questions: readonly McpQuestion[],
  answers: readonly Answer[],
): {
  readonly given: ReadonlyMap<number, Answer>;
  readonly errors: readonly InvalidType[];
} {
  const given = new Map<number, Answer>();
  const errors: InvalidType[] = [];
  const invalid = (index: number, key: string) =>
    errors.push({ field: `answers.${index}.${key}`, code: "invalid_type" });
  answers.forEach((answer, index) => {
    const asked = questions[answer.question - 1];
    if (asked === undefined || given.has(answer.question)) {
      invalid(index, "question");
    } else if ("option" in answer && answer.option > asked.options.length) {
      invalid(index, "option");
    } else {
      given.set(answer.question, answer);
    }
  });
  return { given, errors };
}

// 選択肢と同じ文を書いた答えは、その選択肢を選んだものにする。書き直しが要る選択肢を、文で通さないため。
function choiceOf(
  rules: McpGateRules,
  question: McpQuestion,
  answer: Answer | undefined,
): McpAnswerChoice {
  if (answer === undefined) return rules.startingChoice(question);
  if ("option" in answer) return { choice: answer.option - 1, own: "" };
  const text = answer.text.trim();
  // 選択肢は、見える分だけを返しているので、見える分どうしで照らす。見えない文字を持つ選択肢が、自分の文の扱いになって、断りを抜けないため。
  const same = question.options.findIndex(
    (option) => visibleText(option).trim() === visibleText(text).trim(),
  );
  return same === -1 ? { choice: "own", own: text } : { choice: same, own: "" };
}

const questionsOf = (gate: McpGate): readonly McpQuestion[] =>
  gate.document === "design" ? (gate.content.overview?.questions ?? []) : [];

// 問いがあるのに、読んだ版の印がないか違うか。
function hasUnreadQuestions(
  questions: readonly McpQuestion[],
  read: string | null | undefined,
): boolean {
  const current = questionsDigestOf(toQuestions(questions));
  return current !== null && read !== current;
}

// 答えを確かめて、画面と同じ決まりで送るものを作る。
function withAnswers(
  rules: McpGateRules,
  gate: McpGate,
  answers: readonly Answer[],
  requirementsDigest: string | undefined,
): ApprovalJudgement {
  const questions = questionsOf(gate);
  const { given, errors } = givenByQuestion(questions, answers);
  if (errors.length > 0) return { kind: "invalid", errors };
  const choices = questions.map((question, index) =>
    choiceOf(rules, question, given.get(index + 1)),
  );
  // 画面は、押す前に警告を見せる。この入口は、警告を読む前に実装が始まるので、断る。
  if (rules.choiceBeyondDesign(questions, choices) !== undefined) {
    return refused("answer_needs_redo");
  }
  const sent = rules.answersToSend(questions, choices);
  const answered = new Set(sent.map(({ question }) => question));
  return {
    kind: "approve",
    gate,
    requirementsDigest,
    answers: sent,
    unanswered: rules
      .questionsInPlay(questions, choices)
      .flatMap((inPlay, index) =>
        inPlay && !answered.has(index) ? [index + 1] : [],
      ),
    splitChildren: gate.document === "design" ? splitChildrenOf(gate.run) : 0,
    questionCount: questions.length,
  };
}

/**
 * 読んだ版の承認を、送ってよいかを決める。
 *
 * 送った後に版が変わったときは、ユースケースが断る。
 *
 * @param useCases 見本を読むユースケースと、画面と同じ判断の関数。
 * @param id タスクの ID。
 * @param state タスクの実行と、確認を待つ文書。
 * @param input `approve_document` の入力。
 * @returns 承認を送るか、断るか、もう承認されているか。
 */
export function judgeApproval(
  useCases: Pick<ApiUseCases, "readDesignMockup"> & {
    readonly gateRules: McpGateRules;
  },
  id: string,
  { runs, gate }: McpGateState,
  input: ApprovalInput,
): ApprovalJudgement {
  if (gate?.content.digest !== input.digest) {
    return (
      approvedAlready(runs, input) ??
      refused(gate === undefined ? "not_waiting" : "document_changed")
    );
  }
  const requirements = useCases.gateRules.unapprovedRequirementsOf(runs, gate);
  const requirementsDigest = requirements?.content.digest;
  if (
    requirementsDigest !== undefined &&
    input.requirementsDigest !== requirementsDigest
  ) {
    return refused("requirements_unread");
  }
  if (hasUnreadQuestions(questionsOf(gate), input.questionsDigest)) {
    return refused("questions_unread");
  }
  if (!hasReadMockup(useCases, id, gate, input.mockup)) {
    return refused("mockup_unread");
  }
  return withAnswers(
    useCases.gateRules,
    gate,
    input.answers ?? [],
    requirementsDigest,
  );
}
