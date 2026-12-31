import { writeMockupFile } from "@/server/application/mockup-file";
import { mockupFilePath, workTreePath } from "@/server/application/run-paths";
import { askInForm } from "@/server/application/run-work-item-answer";
import {
  roleUsageOf,
  type RunContext,
  RunFailure,
  runLeftOf,
  setPhase,
} from "@/server/application/run-work-item-context";
import {
  mockupPrompt,
  mockupReportPrompt,
  mockupRevisionPrompt,
} from "@/server/application/run-work-item-mockup-prompts";
import {
  readAuditLogger,
  untilStop,
} from "@/server/application/run-work-item-refutation";
import type { RunDesign } from "@/server/domain/design";
import {
  MOCKUP_LIMITS,
  type MockupRefusal,
  type MockupResult,
  mockupSkipReason,
  readMockup,
} from "@/server/domain/design-mockup";
import {
  documentApproved,
  GATE_DOCUMENTS,
} from "@/server/domain/gate-document";
import {
  type MockupRevision,
  type MockupRevisionResult,
  openRevisionOf,
} from "@/server/domain/mockup-revision";
import { minus, type Spend } from "@/server/domain/review-readers";
import { workTreeOwnerId } from "@/server/domain/run";
import { launchPurposeOfRole } from "@/server/domain/run-session";
import { capFrom, grantedCap } from "@/server/domain/stage-cap";
import { designMethodsIn } from "@/server/domain/stage-methods";
import { DRAWING_MOCKUP_LAUNCH } from "@/server/domain/work-log";

/**
 * 画面を変える設計に、画面のモックアップを1枚書かせて、記録する。設計を記録した後、門の前に流す。
 *
 * 見本は、承認する人の判断を助けるためのものである。作れなかったときは、理由を記録して、見本なしで進む。
 * 次の設計には、頼まない。
 *
 * - 「画面と出力」の節がない
 * - 見本か、作らなかった理由を、すでに記録してある
 * - 人が承認してある。見本を足すと指紋が変わり、承認が効かなくなるためである
 *
 * 一時停止、中止、利用の上限、拡張のファイルの食い違いは、記録せずに、そのまま通す。再開した実行は、見本から続ける。
 *
 * @param context 設計を記録した実行。
 */
export async function drawMockup(context: RunContext): Promise<void> {
  const { deps, run } = context;
  const design = deps.runDesigns.findByRun(run.id);
  if (design === undefined) return;
  const screen = screenToDraw(design);
  if (screen === undefined) return;
  setPhase(context, GATE_DOCUMENTS.design.phase);
  context.stop.check();
  const result = await mockupResultOf(context, design, screen);
  const used = roleUsageOf(context, "design");
  deps.designMockups.record({
    runId: run.id,
    // 設計の役割の合計から、設計の分を引く。設計の記録の金額は、見本の分を含まない。
    costUsd: used.costUsd - design.costUsd,
    activeMs: used.activeMs - design.activeMs,
    createdAt: deps.clock.now(),
    ...result,
  });
}

// 見本に描く「画面と出力」の節の中身。見本を頼まない設計では undefined。
function screenToDraw({
  mockup,
  approvedAt,
  details,
}: RunDesign): string | undefined {
  return mockup === undefined && approvedAt === null
    ? screenOf(details)
    : undefined;
}

// 「画面と出力」の節の中身。なければ undefined。
function screenOf(details: RunDesign["details"]): string | undefined {
  return details?.sections.find(({ kind }) => kind === "screen")?.text;
}

async function mockupResultOf(
  context: RunContext,
  design: RunDesign,
  screen: string,
): Promise<MockupResult> {
  const skipped = mockupSkipReason(
    runLeftOf(context),
    context.stageLimits.mockup,
  );
  if (skipped !== undefined) return { outcome: "skipped", reason: skipped };
  const asked = await untilStop(context, "mockup", () =>
    askForMockup(context, {
      base: design,
      prompt: (method) =>
        mockupPrompt(screen, () => context.deps.ids.generate(), method),
      revising: false,
    }),
  );
  if (asked.stop !== undefined) {
    return { outcome: "failed", reason: asked.stop };
  }
  return asked.value ?? { outcome: "failed", reason: "no_mockup" };
}

