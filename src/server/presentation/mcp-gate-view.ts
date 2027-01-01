/**
 * MCP の入口が、要件か設計の確認で止まった実行を読むときの形を作る。
 *
 * 確認を待っているかと、一緒に承認する要件は、画面と同じ判断で決める。
 * その関数は `src/shared/` にあり、サーバーの層は読めないので、`main.ts` が渡す(`McpGateRules`)。
 */
import type { z } from "zod";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  type DeepReadonly,
  REDO_KINDS,
  type waitingDocument,
} from "@/server/presentation/mcp-results";
import { toRunResponse } from "@/server/presentation/responses/runs";

/** 画面が読むものと同じ形の実行。 */
export type McpRun = ReturnType<typeof toRunResponse>;

type McpRequirements = NonNullable<McpRun["requirements"]>;
type McpDesign = NonNullable<McpRun["design"]>;

/** 設計の確認の問い。 */
export type McpQuestion = NonNullable<
  McpDesign["overview"]
>["questions"][number];

/** 1つの問いへの選び。画面の選びと同じ形で、`choice` は、選択肢の位置(0から)である。 */
export type McpAnswerChoice = {
  readonly choice: number | "own" | null;
  readonly own: string;
};

/** 確認を待つ実行と、その文書。 */
export type McpGate = { readonly run: McpRun } & (
  | { readonly document: "requirements"; readonly content: McpRequirements }
  | { readonly document: "design"; readonly content: McpDesign }
);

/** 画面と同じ判断の関数。中身は `src/shared/` にある。 */
export type McpGateRules = {
  /** 一番新しい実行が、要件か設計の確認を待っていれば、その文書。 */
  readonly gateOf: (runs: readonly McpRun[]) => McpGate | undefined;
  /** 実行の設計が前提にした要件を持つ実行。 */
  readonly requirementsRunOf: (
    runs: readonly McpRun[],
    runId: string,
  ) => McpRun | undefined;
  /** 設計の確認で、設計と一緒に承認する要件。 */
  readonly unapprovedRequirementsOf: (
    runs: readonly McpRun[],
    gate: McpGate | undefined,
  ) => { readonly content: { readonly digest: string } } | undefined;
  /** 画面を開いたときの、問いの選び。 */
  readonly startingChoice: (question: McpQuestion) => McpAnswerChoice;
  /** 今の選びで、答える意味のある問い。 */
  readonly questionsInPlay: (
    questions: readonly McpQuestion[],
    choices: readonly McpAnswerChoice[],
  ) => readonly boolean[];
  /** 選んだ答えのうち、今の設計ではできないもの。 */
  readonly choiceBeyondDesign: (
    questions: readonly McpQuestion[],
    choices: readonly McpAnswerChoice[],
  ) => string | undefined;
  /** 画面が承認と一緒に送る答え。`question` は、問いの位置(0から)。 */
  readonly answersToSend: (
    questions: readonly McpQuestion[],
    choices: readonly McpAnswerChoice[],
  ) => readonly { readonly question: number; readonly answer: string }[];
};

/** 確認を待つ実行と、タスクの実行の並び。 */
export type McpWaiting = {
  readonly runs: readonly McpRun[];
  readonly gate: McpGate;
};

/** タスクの実行と、確認を待っていればその文書。 */
export type McpGateState = {
  readonly runs: readonly McpRun[];
  readonly gate: McpGate | undefined;
};

/**
 * タスクの実行を読み、要件か設計の確認を待っているかを決める。
 *
 * サーバーが承認を受け付ける条件に合わせて、画面の判断(`gateOf`)に、タスクが一時停止であることを足す。
 *
 * @param useCases タスクと実行を読むユースケースと、画面と同じ判断の関数。
 * @param id タスクの ID。
 * @returns タスクの実行と、待っている文書。タスクがなければ undefined。
 */
export function gateStateOf(
  useCases: Pick<ApiUseCases, "getWorkItem" | "listRuns"> & {
    readonly gateRules: McpGateRules;
  },
  id: string,
): McpGateState | undefined {
  const item = useCases.getWorkItem(id);
  const listed = useCases.listRuns(id);
  if (item === undefined || listed === undefined) return undefined;
  const runs = listed.map(toRunResponse);
  const gate =
    item.status === "paused" ? useCases.gateRules.gateOf(runs) : undefined;
  return { runs, gate };
}

type WaitingDocument = DeepReadonly<z.input<typeof waitingDocument>>;

