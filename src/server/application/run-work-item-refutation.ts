import { countLinesAt } from "@/server/application/code-lines";
import type { RefutationAnswers } from "@/server/application/ports/design-refutation-format";
import { mockupFilePath } from "@/server/application/run-paths";
import { askInForm } from "@/server/application/run-work-item-answer";
import {
  limitStopOf,
  roleUsageOf,
  type RunContext,
  RunFailure,
  runLeftOf,
} from "@/server/application/run-work-item-context";
import {
  type DesignRefusal,
  designRefusalText,
} from "@/server/application/run-work-item-design-prompts";
import type { RedoNote } from "@/server/application/run-work-item-gate-prompts";
import {
  type AnswerRefusal,
  objectionAnswersPrompt,
  objectionsPrompt,
  refutationPrompt,
  refutationReportPrompt,
  type RequirementsToRefute,
} from "@/server/application/run-work-item-refutation-prompts";
import { canonicalDesignText, type Design } from "@/server/domain/design";
import {
  type CheckedObjection,
  checkObjections,
  type DecidedObjection,
  DESIGN_REFUTATION_LIMITS,
  type DesignRefutation,
  evidencePaths,
  joinRetried,
  type Objection,
  OBJECTION_LIMITS,
  type ObjectionAnswer,
  readObjections,
  type ReceivedObjections,
  receiveObjections,
  REFUTATION_ANSWER_LIMIT,
  type RefutationLaunchStop,
  type RefutationResult,
  refutationSkipReason,
} from "@/server/domain/design-refutation";
import { oneLine } from "@/server/domain/report-text";
import { minus } from "@/server/domain/review-readers";
import {
  launchPurposeOfRole,
  type SecondarySessionRole,
} from "@/server/domain/run-session";
import {
  capFrom,
  type GrantedCap,
  grantedCap,
  lesserLimit,
} from "@/server/domain/stage-cap";
import { designMethodsIn } from "@/server/domain/stage-methods";

const ROLE: SecondarySessionRole = "design_refutation";

/** 反証に渡す材料。 */
type RefutationInput = {
  /** 終えていない反証の記録。反証の前の設計を持つ。 */
  readonly record: Exclude<DesignRefutation, { readonly state: "finished" }>;
  /** 設計が前提にした要件。要件を書かない流れでは undefined。 */
  readonly requirements: RequirementsToRefute | undefined;
  /** 設計のやり直しに、人が添えた注文。古い順。やり直しでなければ空。 */
  readonly notes: readonly RedoNote[];
  /** 書き直した設計を読む。設計を初めに書いたときと、同じ決まりで確かめる。 */
  readonly readDesign: (
    value: unknown,
  ) => DesignRefusal & { readonly content: Design | undefined };
};

/**
 * 書けた設計を、別のエージェントに1回だけ反証させ、設計のエージェントに答えさせてから、実行の設計として記録する。
 *
 * 反証は、設計を良くするための段である。反証も答えも、終えられなかったときは、理由を記録して、反証の前の設計で進む。
 * 直されずに残った MUST の反論は、門が止めて、人に見せる(`leavesMust`)。
 * 一時停止、中止、利用の上限、拡張のファイルの食い違いは、記録せずに、そのまま通す。再開した実行は、書き終えた段の続きから進む。
 *
 * @param context 準備を終えた実行。
 * @param input 反証の前の設計と、反証に渡す材料。
 */
export async function refuteDesign(
  context: RunContext,
  input: RefutationInput,
): Promise<void> {
  const { deps, run } = context;
  const { record } = input;
  const finish = (result: RefutationResult, design: Design) =>
    deps.designRefutations.finish(
      { runId: run.id, ...roleUsageOf(context, ROLE), ...result },
      {
        ...design,
        runId: run.id,
        ...roleUsageOf(context, "design"),
        createdAt: deps.clock.now(),
      },
    );
  let received: ReceivedObjections;
  if (record.state === "objected") {
    received = record;
  } else {
    const { refutation, refutationAnswer: answer } = context.stageLimits;
    const skipped = refutationSkipReason(runLeftOf(context), {
      refutation,
      answer,
    });
    if (skipped !== undefined) {
      finish({ outcome: "skipped", reason: skipped }, record.draft);
      return;
    }
    const asked = await untilStop(context, "refutation", () =>
      askForObjections(context, input),
    );
    if (asked.stop !== undefined || asked.value === undefined) {
      const reason = asked.stop ?? "no_report";
      finish({ outcome: "failed", reason }, record.draft);
      return;
    }
    received = asked.value;
    if (received.objections.length > 0) {
      deps.designRefutations.recordObjections(run.id, received);
    }
  }
  const { objections, dropped } = received;
  const refuted = { outcome: "refuted", reason: null, dropped } as const;
  if (objections.length === 0) {
    finish({ ...refuted, objections: [], answerStop: null }, record.draft);
    return;
  }
  const answered = await untilStop(context, "answer to the refutation", () =>
    askForAnswers(context, input, objections),
  );
  if (answered.stop !== undefined || answered.value === undefined) {
    finish(
      {
        ...refuted,
        objections: objections.map((one) => ({ ...one, answer: null })),
        answerStop: answered.stop ?? "no_answer",
      },
      record.draft,
    );
    return;
  }
  finish(
    { ...refuted, objections: answered.value.objections, answerStop: null },
    answered.value.design,
  );
}