/**
 * 人が頼んだ画面のモックアップの直しを流し、結果を記録する。最初のモックアップを記録した後、門の前に流す。
 *
 * 終えていない直しがなければ、何もしない。設計を読み戻せないときも、何もしない。続く門が、設計の失敗にする。
 * 設計と反証は変えない。直せなかったときは、理由を記録し、直す前の見本のまま門へ戻る。
 * 一時停止、中止、利用の上限は、`drawMockup` と同じく、記録せずにそのまま通す。再開した実行は、直しから続け、止まる前に使った分も、直しの上限に数える。
 *
 * @param context 設計を記録した実行。
 */
export async function reviseMockup(context: RunContext): Promise<void> {
  const { deps, run } = context;
  const revisions = deps.mockupRevisions.listByRun(run.id);
  const open = openRevisionOf(revisions);
  const design = deps.runDesigns.findByRun(run.id);
  if (open === undefined || design === undefined) return;
  setPhase(context, GATE_DOCUMENTS.design.phase);
  context.stop.check();
  const base = spentBeforeRevision(deps, design, revisions);
  const result = await revisionResultOf(context, {
    design,
    revisions,
    open,
    base,
  });
  deps.mockupRevisions.finish({
    runId: run.id,
    number: open.number,
    ...spentSince(context, base),
    finishedAt: deps.clock.now(),
    ...result,
  });
}

/**
 * 終えていない直しを、実行の失敗の種類を理由に、直せなかったことにする。
 *
 * 直しは、止まった実行を再開して流すので、書かせる前の準備や拡張の取り込みでも失敗しうる。使った分は、失敗しても直しに記録する。
 * ログには、失敗の種類の語だけを残す。失敗の詳細は、エージェントの文を含みうるためである。
 *
 * @param deps ports。
 * @param run 失敗した実行。
 * @param failure 失敗。
 * @returns 人の確認へ戻せるなら true。直しがないか、設計を読み戻せないか、承認してあるか、作業のフォルダがなければ false で、呼ぶ側が失敗にする。
 */
export async function failMockupRevision(
  deps: RunContext["deps"],
  run: RunContext["run"],
  failure: RunFailure,
): Promise<boolean> {
  const revisions = deps.mockupRevisions.listByRun(run.id);
  const open = openRevisionOf(revisions);
  const design = deps.runDesigns.findByRun(run.id);
  if (
    open === undefined ||
    design === undefined ||
    documentApproved(design) ||
    !(await deps.git.hasWorktree(workTreePath(deps.dirs, workTreeOwnerId(run))))
  ) {
    return false;
  }
  deps.mockupRevisions.finish({
    runId: run.id,
    number: open.number,
    ...spentSince({ deps, run }, spentBeforeRevision(deps, design, revisions)),
    finishedAt: deps.clock.now(),
    outcome: "failed",
    reason: failure.kind,
  });
  deps.logError(
    `The mockup revision of the design of run ${run.id} did not finish:`,
    `reason=${failure.kind}`,
  );
  return true;
}

// 直しの前から、設計の役割が使った分。
// 設計を書いた起動の記録が残っていない実行では、役割の合計のほうが小さい。負の費用を記録しないよう、0 で止める。
function spentSince(
  context: Parameters<typeof roleUsageOf>[0],
  base: Spend,
): Spend {
  const spent = minus(roleUsageOf(context, "design"), base);
  return {
    costUsd: Math.max(0, spent.costUsd),
    activeMs: Math.max(0, spent.activeMs),
  };
}

// 終えていない直しより前に、設計の役割が使った分。役割の合計から引くと、その直しが使った分になる。
// 設計、最初の見本、終えた直しを足す。設計の記録の金額は、見本の分を含まない。
function spentBeforeRevision(
  deps: Pick<RunContext["deps"], "designMockups">,
  design: RunDesign,
  revisions: readonly MockupRevision[],
): Spend {
  // 終えていない直しの分は 0 なので、除かずに足してよい。
  return [deps.designMockups.firstUsage(design.runId), ...revisions].reduce(
    (sum: Spend, one) => ({
      costUsd: sum.costUsd + one.costUsd,
      activeMs: sum.activeMs + one.activeMs,
    }),
    { costUsd: design.costUsd, activeMs: design.activeMs },
  );
}