function toDesignDocument(design: McpDesign): WaitingDocument["design"] {
  const { details, refutation } = design;
  return {
    summary: design.summary,
    approach: design.approach,
    files: design.files,
    openQuestions: design.openQuestions,
    impact: details?.impact ?? null,
    sections: details?.sections ?? [],
    decision: design.decision,
    split: design.split,
    refutation,
  };
}

// 場合(`when`)は、問いと選択肢の文で持つので、番号に直す。見つからなければ、いつも意味のある問いにする(`applicableQuestions` と同じ扱い)。
function toQuestionCondition(
  questions: readonly McpQuestion[],
  when: McpQuestion["when"],
) {
  if (when === null) return null;
  const question = questions.findIndex(({ text }) => text === when.question);
  const option = questions[question]?.options.indexOf(when.option) ?? -1;
  return option === -1 ? null : { question: question + 1, option: option + 1 };
}

/**
 * 確認を待つ設計の問いを、番号を付けた形にする。
 *
 * @param questions 要点の問い。
 * @returns `get_waiting_document` が返す問いの並び。
 */
export function toQuestions(
  questions: readonly McpQuestion[],
): WaitingDocument["questions"] {
  return questions.map((question, index) => ({
    number: index + 1,
    text: question.text,
    options: question.options,
    recommended: question.recommended,
    reason: question.reason,
    when: toQuestionCondition(questions, question.when),
    needsRedo: question.redoOptions,
  }));
}

type RedoKind = (typeof REDO_KINDS)[number];

/**
 * 確認を待つ文書に頼めるやり直しと、そのときに送る指紋。画面が操作を出す条件と同じである。
 *
 * 設計の確認から要件をやり直すときは、設計ではなく、要件の指紋を送る。
 *
 * @param gate 確認を待つ実行と文書。
 * @returns 種類ごとの指紋。頼めない種類は undefined。
 */
export function redoDigestsOf(
  gate: McpGate,
): Readonly<Partial<Record<RedoKind, string | undefined>>> {
  const { digest, redoable } = gate.content;
  if (gate.document === "requirements") {
    return { requirements: redoable ? digest : undefined };
  }
  return {
    requirements: gate.run.requirementsRedoDigestAtDesign ?? undefined,
    design: redoable ? digest : undefined,
    mockup: gate.content.mockupRedoable ? digest : undefined,
  };
}

// 頼めるやり直しの種類。
function redoKindsOf(gate: McpGate): RedoKind[] {
  const digests = redoDigestsOf(gate);
  return REDO_KINDS.filter((kind) => digests[kind] !== undefined);
}

/**
 * 問いの並びの版の印。要点は止まった後にも足されるので、読んでいない問いを答えないまま承認させないために、承認のときに受け取って照らす。
 *
 * @param questions `get_waiting_document` が返す問いの並び。
 * @returns 並びの SHA-256(16進)。問いがなければ null。
 */
export function questionsDigestOf(
  questions: WaitingDocument["questions"],
): string | null {
  return questions.length === 0 ? null : sha256(JSON.stringify(questions));
}

/**
 * 確認を待つ文書の全文と、指紋と、問いを作る。
 *
 * @param rules 画面と同じ判断の関数。
 * @param waiting 確認を待つ実行と、タスクの実行の並び。
 * @returns `get_waiting_document` の結果。返す欄は、結果の形(`waitingDocument`)が選ぶ。
 */
export function toWaitingDocument(
  rules: McpGateRules,
  { runs, gate }: McpWaiting,
): WaitingDocument {
  const design = gate.document === "design" ? gate.content : null;
  const requirements =
    gate.document === "requirements"
      ? gate.content
      : (rules.requirementsRunOf(runs, gate.run.id)?.requirements ?? null);
  const mockup = design?.mockup ?? null;
  const questions = toQuestions(design?.overview?.questions ?? []);
  return {
    document: gate.document,
    runId: gate.run.id,
    digest: gate.content.digest,
    requirementsDigest:
      rules.unapprovedRequirementsOf(runs, gate)?.content.digest ?? null,
    questionsDigest: questionsDigestOf(questions),
    requirements,
    design: design === null ? null : toDesignDocument(design),
    questions,
    mockup:
      mockup === null
        ? null
        : { outcome: mockup.outcome, reason: mockup.reason },
    redoable: redoKindsOf(gate),
  };
}

/**
 * 画面のモックアップの版の印。見ていない見本を承認させないために、承認のときに受け取って照らす。
 *
 * @param html 今の見本の HTML。
 * @returns HTML の SHA-256(16進)。
 */
export function mockupSealOf(html: string): string {
  return sha256(html);
}

function sha256(text: string): string {
  return new Bun.CryptoHasher("sha256").update(text).digest("hex");
}
