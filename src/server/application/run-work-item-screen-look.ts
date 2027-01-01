import { askInForm } from "@/server/application/run-work-item-answer";
import {
  type AgentSession,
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
  /** 作業を続けるセッション。段の上限を掛けてあること。 */
  readonly session: AgentSession;
  /** この作業の前の先頭。ここから後の変更が、画面のコードに触れたときだけ確かめる。 */
  readonly from: string;
  /** 使ってよい金額と時間の残り。 */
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
  return (await isAt(context, head)) ? head : undefined;
}

// 見られるのに見ていない画面を挙げさせる。答えを読めなければ、ログに残して、ないものとする。
async function screensToLook(
  context: RunContext,
  { session, label }: Look,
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
  return screens
    .filter(({ state }) => state === "can_look")
    .slice(0, SCREEN_LOOK_LIMITS.screens)
    .map(({ screen }) => screen);
}

// 挙げさせて、残りがあれば見させる。残りがなければ false。
// 見させる起動がブランチを動かすか、途中で終わらなければ、起動の前の先頭に戻す。見る前の作業を失わないため。
async function lookOnce(context: RunContext, look: Look): Promise<boolean> {
  const { deps, run } = context;
  let head: string | undefined;
  try {
    head = await headToLook(context, look.from);
  } catch (error) {
    // 止める合図は、そのまま通す。git を読めないことでは、実行を止めない。後の検証が、同じ git を読んで確かめる。
    context.stop.check();
    deps.logError(
      `Failed to read whether run ${run.id} changed the screens:`,
      error,
    );
  }
  if (head === undefined) return false;
  try {
    const screens = await screensToLook(context, look);
    if (screens.length === 0) return false;
    await look.session.work(
      lookAtScreensPrompt(screens, () => deps.ids.generate()),
      "build",
      look.label,
    );
  } catch (error) {
    // 利用の上限は、作業の起動と同じに待たせる。
    if (error instanceof UsageLimitReached) throw error;
    const failure = optionalLaunchFailure(error);
    deps.logError(
      `The look at the changed screens of run ${run.id} did not finish:`,
      failure.log,
    );
    if (!(await isAt(context, head))) await putBack(context, head, AFTER_LOOK);
    return false;
  }
  if ((await branchAfterWork(context, head)) === "moved") {
    await putBack(context, head, AFTER_LOOK);
    return false;
  }
  return true;
}

/**
 * 変えた画面のうち、見られるのに、最後のコードで見ていないものを、検証の前に見させる。
 *
 * 作業が画面のコード(`touchesUiCode`)を変えたときだけ行う。残った画面を決まった形で挙げさせ、見られるもの(`can_look`)が残れば、同じセッションに見させる。
 * 指示の文だけでは、見られる画面を、見ていないと本文に書いたまま PR を出すことがあるため。
 * 見させるのは `SCREEN_LOOK_LIMITS.rounds` 回までで、毎回、挙げさせ直す。それでも残った画面は、PR の本文に書かせる。
 * 残りが足りないとき、答えを読めないとき、起動が終わらなかったときは、ログに残して進む。実行は失敗にしない。
 * 一時停止と中止、利用の上限、拡張の食い違いは、そのまま通す。
 *
 * @param context 準備を終えた実行。
 * @param look セッションと、確かめる範囲と、使ってよい分。
 */
export async function lookAtUnseenScreens(
  context: RunContext,
  look: Look,
): Promise<void> {
  const shortage = shortageOf(look.left, [LEAST], look.reserve);
  if (shortage !== undefined) {
    context.deps.log(
      `The changed screens of run ${context.run.id} were not checked: reason=${shortage}`,
    );
    return;
  }
  for (let round = 0; round < SCREEN_LOOK_LIMITS.rounds; round += 1) {
    if (!(await lookOnce(context, look))) return;
  }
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
  const left = runLeftOf(context);
  const cap = grantedCap(SCREEN_LOOK_LIMITS, {
    spent: { costUsd: 0, activeMs: 0 },
    left,
    reserve: SCREEN_LOOK_RESERVE,
  });
  await lookAtUnseenScreens(context, {
    session: context.cappedSession(cap, "look_at_screens"),
    from: context.base,
    left,
    reserve: SCREEN_LOOK_RESERVE,
  });
}
