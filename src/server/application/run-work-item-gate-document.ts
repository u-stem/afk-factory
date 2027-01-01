import {
  currentRedosOf,
  findDocument,
} from "@/server/application/gate-document-records";
import { writeMockupFile } from "@/server/application/mockup-file";
import { previousMockupLines } from "@/server/application/mockup-prompts";
import { requirementsOfDesign } from "@/server/application/requirements-of-design";
import { mockupFilePath } from "@/server/application/run-paths";
import { askInForm } from "@/server/application/run-work-item-answer";
import {
  GateReached,
  MS_PER_MINUTE,
  roleUsageOf,
  type RunContext,
  RunFailure,
  setPhase,
} from "@/server/application/run-work-item-context";
import {
  designPrompt,
  designReportPrompt,
} from "@/server/application/run-work-item-design-prompts";
import {
  isDelegatedNote,
  type PlannedDocument,
  type RedoMaterial,
} from "@/server/application/run-work-item-gate-prompts";
import {
  assertDesignToRevise,
  drawMockup,
  reviseMockup,
} from "@/server/application/run-work-item-mockup";
import { drawOverview } from "@/server/application/run-work-item-overview";
import type { AnswerForm } from "@/server/application/run-work-item-prompts";
import { refuteDesign } from "@/server/application/run-work-item-refutation";
import { objectionsDocument } from "@/server/application/run-work-item-refutation-prompts";
import {
  requirementsForDesign,
  requirementsPrompt,
  requirementsReportPrompt,
} from "@/server/application/run-work-item-requirements-prompts";
import {
  type Design,
  type DesignField,
  type DesignProblem,
  overlongChildItems,
  saysHardToUndo,
} from "@/server/domain/design";
import { leavesMust } from "@/server/domain/design-refutation";
import type { DesignSectionKind } from "@/server/domain/design-sections";
import type { FactorySettings } from "@/server/domain/factory-settings";
import {
  documentsOf,
  type FlowPattern,
  gateAfter,
  type GateReviewNeeds,
  holdsAtGate,
  patternHasStage,
  patternOfRun,
} from "@/server/domain/flow-pattern";
import {
  byDocument,
  documentApproved,
  documentCap,
  GATE_DOCUMENTS,
  type GateDocument,
  limitsWhileWriting,
} from "@/server/domain/gate-document";
import type { ExceededField } from "@/server/domain/report-text";
import type {
  Requirements,
  RequirementsField,
} from "@/server/domain/requirements";
import { workTreeOwnerId } from "@/server/domain/run";
import {
  launchPurposeOfRole,
  type SecondarySessionRole,
} from "@/server/domain/run-session";
import type { LimitKind, LimitOwner } from "@/server/domain/stage-cap";
import { stageLimitsOf } from "@/server/domain/stage-limits";
import { designMethodsIn } from "@/server/domain/stage-methods";
import {
  DESCRIPTION_MAX_LENGTH,
  flowOf,
  type WorkItem,
} from "@/server/domain/work-item";
import {
  isSplittable,
  type SplitContext,
} from "@/server/domain/work-item-split";

// 文書を書くセッションの役割。文書の名前と同じである。
const ROLES = {
  requirements: "requirements",
  design: "design",
} as const satisfies Record<GateDocument, SecondarySessionRole>;

// 文書の呼び方。ログと失敗の詳細に使う。
const NOUNS = {
  requirements: "requirements",
  design: "design",
} as const satisfies Record<GateDocument, string>;

/**
 * 文書を書く役割の金額と時間の上限に、実行の残りが足りないとき、実行を失敗にする例外を作る。
 *
 * 失敗の種類は、実行の上限と同じ(`budget_exceeded`、`time_exceeded`)である。段階が文書の段階なので、画面は、その段階で上限に達したと書く。
 *
 * @param document 文書の名前。
 * @param limit 足りない上限の種類。
 * @param limitOwner 足りない上限の持ち主。文書の上限を使い切ったか、実行の残りが足りないか。
 */
function shortFailure(
  document: GateDocument,
  limit: LimitKind,
  limitOwner: LimitOwner,
): RunFailure {
  return new RunFailure(
    limit === "budget" ? "budget_exceeded" : "time_exceeded",
    limitOwner === "stage"
      ? `used up the ${limit} limit of the ${NOUNS[document]} stage`
      : `the run has too little ${limit} left for the ${NOUNS[document]} and the implementation`,
    { limitOwner },
  );
}

