import { RunStopped } from "@/server/application/run-control";
import type { RunContext } from "@/server/application/run-work-item-context";
import type { VerifiedConfig } from "@/server/application/run-work-item-verification";
import { agentCommands } from "@/server/domain/agent-commands";
import { verifiedCommands } from "@/server/domain/body-commands";
import { backedByRecord } from "@/server/domain/command-backing";
import {
  type ClaimCheck,
  NOTHING_TO_CHECK,
} from "@/server/domain/pr-claim-check";
import { workTreeOwnerId } from "@/server/domain/run";

// 確かめの結果を、実行に保存して返す。保存できなくても、結果は返す。
function remember(context: RunContext, check: ClaimCheck): ClaimCheck {
  guarded(context, "save the claim check", () => {
    context.deps.claimChecks.save(
      context.run.id,
      check,
      context.deps.clock.now(),
    );
  });
  return check;
}

// 本文の確かめに使う読み書きを、失敗しても投げずに、ログに残して続ける。
// 本文の確かめは記録するだけなので、保存や読み出しの失敗で、PR を作る流れを止めない。
function guarded<T>(
  context: RunContext,
  what: string,
  action: () => T,
): T | undefined {
  try {
    return action();
  } catch (error) {
    context.deps.logError(`Failed to ${what} of run ${context.run.id}:`, error);
    return undefined;
  }
}

/**
 * 同じ作業のフォルダの実行すべての作業ログから、エージェントが動かしたコマンドを読む。
 *
 * 作業ログは、実行ごとの別のファイルである。修正の実行と続きの実行は、前の実行が動かしたコマンドも裏づけにするため、全部読む。
 * 次のどれかがあれば、ログは不完全とみなし、何も返さない。
 * - 大きいので、先頭を読まなかったログ
 * - エージェントを起動した記録があるのに、空のログ
 *
 * @param context 実行。
 * @returns コマンドの文。ログが不完全なら undefined。
 */
async function readAgentCommands(
  context: RunContext,
): Promise<readonly string[] | undefined> {
  const { deps, run } = context;
  const owner = workTreeOwnerId(run);
  const members = [
    run.id,
    ...deps.runs
      .listByWorkItem(run.workItemId)
      .filter(
        (other) => other.id !== run.id && workTreeOwnerId(other) === owner,
      )
      .map((other) => other.id),
  ];
  const launched = deps.launchRecords.listByWorkItem(run.workItemId);
  const commands: string[] = [];
  for (const runId of members) {
    const source = await deps.workLog.read(runId);
    const lost =
      source.lines.length === 0 && (launched.get(runId)?.length ?? 0) > 0;
    if (source.headCut || lost) return undefined;
    commands.push(...agentCommands(source.lines));
  }
  return commands;
}

/**
 * PR の本文の「確認したこと」に書いたコマンドを、記録と照らし、結果を実行に保存する。
 *
 * 記録するだけで、PR の作り方も、本文も、変えない。止める合図(`RunStopped`)のほかは、何があっても投げない。
 * 読めないログ、ないファイル、想定しない失敗は、確かめなかった結果(`failed`)にして、ログに残す。
 * 見つけたコマンドがなければ、何も読まない。本文が代わりの文のときも、読まない。
 * 照らす記録は、検証の名前とコマンド、準備のコマンド、同じ作業のフォルダの実行すべての作業ログのコマンドである。
 * ログが不完全なときは、何も挙げず、不完全だったことを結果にする。
 *
 * @param context 実行。
 * @param input `body` は、確かめる本文(エージェントが書いた部分)。`standIn` は、本文がファクトリーの代わりの文なら true。`verification` は、検証に使った設定。
 * @returns 結果。保存できなくても返す。
 */
export async function checkBodyClaims(
  context: RunContext,
  input: {
    readonly body: string;
    readonly standIn: boolean;
    readonly verification: VerifiedConfig;
  },
): Promise<ClaimCheck> {
  const commands = verifiedCommands(input.body);
  const examined = commands.length;
  if (examined === 0) return remember(context, NOTHING_TO_CHECK);
  if (input.standIn) {
    return remember(context, {
      outcome: "failed",
      examined,
      reason: "stand_in",
    });
  }
  let check: ClaimCheck;
  try {
    const logged = await readAgentCommands(context);
    // ログを読む間に、一時停止か中止を頼まれていれば、ここで受ける。
    context.stop.check();
    if (logged === undefined) {
      check = { outcome: "failed", examined, reason: "log_incomplete" };
    } else {
      const backed = backedByRecord([
        ...input.verification.checks.flatMap((check) => [
          check.name,
          check.run,
        ]),
        ...(context.config?.setup ?? []),
        ...logged,
      ]);
      check = {
        outcome: "checked",
        examined,
        claims: commands
          .filter((command) => !backed(command))
          .map((quote) => ({
            quote,
            verdict: "unsupported" as const,
            source: "rule" as const,
          })),
      };
    }
  } catch (error) {
    if (error instanceof RunStopped) throw error;
    context.deps.logError(
      `Failed to check the commands in the pull request body of run ${context.run.id}:`,
      error,
    );
    check = { outcome: "failed", examined, reason: "error" };
  }
  return remember(context, check);
}

/**
 * この実行が保存した、本文の確かめの結果を読む。
 *
 * 再開した実行が、見つけた PR を使うときに、前の流れが書いた記録を、確かめ直さずに作るために使う。
 * 読めなければ、なかったことにして、ログに残す。
 *
 * @param context 実行。
 * @returns 結果。なければ undefined。
 */
export function savedClaimCheck(context: RunContext): ClaimCheck | undefined {
  return guarded(context, "read the claim check", () =>
    context.deps.claimChecks.find(context.run.id),
  );
}

/**
 * この実行が保存した、本文の確かめの結果を消す。
 *
 * 確かめた本文を、PR に書かなかったときに使う。結果が、PR の本文の結果として、次の修正の実行に引き継がれないようにするため。
 *
 * @param context 実行。
 */
export function forgetClaimCheck(context: RunContext): void {
  guarded(context, "remove the claim check", () => {
    context.deps.claimChecks.remove(context.run.id);
  });
}

/**
 * 同じ PR の、前の実行が保存した、本文の確かめの結果を返す。
 *
 * 同じ PR の実行は、PR を作った実行と、その修正の実行である(`carriedRisk` と同じ)。この実行は含めない。
 * そのうち、結果を持つ、いちばん新しい実行の値を選ぶ。
 * 本文を置き換えない修正の実行が、記録に書く結果として、引き継ぐために使う。
 * 読めなければ、なかったことにして、ログに残す。
 *
 * @param context 修正の実行。
 * @param originRunId PR を作った実行の ID。
 * @returns 前の結果。なければ undefined。
 */
export function carriedClaimCheck(
  context: RunContext,
  originRunId: string,
): ClaimCheck | undefined {
  const { deps, run } = context;
  return guarded(context, "read the claim check of the earlier runs", () => {
    for (const earlier of deps.runs.listByWorkItem(run.workItemId)) {
      if (
        earlier.id === run.id ||
        !(earlier.id === originRunId || earlier.originRunId === originRunId)
      ) {
        continue;
      }
      const found = deps.claimChecks.find(earlier.id);
      if (found !== undefined) return found;
    }
    return undefined;
  });
}