/**
 * 起動を流し、段か実行の上限と、エージェントの誤りか VM の失敗で終わったときだけ、理由にして返す。反証と、画面のモックアップが使う。
 *
 * VM の失敗も、エージェントの誤りとして返す。書けた設計を捨てないためで、使えないままなら、次の起動が見つける。
 * ログには、理由の語だけを残す。エージェントの文は含めない。
 *
 * @param context 実行。
 * @param what ログに書く、起動の呼び方。
 * @param ask 流す起動。
 * @returns 起動の答えか、終えられなかった理由。
 */
export async function untilStop<T>(
  { deps, run }: RunContext,
  what: string,
  ask: () => Promise<T>,
): Promise<
  | { readonly stop: RefutationLaunchStop; readonly value?: undefined }
  | { readonly stop?: undefined; readonly value: T }
> {
  try {
    return { value: await ask() };
  } catch (error) {
    const stop = stopOf(error);
    if (stop === undefined) throw error;
    deps.logError(
      `The ${what} of the design of run ${run.id} did not finish:`,
      `reason=${stop}`,
    );
    return { stop };
  }
}

function stopOf(error: unknown): RefutationLaunchStop | undefined {
  const limit = limitStopOf(error);
  if (limit !== undefined) return limit;
  return error instanceof RunFailure &&
    (error.kind === "agent_error" || error.kind === "sandbox_failed")
    ? "agent_error"
    : undefined;
}

// 反証役に渡す上限。設計のエージェントが答える分と、実装を始める分を、実行の残りに取っておく。
function refutationCap(context: RunContext): GrantedCap {
  const { refutation, refutationAnswer } = context.stageLimits;
  const answer = lesserLimit(refutationAnswer, REFUTATION_ANSWER_LIMIT);
  const { reserveUsd, reserveMs } = DESIGN_REFUTATION_LIMITS;
  return grantedCap(refutation, {
    spent: roleUsageOf(context, ROLE),
    left: runLeftOf(context),
    reserve: {
      reserveUsd: reserveUsd + answer.capUsd,
      reserveMs: reserveMs + answer.capMs,
    },
  });
}

// 答えの起動に渡す上限。設計の役割の合計に掛かるので、反証の前の設計を書き終えた時点から数える。
// 既定の額までは、実行の残りによらず渡す。受け取った反論に、答えないまま進まないためである。
function answerCap(
  context: RunContext,
  record: RefutationInput["record"],
): GrantedCap {
  const base = { costUsd: record.draftCostUsd, activeMs: record.draftActiveMs };
  const cap = grantedCap(context.stageLimits.refutationAnswer, {
    spent: minus(roleUsageOf(context, "design"), base),
    left: runLeftOf(context),
    reserve: DESIGN_REFUTATION_LIMITS,
    assured: REFUTATION_ANSWER_LIMIT,
  });
  return capFrom(cap, base);
}

/**
 * 作業のフォルダの外を読んだ数を、ログに残す関数を作る。読んだ場所は、エージェントの出力なので、残さない。
 *
 * @param context 実行。
 * @param what ログに書く、起動の呼び方。
 * @returns 読んだ数の記録を受け取る関数。
 */
export function readAuditLogger({ deps, run }: RunContext, what: string) {
  return (audit: { readonly outside: number } | undefined) => {
    const outside = audit?.outside ?? 0;
    if (outside > 0) {
      deps.logError(
        `The ${what} of run ${run.id} read outside the worktree:`,
        outside,
      );
    }
  };
}