/**
 * 準備を始める前に、文書の段階を払えるかを確かめ、払えなければ実行を失敗にする。
 *
 * 設定の金額か時間の上限が、文書の予備より小さいと、文書の段階は、どの実行でも払えない。
 * 準備(複製の取り込み、作業のフォルダ、`setup`)が終わってから失敗にしないよう、始めてすぐに確かめる。
 * 文書を2つ書くパターンは、最初の文書の予備に、後の文書の予備を足して確かめる(`limitsWhileWriting`)。
 * 失敗の種類は、文書の段階の失敗と同じである。実行の段階を最初の文書の段階にしてから失敗にするので、画面は、その段階で止まったと書く。
 * 準備を終えていない実行だけが通るので、文書の役割は、まだ何も使っていない。
 *
 * @param flow 実行の保存先と、実行の設定。
 * @param documents 実行が書く文書を、書く順に並べたもの。空なら、何も確かめない。
 */
export function assertDocumentAffordable(
  flow: {
    readonly deps: RunContext["deps"];
    readonly run: RunContext["run"];
    readonly settings: FactorySettings;
  },
  documents: readonly GateDocument[],
): void {
  const [first, ...after] = documents;
  if (first === undefined) return;
  const { deps, run, settings } = flow;
  const own = stageLimitsOf(settings)[first];
  const cap = documentCap(limitsWhileWriting(first, after, own), {
    spent: { costUsd: 0, activeMs: 0 },
    left: {
      budgetUsd: settings.budgetUsd - run.costUsd,
      timeMs: settings.timeLimitMinutes * MS_PER_MINUTE - run.activeMs,
    },
  });
  if (cap.kind === "short") {
    setPhase({ deps, run }, GATE_DOCUMENTS[first].phase);
    throw shortFailure(first, cap.limit, cap.owner);
  }
}

/**
 * 実行が、自分で書く文書を、書く順に答える。
 *
 * 新しく着手した実行は、パターンの文書をすべて書く。
 * 文書のやり直しで足した実行は、やり直す文書と、パターンでその後の文書を書く。その前の文書は、書かない。
 * 前の文書は、流れのいちばん新しい文書を引き継ぐ。人が承認した文書を、書き直さないため。
 * 要件と設計の門をまとめた流れの要件は、承認がないまま引き継ぐ。
 * 修正の実行と、入力待ちから続けた実行は、文書を書かない。
 *
 * @param context 実行の種類と、実行と、タスク。
 */
export function documentsWrittenBy(
  context: Pick<RunContext, "runKind" | "run" | "item">,
): readonly GateDocument[] {
  const { runKind, run, item } = context;
  switch (runKind.kind) {
    case "revision":
    case "continuation":
      return [];
    case "new":
      return documentsOf(patternOfRun(run, item.kind));
    case "gate_redo": {
      const documents = documentsOf(patternOfRun(run, item.kind));
      // パターンが通らない文書のやり直しは、すべての文書を書く。
      return documents.slice(Math.max(documents.indexOf(runKind.document), 0));
    }
  }
}

// 受け取らなかった答えについて、頼み直す文と失敗の詳細に使うこと。形が合わないだけなら、`exceeded` は空で、`problem` は持たない。
type Refusal<F extends string> = {
  /** 上限を超えた欄。 */
  readonly exceeded: readonly ExceededField<F>[];
  /** 設計が、決まりに合わなかった理由。 */
  readonly problem?: DesignProblem | undefined;
  /** その理由に当たる、設計の節の種類。 */
  readonly kinds?: readonly DesignSectionKind[] | undefined;
};

// 記録した文書。書いた実行の ID を持つ。
type Recorded<D> = D & { readonly runId: string };

/**
 * 文書を書くセッションの、文書ごとの違い。書く手順(`writeWith`)は、文書によらず同じである。
 *
 * `D` は、文書の中身の型(`Requirements` か `Design`)。`F` は、上限を超えた欄の名前の型。
 */
