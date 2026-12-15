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
  type DesignRedoMaterial,
  designReportPrompt,
} from "@/server/application/run-work-item-design-prompts";
import { designApproved, designCap } from "@/server/domain/design";
import type { FactorySettings } from "@/server/domain/factory-settings";
import { type FlowPattern, gateAfter } from "@/server/domain/flow-pattern";
import { isContinuation, workTreeOwnerId } from "@/server/domain/run";
import type { SecondarySessionRole } from "@/server/domain/run-session";

// 設計のセッションの役割。
const ROLE: SecondarySessionRole = "design";

/**
 * 設計を始めるには、実行の残りが、設計の上限の予備に足りないとき、実行を失敗にする例外を作る。
 *
 * 失敗の種類は、実行の上限と同じ(`budget_exceeded`、`time_exceeded`)である。段階が設計なので、画面は、設計の段階で上限に達したと書く。
 *
 * @param limit 足りない上限の種類。
 */
function shortFailure(limit: "budget" | "time"): RunFailure {
  return new RunFailure(
    limit === "budget" ? "budget_exceeded" : "time_exceeded",
    `the run has too little ${limit} left for the design and the implementation`,
  );
}

/**
 * 準備を始める前に、設計の段階を払えるかを確かめ、払えなければ実行を失敗にする。
 *
 * 設定の金額か時間の上限が、設計の予備より小さいと、設計の段階は、どの実行でも払えない。
 * 準備(複製の取り込み、作業のフォルダ、`setup`)が終わってから失敗にしないよう、始めてすぐに確かめる。
 * 失敗の種類は、設計の段階の失敗と同じである。実行の段階を設計にしてから失敗にするので、画面は、設計の段階で止まったと書く。
 * 準備を終えていない実行だけが通るので、設計の役割は、まだ何も使っていない。
 *
 * @param flow 実行の保存先と、実行の設定。
 */
export function assertDesignAffordable(flow: {
  readonly deps: RunContext["deps"];
  readonly run: RunContext["run"];
  readonly settings: FactorySettings;
}): void {
  const { deps, run, settings } = flow;
  const cap = designCap({
    spent: { costUsd: 0, activeMs: 0 },
    left: {
      budgetUsd: settings.budgetUsd - run.costUsd,
      timeMs: settings.timeLimitMinutes * MS_PER_MINUTE - run.activeMs,
    },
  });
  if (cap.kind === "short") {
    setPhase({ deps, run }, "designing");
    throw shortFailure(cap.limit);
  }
}

/**
 * 実行が、入力待ちから続けた実行かを答える。
 *
 * 設計のやり直しで足した実行も、連なりの最初の実行の作業のフォルダを使う(`isContinuation`)が、入力待ちの続きではない。
 * 自分で設計を書き、その設計で実装する。入力待ちの止まりも、持たない。
 *
 * @param context 実行。
 */
export function continuesInput(
  context: Pick<RunContext, "run" | "deps">,
): boolean {
  return (
    isContinuation(context.run) &&
    context.deps.designRedos.findByRun(context.run.id) === undefined
  );
}

// 設計のやり直しで足した実行が、設計を書き直すための材料。前の設計と、人の注文。やり直しの実行でなければ undefined。
// 前の設計が読み戻せなければ、書き直す元がないので、設計の段階の失敗(`no_design`)にする。
function redoMaterialOf(context: RunContext): DesignRedoMaterial | undefined {
  const { deps, run } = context;
  const redo = deps.designRedos.findByRun(run.id);
  if (redo === undefined) return undefined;
  const previous = deps.runDesigns.findByRun(redo.previousRunId);
  if (previous === undefined) {
    throw new RunFailure("no_design", "the design to redo is gone");
  }
  // この流れで、この実行までに頼んだ注文を、古い順に渡す。最後が、この実行の注文である。
  const flow = deps.designRedos.listInFlow(workTreeOwnerId(run));
  const upTo = flow.findIndex((item) => item.runId === run.id);
  const notes = flow.slice(0, upTo + 1).map((item) => item.note);
  return { previous, notes };
}

