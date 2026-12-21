import type { Clock } from "@/server/application/ports/clock";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";

/**
 * 読み込みで読めなかった理由。
 *
 * - gh の失敗の種類(`GhFailure`)
 * - `repository_unreadable`: GitHub が、リポジトリを読めないと答えた(見つからない、権限がない)
 * - `other_repository`: 登録したものと別のリポジトリが答えた(作り直されたか、名前を取られた)
 * - `not_reached`: 前のリポジトリで回数の上限に当たったので、この回は読まなかった
 * - `label_prefix_invalid`: プロダクトのラベルの接頭辞が、決まりを外れている
 * - `unexpected_error`: 扱う途中で例外が起きた
 *
 * 画面と端末に出すのは、この種類ごとに決まった文だけである。gh やエージェントの文は出さない。
 */
export const INTAKE_FAILURE_REASONS = [
  "gh_missing",
  "gh_timeout",
  "gh_network",
  "gh_rate_limited",
  "gh_unexpected",
  "gh_unauthenticated",
  "gh_token_rejected",
  "repository_unreadable",
  "other_repository",
  "not_reached",
  "label_prefix_invalid",
  "unexpected_error",
] as const;

type IntakeFailureReason = (typeof INTAKE_FAILURE_REASONS)[number];

/**
 * 読み込みで読めなかったもの1つと、その理由。
 *
 * - `repository`: 登録したリポジトリ。`name` は `owner/name` である
 * - `product`: プロダクト。`name` はプロダクトの名前である。そのプロダクトのラベルでは、どのリポジトリも読んでいない。同じリポジトリを、ほかのプロダクトの分として読むことはある
 * - `round`: 回そのものが、途中で投げた。どこまで読んだかは分からない
 */
export type IntakeFailure =
  | {
      readonly target: "repository" | "product";
      readonly name: string;
      readonly reason: IntakeFailureReason;
    }
  | { readonly target: "round"; readonly reason: "unexpected_error" };

/**
 * ラベルを付けた Issue か PR を読む1回の結果。
 *
 * - `off`: 設定が切れていて、GitHub を読まなかったか、読む途中で切れて、残りを読まなかった
 * - `read`: 読み終えた。`failures` は、読めなかったものを、出会った順に並べる。空なら、すべて読めた。読むリポジトリがなかったときも空である
 */
export type IntakeReadOutcome =
  | { readonly kind: "off" }
  | { readonly kind: "read"; readonly failures: readonly IntakeFailure[] };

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
  /** 最後に読み終えた回で、読めなかったものがあったか。`failures` が空でないことと同じである。 */
  readonly failed: boolean;
  /** 最後に読み終えた回で、読めなかったものと、その理由。出会った順に並べる。 */
  readonly failures: readonly IntakeFailure[];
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
  failures: readonly IntakeFailure[];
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
  const emptySlot = (): Slot => ({
    pending: false,
    running: false,
    lastReadAt: null,
    failures: [],
  });
  const slots: Record<GithubIntakeKind, Slot> = {
    issues: emptySlot(),
    pullRequests: emptySlot(),
  };
  const finish = (slot: Slot, failures: readonly IntakeFailure[]) => {
    slot.lastReadAt = deps.clock.now();
    slot.failures = failures;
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
      failed: slot.failures.length > 0,
      failures: slot.failures,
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
        if (outcome.kind === "read") finish(slot, outcome.failures);
      } catch (error) {
        finish(slot, [{ target: "round", reason: "unexpected_error" }]);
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