type DocumentKit<D, F extends string> = {
  readonly document: GateDocument;
  /** 実行ごとの文書を、読む。読み戻せない行は、ないものとして扱う。 */
  readonly find: (deps: RunContext["deps"], runId: string) => D | undefined;
  /** 流れのいちばん新しい文書を、読む。やり直しの実行は、これを前の文書として書き直す。 */
  readonly findLatest: (
    deps: RunContext["deps"],
    ownerRunId: string,
  ) => Recorded<D> | undefined;
  /** 書けた文書を、実行ごとに1件記録する。費用と時間は、役割の合計である。 */
  readonly record: (
    deps: RunContext["deps"],
    run: {
      readonly runId: string;
      readonly costUsd: number;
      readonly activeMs: number;
      readonly createdAt: Date;
    },
    content: D,
  ) => void;
  /** 文書を考えるよう頼む文。 */
  readonly prompt: (
    item: Pick<WorkItem, "title" | "description">,
    nextNonce: () => string,
    redo: RedoMaterial<Recorded<D>> | undefined,
    context: RunContext,
  ) => string | Promise<string>;
  /** 考えるときに読ませる、作業のフォルダの外のファイル。中を読んだものとみなす。省くと、ない。 */
  readonly readableFiles?: (context: RunContext) => readonly string[];
  /** 文書を決まった形で書くよう頼む文。頼み直すときは、前の答えを受け取らなかった理由を渡す。`answer` は答えの渡し方。 */
  readonly reportPrompt: (
    context: RunContext,
    retry: boolean,
    refusal: Refusal<F>,
    answer: AnswerForm,
  ) => string;
  /** 結果の形。読めなければ `content` が undefined で、分かる理由を `Refusal` の欄に返す。 */
  readonly format: (context: RunContext) => {
    readonly jsonSchema: string;
    readonly parse: (value: unknown) => Refusal<F> & {
      readonly content: D | undefined;
    };
  };
};

const REQUIREMENTS_KIT: DocumentKit<Requirements, RequirementsField> = {
  document: "requirements",
  find: (deps, runId) => deps.runRequirements.findByRun(runId),
  findLatest: (deps, owner) => deps.runRequirements.findLatestOfFlow(owner),
  record: (deps, run, content) =>
    deps.runRequirements.record({ ...content, ...run }),
  prompt: (item, nextNonce, redo, { methods }) =>
    requirementsPrompt(item, nextNonce, redo, methods),
  reportPrompt: (_context, retry, { exceeded }, answer) =>
    requirementsReportPrompt(retry, exceeded, answer),
  format: ({ deps }) => ({
    jsonSchema: deps.requirementsFormat.jsonSchema,
    parse: (value) => {
      const reading = deps.requirementsFormat.parse(value);
      return {
        content: reading.kind === "read" ? reading.requirements : undefined,
        exceeded: reading.kind === "over_limit" ? reading.exceeded : [],
      };
    },
  }),
};

const DESIGN_KIT: DocumentKit<Design, DesignField> = {
  document: "design",
  find: (deps, runId) => deps.runDesigns.findByRun(runId),
  findLatest: (deps, owner) => deps.runDesigns.findLatestOfFlow(owner),
  // 反証を終えるまでは、実行の設計にしない。止まった後に、設計を書き直さずに、反証から続けるために残す。
  record: (deps, { costUsd, activeMs, ...run }, content) =>
    deps.designRefutations.start({
      ...run,
      draft: content,
      draftCostUsd: costUsd,
      draftActiveMs: activeMs,
    }),
  prompt: async (item, nextNonce, redo, context) =>
    [
      designPrompt(
        item,
        nextNonce,
        redo,
        requirementsToDesignFrom(context),
        splitContextOf(context),
        designMethodsIn(context.extensionDir, context.methods),
        redo === undefined
          ? undefined
          : objectionsBeforeRedo(
              context,
              redo.previous.runId,
              isDelegatedRedo(redo),
            ),
        context.methods,
      ),
      ...previousMockupLines(
        await writeMockupFile(context, redo?.previous.runId),
        redo !== undefined && isDelegatedRedo(redo),
      ),
    ].join("\n\n"),
  readableFiles: ({ deps, run, extensionDir, methods }) => [
    ...Object.values(designMethodsIn(extensionDir, methods)),
    mockupFilePath(deps.dirs, run.id),
  ],
  reportPrompt: (context, retry, { exceeded, problem, kinds }, answer) =>
    designReportPrompt(
      splitContextOf(context),
      retry,
      exceeded,
      answer,
      problem,
      kinds,
    ),
  format: (context) => ({
    jsonSchema: context.deps.designFormat.jsonSchema,
    parse: (value) => {
      const reading = context.deps.designFormat.parse(
        value,
        splitContextOf(context),
      );
      if (reading.kind !== "read") {
        return reading.kind === "over_limit"
          ? { content: undefined, exceeded: reading.exceeded }
          : {
              content: undefined,
              exceeded: [],
              problem: reading.problem,
              kinds: reading.kinds,
            };
      }
      const exceeded = overlongChildItems(
        reading.design,
        { acceptanceCriteria: acceptanceCriteriaOf(context) ?? [] },
        DESCRIPTION_MAX_LENGTH,
      );
      return {
        content: exceeded.length === 0 ? reading.design : undefined,
        exceeded,
      };
    },
  }),
};

