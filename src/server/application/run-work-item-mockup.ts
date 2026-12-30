import { mockupFilePath } from "@/server/application/run-paths";
import { askInForm } from "@/server/application/run-work-item-answer";
import {
  roleUsageOf,
  type RunContext,
  runLeftOf,
  setPhase,
} from "@/server/application/run-work-item-context";
import {
  mockupPrompt,
  mockupReportPrompt,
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
import { GATE_DOCUMENTS } from "@/server/domain/gate-document";
import { minus } from "@/server/domain/review-readers";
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
    ? details?.sections.find(({ kind }) => kind === "screen")?.text
    : undefined;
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
    askForMockup(context, design, screen),
  );
  if (asked.stop !== undefined) {
    return { outcome: "failed", reason: asked.stop };
  }
  return asked.value ?? { outcome: "failed", reason: "no_mockup" };
}

// 設計を書いたセッションの続きで、見本を書かせる。決まった形の見本を、2回頼んでも得られなければ undefined。
async function askForMockup(
  context: RunContext,
  design: RunDesign,
  screen: string,
): Promise<MockupResult | undefined> {
  const { deps, extensionDir, methods } = context;
  // 上限は、設計を書き終えた時点から数える。止まって続けても、新しい上限にはならない。
  const cap = grantedCap(context.stageLimits.mockup, {
    spent: minus(roleUsageOf(context, "design"), design),
    left: runLeftOf(context),
    reserve: MOCKUP_LIMITS,
  });
  const session = context.secondarySession("design", {
    cap: capFrom(cap, design),
    onReadAudit: readAuditLogger(context, "mockup"),
  });
  const purpose = launchPurposeOfRole("design");
  const files = designMethodsIn(extensionDir, methods);
  await session.read(
    mockupPrompt(screen, () => deps.ids.generate(), files.screen),
    purpose,
    // 設計のやり直しでは、前の見本を、同じセッションで読んでいる。読み直しても、外を読んだ数に入れない。
    [...Object.values(files), mockupFilePath(deps.dirs, context.run.id)],
    DRAWING_MOCKUP_LAUNCH,
  );
  let refusal: MockupRefusal | undefined;
  for (let asked = 0; asked < 2; asked += 1) {
    const last = refusal;
    const answered = await askInForm(session, {
      prompt: async (form) => mockupReportPrompt(form, last),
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
