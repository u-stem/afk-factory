import { askInForm } from "@/server/application/run-work-item-answer";
import {
  type AgentSession,
  type MainStage,
  type RunContext,
  runLeftOf,
  UsageLimitReached,
} from "@/server/application/run-work-item-context";
import { optionalLaunchFailure } from "@/server/application/run-work-item-optional-launch";
import {
  lookAtScreensPrompt,
  unseenScreensPrompt,
} from "@/server/application/run-work-item-screen-look-prompts";
import {
  branchAfterWork,
  isAt,
  putBack,
} from "@/server/application/run-work-item-worktree";
import {
  SCREEN_LOOK_LIMITS,
  SCREEN_LOOK_RESERVE,
  SCREEN_LOOK_STATES,
} from "@/server/domain/screen-look";
import {
  grantedCap,
  type RunLeft,
  shortageOf,
  type StageReserve,
} from "@/server/domain/stage-cap";
import { touchesUiCode } from "@/server/domain/ui-code";
import type { LaunchLabel } from "@/server/domain/work-log";

// 戻すのに失敗したときの、失敗の詳細に書く句。
const AFTER_LOOK = "the look at the changed screens";

// 始めるのに要る額。
const LEAST = {
  capUsd: SCREEN_LOOK_LIMITS.leastUsd,
  capMs: SCREEN_LOOK_LIMITS.leastMs,
};

type Look = {
  /** 上限を掛ける段。 */
  readonly stage: Exclude<MainStage, "fix_findings">;
  /** この作業の前の先頭。ここから後の変更が、画面のコードに触れたときだけ確かめる。 */
  readonly from: string;
  /** 予備を引く前の、使ってよい金額と時間の残り。 */
  readonly left: RunLeft;
  /** 後の仕事のために残す分。 */
  readonly reserve: StageReserve;
  /** 起動の名前。省くと、起動する時点の実行の段階。 */
  readonly label?: LaunchLabel;
};

// 確かめる先頭。画面のコードを変えていないか、作業のフォルダにコミットしていない変更が残るときは undefined。
// 変更が残るときに見させると、失敗した起動の後に戻せない。後の検証が、コミットさせる。
async function headToLook(
  context: RunContext,
  from: string,
): Promise<string | undefined> {
  const { deps, run } = context;
  const head = await deps.git.branchHead(
    run.repository,
    context.worktree,
    run.branch,
  );
  if (head === undefined || head === from) return undefined;
  const changes = await deps.git.changesSince(run.repository, from, head);
  context.stop.check();
  if (!touchesUiCode(changes.map(({ path }) => path))) return undefined;
  if (await isAt(context, head)) return head;
  deps.log(
    `The changed screens of run ${run.id} were not checked: the worktree has uncommitted changes`,
  );
  return undefined;
}

// 確かめる先頭を読む(`headToLook`)。git を読めなければ、ログに残して、確かめない。後の検証が、同じ git を読んで確かめる。
async function readHeadToLook(
  context: RunContext,
  from: string,
): Promise<string | undefined> {
  try {
    return await headToLook(context, from);
  } catch (error) {
    context.stop.check();
    context.deps.logError(
      `Failed to read whether run ${context.run.id} changed the screens:`,
      error,
    );
    return undefined;
  }
}

// 見られるのに見ていない画面を挙げさせる。答えを読めなければ、ログに残して、ないものとする。
async function screensToLook(
  context: RunContext,
  session: AgentSession,
  label: LaunchLabel | undefined,
): Promise<readonly string[]> {
  const { deps, run } = context;
  const answered = await askInForm(session, {
    prompt: async (form) => unseenScreensPrompt(form),
    jsonSchema: deps.unseenScreens.jsonSchema,
    purpose: "text",
    ...(label === undefined ? {} : { label }),
  });
  const screens = deps.unseenScreens.parse(answered.value);
  if (screens === undefined) {
    deps.log(`The unseen screens of run ${run.id} could not be read`);
    return [];
  }
  // 文は、エージェントが書いた、信頼しない文なので、ログには数だけを残す。文は、作業ログで読める。
  const counts = SCREEN_LOOK_STATES.map(
    (state) =>
      `${state}=${screens.filter((screen) => screen.state === state).length}`,
  );
  deps.log(`The unseen screens of run ${run.id}: ${counts.join(" ")}`);
  return screens
    .filter(({ state }) => state === "can_look")
    .slice(0, SCREEN_LOOK_LIMITS.screens)
    .map(({ screen }) => screen);
}