// 流れのいちばん新しい要件(設計を書く前提の要件)の受け入れ条件。要件を書かないパターンでは undefined。
function acceptanceCriteriaOf(
  context: RunContext,
): readonly string[] | undefined {
  return requirementsOf(context)?.acceptanceCriteria;
}

const requirementsOf = ({ deps, run, item }: RunContext) =>
  requirementsOfDesign(deps.runRequirements, run, item);

// 今の注文(いちばん新しいもの)を、利用者が判断を任せたエージェントが書いたか。
const isDelegatedRedo = ({ notes }: Pick<RedoMaterial<unknown>, "notes">) =>
  notes.slice(-1).some(isDelegatedNote);

// 書き直す前の設計への反論と、その答え。注文を書く側は、これも読む。
function objectionsBeforeRedo(
  { deps }: RunContext,
  previousRunId: string,
  delegated: boolean,
): PlannedDocument | undefined {
  const refutation = deps.designRefutations.findByRun(previousRunId);
  return refutation?.state === "finished" && refutation.outcome === "refuted"
    ? objectionsDocument(refutation.objections, delegated)
    : undefined;
}

// 設計の分ける案を頼み、確かめる文脈。
// 要件を書かないパターンでは、受け入れ条件の件数を持たない。そのパターンは、分けられない(`isSplittable`)。
function splitContextOf(context: RunContext): SplitContext {
  const { run, item } = context;
  return {
    criteriaCount: acceptanceCriteriaOf(context)?.length,
    splittable: isSplittable(
      patternOfRun(run, item.kind),
      flowOf(item.kind),
      item.splitChild === true,
    ),
  };
}

// 文書のやり直しで足した実行が、文書を書き直すための材料。前の文書と、人の注文。やり直しの実行でなければ undefined。
// 前の文書は、流れのいちばん新しい文書である。設計の門で頼んだ要件のやり直しは、前の実行が要件を持たないことがあるため。
// 前の文書が読み戻せなければ、書き直す元がないので、文書の段階の失敗にする。
// 注文は、今の版の分だけを渡す。前の文書を書き直した後は、古い版に合わせた注文を、新しい版へ持ち越さない(`currentRedosOf`)。
function redoMaterialOf<D, F extends string>(
  context: RunContext,
  kit: DocumentKit<D, F>,
): RedoMaterial<Recorded<D>> | undefined {
  const { deps, run, runKind, item } = context;
  if (runKind.kind !== "gate_redo" || runKind.document !== kit.document) {
    return undefined;
  }
  const owner = workTreeOwnerId(run);
  const previous = kit.findLatest(deps, owner);
  if (previous === undefined) {
    throw new RunFailure(
      GATE_DOCUMENTS[kit.document].failureKind,
      `the ${NOUNS[kit.document]} to redo is gone`,
    );
  }
  // この流れで、この実行までに頼んだ注文を、古い順に渡す。最後が、この実行の注文である。
  const flow = currentRedosOf(
    deps,
    patternOfRun(run, item.kind),
    kit.document,
    owner,
  );
  const upTo = flow.findIndex((entry) => entry.runId === run.id);
  const notes = flow.slice(0, upTo + 1);
  return { previous, notes };
}