/**
 * 実装の前に、設計の段階が、読む道具だけの新しいセッションで設計を書かせ、実行に記録する。
 *
 * 設計のパターン(`design_first`)の、新しく着手した実行と、設計のやり直しで足した実行(修正の実行と、入力待ちから続けた実行を除く)だけが通る。
 * 設計のやり直しで足した実行は、前の設計と人の注文を渡して、設計を書き直させる。
 * 実行の段階を設計(`designing`)にして、リポジトリと作業項目のタイトルと説明を読ませる。
 * 続けて、決まった形の設計を書かせる。形に沿わなければ、1回だけ頼み直す。
 * 書けた設計は、内容の指紋を付けて、実行ごとに1件記録する。費用と時間は、設計の役割の合計である。
 * 主のセッションの ID と最後の文は、変えない。実装は、別のセッションで始める。
 *
 * この実行の設計がすでにあれば、何もしない。設計を記録した後に止まった実行が、設計をやり直さないため。
 * 設計の段階で止まった実行は、記録がなければ、新しいセッションで、設計を初めから書かせ直す(`fresh`)。
 *
 * 見送らない。失敗は、記録して進めず、実行を失敗にする。設計のない実装へ、黙って進まないため。
 * - 実行の金額か時間の残りが、実装を始める分の予備(`DESIGN_LIMITS`)に足りない: `budget_exceeded` か `time_exceeded`
 * - 設計の金額か時間の上限を使い切った(`SessionCapReached`): 呼ぶ側が、同じ種類の失敗にする
 * - エージェントの起動が失敗した: その種類の失敗
 * - 形に沿った設計を、2回頼んでも得られなかった: `no_design`
 * 設計の段階の失敗は、入力待ちにしない(`isParkableStop`)。一時停止と中止、利用の上限は、通常どおり通す。
 *
 * @param context 準備を終えた実行。
 */
export async function designBeforeImplementing(
  context: RunContext,
): Promise<void> {
  const { deps, run, item } = context;
  if (deps.runDesigns.findByRun(run.id) !== undefined) return;
  setPhase(context, "designing");
  context.stop.check();
  const redo = redoMaterialOf(context);
  // 上限は、設計の役割の合計に掛ける。中断した前の起動の分を含むので、再開のたびに、新しい上限にはならない。
  const cap = designCap({
    spent: roleUsageOf(context, ROLE),
    left: {
      budgetUsd: context.usage.budgetLeft(),
      timeMs: context.usage.timeLeft(),
    },
  });
  if (cap.kind === "short") throw shortFailure(cap.limit);
  const session = context.secondarySession(ROLE, {
    cap: { budgetUsd: cap.budgetUsd, timeMs: cap.timeMs },
    fresh: true,
    // 作業のフォルダの外を読んだ数は、数だけをログに残す。読んだ場所は、エージェントの出力なので、残さない。
    onReadAudit: (audit) => {
      const outside = audit?.outside ?? 0;
      if (outside > 0) {
        deps.logError(
          `The design of run ${run.id} read outside the worktree:`,
          outside,
        );
      }
    },
  });
  await session.read(designPrompt(item, () => deps.ids.generate(), redo));
  for (const retry of [false, true]) {
    const answered = await session.answer(
      designReportPrompt(retry),
      deps.designFormat.jsonSchema,
    );
    const design = deps.designFormat.parse(answered.structuredOutput);
    if (design !== undefined) {
      deps.runDesigns.record({
        ...design,
        runId: run.id,
        ...roleUsageOf(context, ROLE),
        createdAt: deps.clock.now(),
      });
      return;
    }
  }
  throw new RunFailure("no_design", "the agent wrote no valid design");
}

/**
 * 設計を書いた後に、パターンが門を持つなら、人が設計を承認するまで、実行を止める。
 *
 * 実装を始める前に呼ぶ。設計が記録してあり、人の承認が、今の設計の指紋と合っていれば、何もしない。
 * そうでなければ、`GateReached` を投げる。`settle` が、実行を一時停止にする(段階は設計のまま、作業のフォルダは残す)。
 * 再開した実行も、ここを通る。設計の記録があれば、新しい設計を書かせず(費用もかけず)、承認だけを確かめる。
 * 承認せずに「再開」を押しても、同じ理由で止まる。実装のセッションは、承認の後にしか始まらない。
 *
 * @param context 設計を書いた(記録した)実行。
 * @param pattern 実行のパターン(`patternOfRun`)。
 */
export function holdForDesignReview(
  context: RunContext,
  pattern: FlowPattern,
): void {
  const gate = gateAfter(pattern, "design");
  if (gate === undefined) return;
  const design = context.deps.runDesigns.findByRun(context.run.id);
  if (design !== undefined && designApproved(design)) return;
  context.stop.check();
  throw new GateReached(gate.pauseReason);
}