// 新しいセッションの反証役に、設計を読ませ、反論を書かせる。
// 証拠のない反論があれば、理由を伝えて、その反論だけを1回頼み直す。2回目も証拠がない反論と、書き直されなかった反論を、除く。
// 決まった形の反論を、1回も得られなければ undefined。
async function askForObjections(
  context: RunContext,
  { record, requirements, notes }: RefutationInput,
): Promise<ReceivedObjections | undefined> {
  const { deps, item } = context;
  const session = context.secondarySession(ROLE, {
    cap: refutationCap(context),
    fresh: true,
    onReadAudit: readAuditLogger(context, "refutation of the design"),
  });
  const purpose = launchPurposeOfRole(ROLE);
  await session.read(
    refutationPrompt({ item, design: record.draft, requirements, notes }, () =>
      deps.ids.generate(),
    ),
    purpose,
  );
  const { objections: format } = deps.designRefutationFormat;
  const report = async (
    previous?: readonly CheckedObjection[],
  ): Promise<readonly CheckedObjection[] | undefined> => {
    const answered = await askInForm(session, {
      prompt: async (form) =>
        refutationReportPrompt(form, requirements, previous),
      jsonSchema: format.jsonSchema,
      purpose,
    });
    const drafts = format.parse(answered.value);
    if (drafts === undefined) return undefined;
    const objections = readObjections(drafts);
    return checkObjections(objections, {
      lines: await countLinesAt(
        context,
        context.configSha,
        evidencePaths(objections),
      ),
      criteria: requirements?.acceptanceCriteria.length ?? 0,
      constraints: requirements?.constraints.length ?? 0,
    });
  };
  const first = await report();
  if (first === undefined) {
    const second = await report([]);
    return second === undefined ? undefined : receiveObjections(second);
  }
  if (first.every(({ reason }) => reason === undefined)) {
    return receiveObjections(first);
  }
  // 頼み直しが上限か誤りで終わっても、初めに受け取れた反論は捨てない。MUST の反論が、黙って消えないようにするため。
  const { value: retried } = await untilStop(
    context,
    "second report of the refutation",
    () => report(first),
  );
  return receiveObjections(
    retried === undefined ? first : joinRetried(first, retried),
  );
}

// 設計を書いたセッションの続きで、反論を確かめさせ、答えと、直した設計を書かせる。
// 決まった形の答えを、2回頼んでも得られなければ undefined。
async function askForAnswers(
  context: RunContext,
  { record, readDesign }: RefutationInput,
  objections: readonly Objection[],
): Promise<
  | {
      readonly objections: readonly DecidedObjection[];
      readonly design: Design;
    }
  | undefined
> {
  const { deps } = context;
  // 上限は、反証の前の設計を書き終えた時点から数える。止まって続けても、新しい上限にはならない。
  const session = context.secondarySession("design", {
    cap: answerCap(context, record),
    onReadAudit: readAuditLogger(context, "answer to the refutation"),
  });
  const purpose = launchPurposeOfRole("design");
  await session.read(
    objectionsPrompt(objections, () => deps.ids.generate()),
    purpose,
    // 設計のやり直しでは、前の設計の画面のモックアップも、同じセッションで読んでいる。
    [
      ...Object.values(designMethodsIn(context.extensionDir, context.methods)),
      mockupFilePath(deps.dirs, context.run.id),
    ],
  );
  const { answers: format } = deps.designRefutationFormat;
  let refusal: AnswerRefusal | undefined;
  for (let asked = 0; asked < 2; asked += 1) {
    const last = refusal;
    const answered = await askInForm(session, {
      prompt: async (form) =>
        objectionAnswersPrompt(objections.length, form, last),
      jsonSchema: format.jsonSchema,
      purpose,
    });
    const read = readAnswers(
      format.parse(answered.value),
      { objections, draft: record.draft },
      readDesign,
    );
    if (read.refusal === undefined) return read;
    refusal = read.refusal;
  }
  return undefined;
}

// 答えを読み、反論と設計に合わせる。受け取れなければ、理由を返す。
function readAnswers(
  value: RefutationAnswers | undefined,
  asked: { readonly objections: readonly Objection[]; readonly draft: Design },
  readDesign: RefutationInput["readDesign"],
):
  | {
      readonly refusal?: undefined;
      readonly objections: readonly DecidedObjection[];
      readonly design: Design;
    }
  | { readonly refusal: AnswerRefusal } {
  if (value === undefined) return { refusal: { kind: "shape" } };
  const decided = asked.objections.map((objection, index) => ({
    ...objection,
    answer: answerOf(value, index + 1),
  }));
  if (
    value.answers.length !== asked.objections.length ||
    decided.some(({ answer }) => answer === null)
  ) {
    return { refusal: { kind: "numbers" } };
  }
  // 1つも直さなかった答えでは、設計は、反証の前のままにする。黙って変えた設計を、受け取らないため。
  if (decided.every(({ answer }) => answer?.status === "declined")) {
    return { objections: decided, design: asked.draft };
  }
  if (value.design === null) return { refusal: { kind: "unchanged" } };
  const { content, ...refused } = readDesign(value.design);
  if (content === undefined) {
    return { refusal: { kind: "design", text: designRefusalText(refused) } };
  }
  return canonicalDesignText(content) === canonicalDesignText(asked.draft)
    ? { refusal: { kind: "unchanged" } }
    : { objections: decided, design: content };
}

// 番号の答え。理由が空のものは、答えとみなさない。
function answerOf(
  { answers }: RefutationAnswers,
  number: number,
): ObjectionAnswer | null {
  const found = answers.find((answer) => answer.number === number);
  if (found === undefined) return null;
  const reason = oneLine(found.reason, OBJECTION_LIMITS.reason, {
    truncated: false,
  });
  return reason === "" ? null : { status: found.status, reason };
}