// 設計を書くセッションに渡す要件。パターンが要件の段階を通らなければ undefined。
// 要件は、流れのいちばん新しい要件である。この実行が書いた要件か、設計のやり直しの実行が引き継いだ要件である。
// 人が承認したかも渡す。要件と設計の門をまとめた流れでは、承認がまだない。
// 要件を読み戻せなければ、前提のない設計にせず、要件の段階の失敗にする。実装の頼みと同じ失敗である。
function requirementsToDesignFrom(
  context: RunContext,
): PlannedDocument | undefined {
  const { deps, run, item } = context;
  if (!patternHasStage(patternOfRun(run, item.kind), "requirements")) {
    return undefined;
  }
  const owner = workTreeOwnerId(run);
  const found = deps.runRequirements.findLatestOfFlow(owner);
  if (found === undefined) {
    throw new RunFailure(
      GATE_DOCUMENTS.requirements.failureKind,
      "the run has no requirements to design against",
    );
  }
  return requirementsForDesign({
    ...found,
    approved: documentApproved(found),
    notes: deps.requirementsRedos.listInFlow(owner),
  });
}

/**
 * 実装の前に、文書の段階が、読む道具だけの新しいセッションで文書を書かせ、実行に記録する。
 *
 * 要件か設計のパターンの、新しく着手した実行と、文書のやり直しで足した実行(修正の実行と、入力待ちから続けた実行を除く)だけが通る。
 * 文書のやり直しで足した実行は、前の文書と人の注文を渡して、文書を書き直させる。
 * 実行の段階を文書の段階(`defining_requirements`、`designing`)にして、リポジトリとタスクのタイトルと説明を読ませる。
 * 続けて、決まった形の文書を書かせる。形に沿わなければ、1回だけ頼み直す。
 * 文書は、読む起動のキャッシュを読めるときは、同じ読む道具のまま、呼び出しを断り、文の中の JSON で書かせる。読めないときは、道具を渡さずに書かせる(`askInForm`)。
 * 書けた文書は、内容の指紋を付けて、実行ごとに1件記録する。費用と時間は、文書の役割の合計である。
 * 主のセッションの ID と最後の文は、変えない。実装は、別のセッションで始める。
 *
 * 画面を変える設計には、続けて、画面のモックアップを書かせる(`drawMockup`)。人が頼んだ直しが終わっていなければ、モックアップだけを直させる(`reviseMockup`)。
 *
 * この実行の文書がすでにあれば、書き直さない。文書を記録した後に止まった実行が、文書をやり直さないため。
 * 文書の段階で止まった実行は、記録がなければ、新しいセッションで、文書を初めから書かせ直す(`fresh`)。
 *
 * 見送らない。失敗は、記録して進めず、実行を失敗にする。文書のない実装へ、黙って進まないため。
 * - 実行の金額か時間の残りが、実装を始める分の予備(`DOCUMENT_LIMITS`)に足りない: `budget_exceeded` か `time_exceeded`
 * - 文書の金額か時間の上限を使い切った(`SessionCapReached`): 呼ぶ側が、同じ種類の失敗にする
 * - エージェントの起動が失敗した: その種類の失敗
 * - 形に沿った文書を、2回頼んでも得られなかった: `no_requirements` か `no_design`
 *   上限を超えたための失敗は、詳細に、最後の答えが超えた欄と上限を残す
 *   決まりに合わないための失敗は、詳細に、その理由の語(`DesignProblem`)を残す
 * 文書の段階の失敗は、入力待ちにしない(`isParkableStop`)。一時停止と中止、利用の上限は、通常どおり通す。
 *
 * @param context 準備を終えた実行。
 * @param document 書かせる文書。
 */
export function writeDocumentBeforeImplementing(
  context: RunContext,
  document: GateDocument,
): Promise<void> {
  return byDocument(document, {
    requirements: () => writeWith(context, REQUIREMENTS_KIT),
    design: async () => {
      assertDesignToRevise(context);
      await writeRefutedDesign(context);
      await drawMockup(context);
      await reviseMockup(context);
    },
  });
}