async function revisionResultOf(
  context: RunContext,
  input: {
    readonly design: RunDesign;
    readonly revisions: readonly MockupRevision[];
    readonly open: MockupRevision;
    readonly base: Spend;
  },
): Promise<MockupRevisionResult> {
  const { design, revisions, open, base } = input;
  // 始めた直しは、残りが減っていても、見送りにしない。使った分があるので、上限のほうで止める。
  const started = roleUsageOf(context, "design").costUsd > base.costUsd;
  const skipped = started
    ? undefined
    : mockupSkipReason(runLeftOf(context), context.stageLimits.mockup);
  if (skipped !== undefined) return { outcome: "skipped", reason: skipped };
  const asked = await untilStop(context, "mockup revision", async () => {
    const file = await writeMockupFile(context, context.run.id);
    const current = context.deps.designMockups.findByRun(context.run.id);
    // 直す元を読ませられなければ、人が見ていない見本を作らせず、直せなかったことにする。
    if (file === undefined || current?.outcome !== "drawn") {
      throw new RunFailure("agent_error", "the mockup to revise is not there");
    }
    return askForMockup(context, {
      base,
      prompt: (method) =>
        mockupRevisionPrompt(
          {
            screen: screenOf(design.details) ?? "",
            file,
            openPoints: current.openPoints,
            notes: [
              ...revisions.filter(({ result }) => result?.outcome === "drawn"),
              open,
            ].map(({ note }) => note),
            places: open.places ?? [],
          },
          () => context.deps.ids.generate(),
          method,
        ),
      revising: true,
    });
  });
  if (asked.stop !== undefined) {
    return { outcome: "failed", reason: asked.stop };
  }
  const answer = asked.value;
  if (answer === undefined) return { outcome: "failed", reason: "no_mockup" };
  return answer.outcome === "not_needed"
    ? { outcome: "declined", reason: answer.reason }
    : answer;
}

// 設計を書いたセッションの続きで、見本を書かせるか、直させる。決まった形の答えを、2回頼んでも得られなければ undefined。
async function askForMockup(
  context: RunContext,
  request: {
    /** 頼む前に、設計の役割が使っていた分。 */
    readonly base: Spend;
    /** 材料を読むよう頼む文。引数は、見本の書き方のファイル。 */
    readonly prompt: (method: string | undefined) => string;
    readonly revising: boolean;
  },
) {
  const { deps, extensionDir, methods } = context;
  const { base, revising } = request;
  // 上限は、頼む前の時点から数える。止まって続けても、新しい上限にはならない。
  const cap = grantedCap(context.stageLimits.mockup, {
    spent: minus(roleUsageOf(context, "design"), base),
    left: runLeftOf(context),
    reserve: MOCKUP_LIMITS,
  });
  const session = context.secondarySession("design", {
    cap: capFrom(cap, base),
    onReadAudit: readAuditLogger(context, "mockup"),
  });
  const purpose = launchPurposeOfRole("design");
  const files = designMethodsIn(extensionDir, methods);
  await session.read(
    request.prompt(files.screen),
    purpose,
    // 設計のやり直しでは前の見本を、見本の直しでは今の見本を、同じセッションで読む。外を読んだ数に入れない。
    [...Object.values(files), mockupFilePath(deps.dirs, context.run.id)],
    DRAWING_MOCKUP_LAUNCH,
  );
  let refusal: MockupRefusal | undefined;
  for (let asked = 0; asked < 2; asked += 1) {
    const last = refusal;
    const answered = await askInForm(session, {
      prompt: async (form) => mockupReportPrompt(form, last, revising),
      jsonSchema: deps.designMockupFormat.jsonSchema,
      purpose,
      label: DRAWING_MOCKUP_LAUNCH,
    });
    const read = readMockup(deps.designMockupFormat.parse(answered.value));
    if (read.refusal === undefined) return read.result;
    refusal = read.refusal;
  }
  return undefined;
}
