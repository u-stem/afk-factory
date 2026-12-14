import {
  roleUsageOf,
  type RunContext,
  RunFailure,
  setPhase,
} from "@/server/application/run-work-item-context";
import {
  designPrompt,
  designReportPrompt,
} from "@/server/application/run-work-item-design-prompts";
import { designCap } from "@/server/domain/design";
import type { SecondarySessionRole } from "@/server/domain/run-session";

// 設計のセッションの役割。
const ROLE: SecondarySessionRole = "design";

/**
 * 実装の前に、設計の段階が、読む道具だけの新しいセッションで設計を書かせ、実行に記録する。
 *
 * 設計のパターン(`design_first`)の、新しく着手した実行(修正の実行と、入力待ちから続けた実行を除く)だけが通る。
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
  // 上限は、設計の役割の合計に掛ける。中断した前の起動の分を含むので、再開のたびに、新しい上限にはならない。
  const cap = designCap({
    spent: roleUsageOf(context, ROLE),
    left: {
      budgetUsd: context.usage.budgetLeft(),
      timeMs: context.usage.timeLeft(),
    },
  });
  if (cap.kind === "short") {
    throw new RunFailure(
      cap.limit === "budget" ? "budget_exceeded" : "time_exceeded",
      `the run has too little ${cap.limit === "budget" ? "budget" : "time"} left for the design and the implementation`,
    );
  }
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
  await session.read(designPrompt(item, () => deps.ids.generate()));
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