// 設計を書かせ、反証させてから、実行の設計として記録する。
// 設計を書き終えた後に止まった実行は、書き直さずに、反証から続ける。
async function writeRefutedDesign(context: RunContext): Promise<void> {
  const { deps, run } = context;
  if (DESIGN_KIT.find(deps, run.id) !== undefined) return;
  const unfinished = () => {
    const found = deps.designRefutations.findByRun(run.id);
    return found === undefined || found.state === "finished"
      ? undefined
      : found;
  };
  if (unfinished() === undefined) {
    await writeWith(context, DESIGN_KIT);
  } else {
    setPhase(context, GATE_DOCUMENTS.design.phase);
  }
  const record = unfinished();
  if (record === undefined) {
    throw new RunFailure(
      GATE_DOCUMENTS.design.failureKind,
      "the design cannot be read back, so there is nothing to refute",
    );
  }
  context.stop.check();
  const requirements = requirementsOf(context);
  await refuteDesign(context, {
    record,
    requirements:
      requirements === undefined
        ? undefined
        : { ...requirements, approved: documentApproved(requirements) },
    notes: redoMaterialOf(context, DESIGN_KIT)?.notes ?? [],
    readDesign: DESIGN_KIT.format(context).parse,
  });
}

async function writeWith<D, F extends string>(
  context: RunContext,
  kit: DocumentKit<D, F>,
): Promise<void> {
  const { deps, run, item } = context;
  const { document } = kit;
  if (kit.find(deps, run.id) !== undefined) return;
  setPhase(context, GATE_DOCUMENTS[document].phase);
  context.stop.check();
  const redo = redoMaterialOf(context, kit);
  const role = ROLES[document];
  // 上限は、文書の役割の合計に掛ける。中断した前の起動の分を含むので、再開のたびに、新しい上限にはならない。
  const written = documentsWrittenBy(context);
  const cap = documentCap(
    limitsWhileWriting(
      document,
      written.slice(written.indexOf(document) + 1),
      context.stageLimits[document],
    ),
    {
      spent: roleUsageOf(context, role),
      left: {
        budgetUsd: context.usage.budgetLeft(),
        timeMs: context.usage.timeLeft(),
      },
    },
  );
  if (cap.kind === "short") {
    throw shortFailure(document, cap.limit, cap.owner);
  }
  const { kind: _, ...granted } = cap;
  const session = context.secondarySession(role, {
    cap: granted,
    fresh: true,
    // 作業のフォルダの外を読んだ数は、数だけをログに残す。読んだ場所は、エージェントの出力なので、残さない。
    onReadAudit: (audit) => {
      const outside = audit?.outside ?? 0;
      if (outside > 0) {
        deps.logError(
          `The ${NOUNS[document]} of run ${run.id} read outside the worktree:`,
          outside,
        );
      }
    },
  });
  const format = kit.format(context);
  // 読む起動も、文書を書く起動も、役割の目的で動く。
  const purpose = launchPurposeOfRole(role);
  await session.read(
    await kit.prompt(item, () => deps.ids.generate(), redo, context),
    purpose,
    kit.readableFiles?.(context),
  );
  let refusal: Refusal<F> = { exceeded: [] };
  for (const retry of [false, true]) {
    const answered = await askInForm(session, {
      prompt: async (form) => kit.reportPrompt(context, retry, refusal, form),
      jsonSchema: format.jsonSchema,
      purpose,
    });
    const reading = format.parse(answered.value);
    const content = reading.content;
    refusal = reading;
    if (content !== undefined) {
      kit.record(
        deps,
        {
          runId: run.id,
          ...roleUsageOf(context, role),
          createdAt: deps.clock.now(),
        },
        content,
      );
      return;
    }
  }
  // 上限を超えたか、決まりに合わないための失敗は、形が合わないための失敗と見分けられるよう、最後の答えの理由を詳細に残す。
  throw new RunFailure(
    GATE_DOCUMENTS[document].failureKind,
    `the agent wrote no valid ${NOUNS[document]}${refusalDetail(refusal)}`,
  );
}

// 受け取らなかった理由を、失敗の詳細の後ろに足す句にする。形が合わないだけなら、空である。
function refusalDetail(refusal: Refusal<string>): string {
  if (refusal.exceeded.length > 0) {
    return `: over the limit: ${refusal.exceeded.map(exceededDetail).join(", ")}`;
  }
  if (refusal.problem === undefined) return "";
  const { problem, kinds = [] } = refusal;
  const named = kinds.length === 0 ? "" : ` (${kinds.join(", ")})`;
  return `: it breaks a rule: ${problem}${named}`;
}

