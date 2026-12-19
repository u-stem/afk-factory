import { RunStopped } from "@/server/application/run-control";
import type { RunContext } from "@/server/application/run-work-item-context";
import type { VerifiedConfig } from "@/server/application/run-work-item-verification";
import { agentCommands } from "@/server/domain/agent-commands";
import { verifiedCommands } from "@/server/domain/body-commands";
import { unbackedParts } from "@/server/domain/command-backing";
import {
  type ClaimCheck,
  NOTHING_TO_CHECK,
} from "@/server/domain/pr-claim-check";
import { workTreeOwnerId } from "@/server/domain/run";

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
 * 本文の確かめの結果を、実行に保存する。同じ実行の結果は、置き換える。
 *
 * 保存できなくても、投げずに、ログに残す。
 *
 * @param context 実行。
 * @param check 保存する結果。
 */
export function saveClaimCheck(context: RunContext, check: ClaimCheck): void {
  guarded(context, "save the claim check", () => {
    context.deps.claimChecks.save(
      context.run.id,
      check,
      context.deps.clock.now(),
    );
  });
}

/** 実行の作業ログから読む、動かしたコマンドの、文字数の合計の上限。同じコマンドは1回だけ数える。超えたら、ログは不完全とみなす。 */
const LOG_COMMAND_CHARS_MAX = 1_000_000;

/** 本文の確かめが挙げる主張の数の上限。 */
const CLAIMS_MAX = 50;

/** 作業ログのコマンド1つの、数える長さの上限(文字数)。`unbackedParts` が読む長さと同じ。 */
const LOG_COMMAND_LENGTH_MAX = 10_000;

/**
 * 同じ作業のフォルダの実行すべての作業ログから、エージェントが動かしたコマンドを読む。
 *
 * 作業ログは、実行ごとの別のファイルである。修正の実行と続きの実行は、前の実行が動かしたコマンドも裏づけにするため、全部読む。
 * 次のどれかがあれば、ログは不完全とみなし、何も返さない。
 * - 大きいので、先頭を読まなかったログ
 * - エージェントを起動した記録があるのに、空のログ
 * - 動かしたコマンドの文字数の合計が、上限(`LOG_COMMAND_CHARS_MAX`)を超えるログ
 * 作業ログは、実行ごとに1つずつ読み、読むたびにコマンドを取り出す。ほかの処理に時間を渡しながら進め、全体の仕事を上限で抑える。
 * 同じコマンドは1回だけ数え、1つのコマンドは先頭から10,000文字までを数える。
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
  const commands = new Set<string>();
  let chars = 0;
  for (const runId of members) {
    const source = await deps.workLog.read(runId);
    const lost =
      source.lines.length === 0 && (launched.get(runId)?.length ?? 0) > 0;
    if (source.headCut || lost) return undefined;
    for (const command of agentCommands(source.lines)) {
      const counted = command.slice(0, LOG_COMMAND_LENGTH_MAX);
      if (commands.has(counted)) continue;
      chars += counted.length;
      if (chars > LOG_COMMAND_CHARS_MAX) return undefined;
      commands.add(counted);
    }
  }
  return [...commands];
}

/**
 * PR の本文の「確認したこと」に書いたコマンドを、記録と照らす。
 *
 * 結果は保存しない。PR に書いたと分かった後に、`saveClaimCheck` で保存する。
 * 記録するだけで、PR の作り方も、本文も、変えない。止める合図(`RunStopped`)のほかは、何があっても投げない。
 * 読めないログ、ないファイル、想定しない失敗は、確かめなかった結果(`failed`)にして、ログに残す。
 * 見つけたコマンドがなければ、何も読まない。本文が代わりの文のときも、読まない。
 * 照らす記録は、検証の名前とコマンド、準備のコマンド、同じ作業のフォルダの実行すべての作業ログのコマンドである。
 * 本文のコマンドは、つないだ文(`&&` `;` など)のうち、記録に裏づけられない文だけを、主張にする(`unbackedParts`)。主張は50件までである。
 * ログが不完全なときは、何も挙げず、不完全だったことを結果にする。
 *
 * @param context 実行。
 * @param input `body` は、確かめる本文(エージェントが書いた部分)。`standIn` は、本文がファクトリーの代わりの文なら true。`verification` は、検証に使った設定。
 * @returns 結果。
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
  if (examined === 0) return NOTHING_TO_CHECK;
  if (input.standIn) {
    return { outcome: "failed", examined, reason: "stand_in" };
  }
  let check: ClaimCheck;
  try {
    const logged = await readAgentCommands(context);
    // ログを読む間に、一時停止か中止を頼まれていれば、ここで受ける。
    context.stop.check();
    if (logged === undefined) {
      check = { outcome: "failed", examined, reason: "log_incomplete" };
    } else {
      const unbacked = unbackedParts([
        ...input.verification.checks.flatMap((check) => [
          check.name,
          check.run,
        ]),
        ...(context.config?.setup ?? []),
        ...logged,
      ]);
      const quotes = [...new Set(commands.flatMap(unbacked))];
      check = {
        outcome: "checked",
        examined,
        claims: quotes.slice(0, CLAIMS_MAX).map((quote) => ({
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
  return check;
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
