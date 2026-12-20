import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";

/**
 * ラベルを付けた Issue か PR を読む1回の結果。
 *
 * - `off`: 設定が切れていて、GitHub を読まなかったか、読む途中で切れて、残りを読まなかった
 * - `read`: 読むべきリポジトリを、すべて読めた。読むリポジトリがなかったときも含む
 * - `failed`: 読めなかったリポジトリがある(gh の失敗、読めないリポジトリ、別のリポジトリが答えた、扱う途中の例外)
 */
export type IntakeReadOutcome = "off" | "read" | "failed";

/** 読み込みの状態を分ける単位。Issue と、ラベルを付けた PR である。 */
type GithubIntakeKind = "issues" | "pullRequests";

/** 読み込み1種類の、今の様子。 */
export type GithubIntakeReadView = {
  /** 設定で入っているか。Issue は「Issue からの追加」、PR は「PR のレビュー」である。 */
  readonly enabled: boolean;
  /**
   * 読んでいるか、読むよう頼まれて、まだ読み始めていないか。
   *
   * 新しい作業の開始を止めていて、頼みを流せない間は、偽にする(`held`)。
   */
  readonly reading: boolean;
  /** 読むよう頼まれたが、新しい作業の開始を止めているので、止めが解けるまで読まないか。 */
  readonly held: boolean;
  /** 最後に読み終えた時刻。サーバーを起動してから、まだ読み終えていなければ null。 */
  readonly lastReadAt: Date | null;
  /** 最後に読み終えた回で、読めなかったリポジトリがあったか。 */
  readonly failed: boolean;
};

/** Issue と PR の読み込みの、今の様子。 */
export type GithubIntakeView = Readonly<
  Record<GithubIntakeKind, GithubIntakeReadView>
>;

/** Issue と PR の読み込みの様子を覚え、読む回を数える口。 */
export type GithubIntakeStatus = {
  /** 読むよう頼んだことを覚える。読み始めるまで、読んでいるとみなす。 */
  readonly requested: (kind: GithubIntakeKind) => void;
  /**
   * 読む1回を包み、始まりと終わりと結果を覚える関数を作る。
   *
   * 包んだ回が投げたときは、読めなかったとして覚え、例外はそのまま投げ直す。
   */
  readonly track: (
    kind: GithubIntakeKind,
    read: () => Promise<IntakeReadOutcome>,
  ) => () => Promise<void>;
  readonly view: () => GithubIntakeView;
};

type Slot = {
  pending: boolean;
  running: boolean;
  lastReadAt: Date | null;
  failed: boolean;
};

/**
 * Issue と PR の読み込みの様子を、メモリに覚える置き場を作る。
 *
 * サーバーを起こし直すと忘れる。起動の直後にも読むので、すぐ埋まる。
 * 設定が切れていて読まなかった回(`off`)は、最後に読んだ時刻を動かさない。
 * 頼みを覚えるのは、回が始まるまでである。回が流れている間の頼みは、見張りが直後にもう1回流すので、また覚える。
 * 止めている間(`held`)は、見張りが回を始めず、頼みを覚えるだけである。そこで、覚えた頼みを、読んでいるとはみなさない。
 * 止めが解けると、見張りが覚えた頼みを流すので、そのときに頼みを消す。
 *
 * @param deps `settings` は、入切を読む設定。`clock` は、読み終えた時刻を決める時計。
 *   `held` は、見張りが新しい回を始めない間か。見張りの口(`WatcherGate.skip`)と同じものを渡す。
 * @returns 頼みを覚える口、回を包む口、今の様子を返す口。
 */
export function createGithubIntakeStatus(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly clock: Clock;
  readonly held: () => boolean;
}): GithubIntakeStatus {
  const slots: Record<GithubIntakeKind, Slot> = {
    issues: { pending: false, running: false, lastReadAt: null, failed: false },
    pullRequests: {
      pending: false,
      running: false,
      lastReadAt: null,
      failed: false,
    },
  };
  const finish = (slot: Slot, failed: boolean) => {
    slot.lastReadAt = deps.clock.now();
    slot.failed = failed;
  };
  const viewOf = (
    slot: Slot,
    enabled: boolean,
    held: boolean,
  ): GithubIntakeReadView => {
    const waiting = slot.pending && !slot.running;
    return {
      enabled,
      reading: slot.running || (waiting && !held),
      held: waiting && held,
      lastReadAt: slot.lastReadAt,
      failed: slot.failed,
    };
  };
  return {
    requested: (kind) => {
      slots[kind].pending = true;
    },
    track: (kind, read) => async () => {
      const slot = slots[kind];
      slot.pending = false;
      slot.running = true;
      try {
        const outcome = await read();
        if (outcome !== "off") finish(slot, outcome === "failed");
      } catch (error) {
        finish(slot, true);
        throw error;
      } finally {
        slot.running = false;
      }
    },
    view: () => {
      const settings = deps.settings.get();
      const held = deps.held();
      return {
        issues: viewOf(slots.issues, settings.issueIntake, held),
        pullRequests: viewOf(
          slots.pullRequests,
          settings.pullRequestReview,
          held,
        ),
      };
    },
  };
}

export type ReadGithubNow = () => GithubIntakeView;

/**
 * ラベルを付けた Issue と PR を、次の間隔を待たずに読むよう頼むユースケースを作る。
 *
 * 設定が切れている種類は、頼まない。読むのは見張りで、終わりは待たない。
 * 新しい作業の開始を止めている間も、頼む。見張りが覚え、止めが解けた後に流す。答えの `held` が、そのことを伝える。
 * 見張りが流れている間に頼んだときは、その回の直後に1回だけ流す。読み込みは重ならない。
 *
 * @param deps `settings` は、入切を読む設定。`status` は、読み込みの様子の置き場。
 *   `requestIssues` と `requestPullRequests` は、それぞれの見張りに、すぐの回を頼む関数。
 * @returns 頼んだ直後の、読み込みの様子を返す関数。
 */
export function createReadGithubNow(deps: {
  readonly settings: Pick<FactorySettingsRepository, "get">;
  readonly status: Pick<GithubIntakeStatus, "requested" | "view">;
  readonly requestIssues: () => void;
  readonly requestPullRequests: () => void;
}): ReadGithubNow {
  return () => {
    const settings = deps.settings.get();
    // 見張りに頼む前に覚える。頼んだ回がすぐ始まると、回の始まりが頼みを消すため。
    if (settings.issueIntake) {
      deps.status.requested("issues");
      deps.requestIssues();
    }
    if (settings.pullRequestReview) {
      deps.status.requested("pullRequests");
      deps.requestPullRequests();
    }
    return deps.status.view();
  };
}