// 超えた欄を、ログと失敗の詳細に残す1つの句にする(`acceptanceCriterion #2 (limit 300)`)。欄の名前と上限と位置は、ファクトリーが決めた値で、エージェントの文は入らない。
function exceededDetail(exceeded: {
  readonly field: string;
  readonly limit: number;
  readonly position?: number;
}): string {
  const at = exceeded.position === undefined ? "" : ` #${exceeded.position}`;
  return `${exceeded.field}${at} (limit ${exceeded.limit})`;
}

// 門をまとめたパターンで、設計の後に人に見せる必要があるかを、タスクと記録から読む(`holdsAtGate`)。
// 要件は、流れのいちばん新しい要件である。設計のやり直しの実行は、前の実行の要件を引き継ぐため。
function gateReviewNeedsOf(context: RunContext): GateReviewNeeds {
  const { deps, run, item } = context;
  const owner = workTreeOwnerId(run);
  const requirements = deps.runRequirements.findLatestOfFlow(owner);
  const design = deps.runDesigns.findByRun(run.id);
  const refutation = deps.designRefutations.findByRun(run.id);
  return {
    splits: (design?.split?.children.length ?? 0) > 0,
    openQuestions: [requirements, design].some(
      (written) => (written?.openQuestions.length ?? 0) > 0,
    ),
    // 判断が見落としても、設計が、移行と戻し方か、取り返しがつかないことを書いたなら、人に見せる。
    hardToUndo:
      item.patternHardToUndo === true ||
      (design !== undefined && saysHardToUndo(design)),
    leftObjections: refutation?.state === "finished" && leavesMust(refutation),
    // 人が画面のモックアップの直しを頼んだ設計も、直した後を人に見せる。
    redone:
      deps.mockupRevisions.listByRun(run.id).length > 0 ||
      [deps.requirementsRedos, deps.designRedos].some(
        (redos) => redos.listInFlow(owner).length > 0,
      ),
  };
}

/**
 * 文書を書いた後に、人の確認が要る門なら、人が文書を承認するまで、実行を止める。
 *
 * 実装を始める前に呼ぶ。文書が記録してあり、人の承認が、今の文書の指紋と合っていれば、何もしない。
 * 記録した文書を読み戻せなければ、確かめる文書がないので、文書の段階の失敗(`no_requirements`、`no_design`)を投げる。
 * どの門で止まるかは、パターンと、タスクのパターンを選んだものと、書いた中身で決まる(`holdsAtGate`)。
 * 止まる門なら、`GateReached` を投げる。`settle` が、実行を一時停止にする(段階は文書のまま、作業のフォルダは残す)。
 * 止まらない門なら、文書を承認のないまま残して、次の工程へ進む。人が承認したことにはしない。
 * 再開した実行も、ここを通る。文書の記録があれば、新しい文書を書かせず(費用もかけず)、承認と、止まる門かだけを確かめる。
 * 承認せずに「再開」を押しても、同じ理由で止まる。
 *
 * @param context 文書を書いた(記録した)実行。
 * @param pattern 実行のパターン(`patternOfRun`)。
 * @param document 確かめる文書。
 */
export async function holdForReview(
  context: RunContext,
  pattern: FlowPattern,
  document: GateDocument,
): Promise<void> {
  const gate = gateAfter(pattern, document);
  if (gate === undefined) return;
  const recorded = findDocument(context.deps, document, context.run.id);
  // 文書を記録した直後に読み戻せないのは、保存した行が読めないときである(`Unreadable design record` など)。
  // 人が確かめる文書がないまま止めると、画面に確認の欄がなく、承認も 409 になる。止めずに、失敗にして、やり直せるようにする。
  if (recorded === undefined) {
    throw new RunFailure(
      GATE_DOCUMENTS[document].failureKind,
      `the ${NOUNS[document]} cannot be read back, so there is nothing to review`,
    );
  }
  if (documentApproved(recorded)) return;
  const holds = holdsAtGate({
    pattern,
    chooser: context.item.patternChosenBy ?? null,
    document,
    needs: gateReviewNeedsOf(context),
  });
  if (!holds) return;
  context.stop.check();
  if (document === "design") {
    await drawOverview(context, requirementsOf(context));
  }
  throw new GateReached(gate.document);
}