// 挙げさせて、残りがあれば見させる。残りがなければ false。
// 見させる起動がブランチを動かすか、途中で終わらなければ、起動の前の先頭に戻す。見る前の作業を失わないため。
async function lookOnce(
  context: RunContext,
  session: AgentSession,
  look: Look,
  head: string,
): Promise<boolean> {
  const { deps, run } = context;
  try {
    const screens = await screensToLook(context, session, look.label);
    if (screens.length === 0) return false;
    await session.work(
      lookAtScreensPrompt(screens, () => deps.ids.generate()),
      "build",
      look.label,
    );
  } catch (error) {
    // 利用の上限は、作業の起動と同じに待たせる。
    // 直す段では、確かめだけをやめる。投げると、直しの記録が途中のまま残り、再開した実行が、済んだ直しを捨てるため(`settleInterruptedFix`)。
    if (error instanceof UsageLimitReached && look.stage !== "look_in_fix") {
      throw error;
    }
    const failure = optionalLaunchFailure(error);
    deps.logError(
      `The look at the changed screens of run ${run.id} did not finish:`,
      failure.log,
    );
    if (!(await isAt(context, head))) await putBack(context, head, AFTER_LOOK);
    return false;
  }
  // 直す段の検証は、1回しか直させない。コミットしていない変更をその1回で直させて、指摘の直しごと失わないよう、ここで戻す。
  const leftInFix =
    look.stage === "look_in_fix" && !(await deps.git.isClean(context.worktree));
  if (leftInFix || (await branchAfterWork(context, head)) === "moved") {
    deps.log(
      `The look at the changed screens of run ${run.id} was put back: reason=${leftInFix ? "uncommitted" : "branch_moved"}`,
    );
    await putBack(context, head, AFTER_LOOK);
    return false;
  }
  return true;
}

// 段だけの上限を掛けたセッションを開く。残りが足りなければ、ログに残して undefined。
function openLook(context: RunContext, look: Look): AgentSession | undefined {
  const shortage = shortageOf(look.left, [LEAST], look.reserve);
  if (shortage !== undefined) {
    context.deps.log(
      `The changed screens of run ${context.run.id} were not checked: reason=${shortage}`,
    );
    return undefined;
  }
  // 予備は、起動に渡す上限から引く。始める前に見るだけだと、見させる起動が予備まで使う。
  return context.cappedSession(
    grantedCap(SCREEN_LOOK_LIMITS, {
      spent: { costUsd: 0, activeMs: 0 },
      left: look.left,
      reserve: look.reserve,
    }),
    look.stage,
  );
}

/**
 * 変えた画面のうち、見られるのに、最後のコードで見ていないものを、検証の前に見させる。
 *
 * 作業が画面のコード(`touchesUiCode`)を変えたときだけ行う。残った画面を決まった形で挙げさせ、見られるもの(`can_look`)が残れば、同じセッションに見させる。
 * 指示の文だけでは、見られる画面を、見ていないと本文に書いたまま PR を出すことがあるため。
 * 見させるのは `SCREEN_LOOK_LIMITS.rounds` 回までで、毎回、挙げさせ直す。それでも残った画面は、PR の本文に書かせる。
 * 残りが足りないとき、答えを読めないとき、起動が終わらなかったときは、ログに残して進む。実行は失敗にしない。
 * 一時停止と中止、拡張の食い違いは、そのまま通す。利用の上限も通すが、指摘を直す段(`look_in_fix`)では、起動が終わらなかったときと同じに進む。
 *
 * @param context 準備を終えた実行。
 * @param look 段と、確かめる範囲と、使ってよい分。
 * @returns エージェントを起動したか。起動したなら、`look.left` は、もう古い。
 */
export async function lookAtUnseenScreens(
  context: RunContext,
  look: Look,
): Promise<boolean> {
  let session: AgentSession | undefined;
  for (let round = 0; round < SCREEN_LOOK_LIMITS.rounds; round += 1) {
    const head = await readHeadToLook(context, look.from);
    if (head === undefined) return session !== undefined;
    session ??= openLook(context, look);
    if (session === undefined) return false;
    if (!(await lookOnce(context, session, look, head))) return true;
  }
  context.deps.log(
    `The looks at the changed screens of run ${context.run.id} reached the limit of ${SCREEN_LOOK_LIMITS.rounds}: what is still unseen was not asked`,
  );
  return true;
}

/**
 * 実装か修正の作業の後に、見ていない画面を見させる(`lookAtUnseenScreens`)。
 *
 * 初期設定のタスクは、画面を変えないので、行わない。
 *
 * @param context 作業を終えた実行。
 */
export async function lookAfterWork(context: RunContext): Promise<void> {
  if (context.config === null) return;
  await lookAtUnseenScreens(context, {
    stage: "look_at_screens",
    from: context.base,
    left: runLeftOf(context),
    reserve: SCREEN_LOOK_RESERVE,
  });
}
