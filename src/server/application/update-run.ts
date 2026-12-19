import type { FactoryHold } from "@/server/application/factory-hold";
import type { Clock } from "@/server/application/ports/clock";
import type { UpdateRecords } from "@/server/application/ports/update-records";
import type { UpdateStarter } from "@/server/application/ports/update-starter";
import type { ReleaseWatch } from "@/server/application/watch-release";
import {
  RESERVATION_HOLD_SECONDS,
  type ResolvedUpdate,
  resolveUpdateView,
  type UpdateAttempt,
  type UpdateView,
} from "@/server/domain/update-run";

/** 更新の予約の結果。`not_updatable` は、今の状態では、更新を始められないこと。 */
type ReserveUpdateResult =
  | { readonly ok: true; readonly view: UpdateView }
  | { readonly ok: false; readonly reason: "not_updatable" };

/** 更新の取り消しの結果。`update_started` は、更新がもう始まっていて、取り消せないこと。 */
type CancelUpdateResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "update_started" };

/** 画面から始める更新。 */
export type UpdateRun = {
  /** 画面が示す、更新の状態。更新の記録を読む。 */
  readonly view: () => Promise<UpdateView>;
  /**
   * 更新を予約する。
   *
   * 新しい版があり、妨げがないとき(`available`)と、前の更新が失敗した後で、もう一度始められるときだけ受ける。
   * 予約した更新と、始めた更新に、もう一度頼んだときは、同じ状態を返す。
   * 予約したら、すぐ新しい作業の開始を止める。動いている作業が終わるのは、見張り(`tick`)が待つ。
   */
  readonly reserve: () => Promise<ReserveUpdateResult>;
  /**
   * 予約を取り消す。止めも解く。
   *
   * 更新を始めた後は、取り消せない。予約していなければ、何もせずに成功にする。
   * 画面が2つ開いていて、片方が先に取り消したときも、もう片方の頼みは成功にする。
   */
  readonly cancel: () => CancelUpdateResult;
  /**
   * 見張りの1回。予約と、始めた更新の進み具合を、見る。
   *
   * 予約している間は、止めを延ばし続け、動いている作業がなくなったら、更新を始める。
   * 始めた後は、記録を読んで、更新が終わったか、途中で消えたら、止めを解く。
   * 動いている作業として数えない。数えると、自分が自分を待つ。
   */
  readonly tick: () => Promise<void>;
};

/**
 * 画面から始める更新のユースケースを作る。
 *
 * 予約と、始めた更新の状態は、メモリにだけ持つ。サーバーを起こし直すと消える。
 * 止め(`FactoryHold`)も消えるので、更新するプロセスが落ちても、止めが残らない。
 * 更新の経過は、更新するプロセスが書く記録(`UpdateRecords`)が正で、サーバーはそれを読む。
 *
 * 止めを置くのは、予約したときと、予約と始めた更新の間、見張りのたびである。
 * 止めを解くのは、次のときに、1回だけである。
 * - 取り消したとき
 * - 予約の間に、新しい版がなくなったとき
 * - 更新を始められなかったとき
 * - 始めた更新が、終わったとき、失敗したとき、途中で消えたとき
 * 解くのは、最後に自分が置いた止めだけである。
 * そのあとに、端末の `afkctl update` や `afkctl service restart` が置き直した止めは、解かない。
 * 止めを延ばすときも、ほかの長い止めは、縮めない。
 * ほかの止めを、見張りのたびに解かないため。
 *
 * @param deps `updates` は新しい版の見張り。`records` は更新の記録。
 *   `starter` は更新を始める口で、更新を始められないサーバー(見張りがないもの)では undefined。
 *   `hold` は止める印の置き場。`busy` は、動いている作業があるか(自分と、見張りの確かめは数えない)。
 *   `server` は、動いているサーバーの版のコミットと、起動した時刻(ミリ秒)。
 *   `onMayStart` は、止めを置いた後と解いた後に呼ぶ。着手の確かめを急がせる。`isStopped` はサーバーを止めているか。
 */
export function createUpdateRun(deps: {
  readonly updates: Pick<ReleaseWatch, "status" | "recheck">;
  readonly records: UpdateRecords;
  readonly starter: UpdateStarter | undefined;
  readonly hold: Pick<FactoryHold, "set" | "clear" | "untilMs">;
  readonly busy: () => boolean;
  readonly clock: Clock;
  readonly server: {
    readonly commit: string | null;
    readonly startedAtMs: number;
  };
  readonly onMayStart: () => void;
  readonly isStopped: () => boolean;
}): UpdateRun {
  let attempt: UpdateAttempt = { kind: "none" };
  // 始めた更新が、失敗せずに終わった後に、見張りに確かめ直させたか。
  let rechecked = false;

  // 最後に自分が置いた止めの期限(`set` が返したもの)。置いていなければ null。
  let placedUntilMs: number | null = null;

  const resolve = (
    record: Awaited<ReturnType<UpdateRecords["read"]>>,
  ): ResolvedUpdate => {
    const resolved = resolveUpdateView({
      status: deps.updates.status(),
      attempt,
      record,
      nowMs: deps.clock.now().getTime(),
      server: deps.server,
    });
    // 動いている作業がなければ、待たずに、すぐ更新が始まる。始まるまでの間も、更新中として示す。
    // 待ちを一瞬だけ示して、すぐ更新中に替えると、画面がちらつくため。作業が動いているときは、待ちのままである。
    if (attempt.kind === "waiting" && !deps.busy()) {
      return { ...resolved, view: { kind: "updating", tag: attempt.tag } };
    }
    return resolved;
  };

  // 止めを置く。ほかの止め(端末の `afkctl update` が頼んだ長い止め)は、縮めない。
  const extendHold = () => {
    const current = deps.hold.untilMs();
    const wanted = deps.clock.now().getTime() + RESERVATION_HOLD_SECONDS * 1000;
    if (current !== null && current >= wanted) return;
    placedUntilMs = deps.hold.set(RESERVATION_HOLD_SECONDS);
  };

  // 最後に自分が置いた止めだけを解く。そのあとに、ほかが置き直した止めは、解かない。
  const releaseHold = () => {
    if (deps.hold.untilMs() === placedUntilMs) deps.hold.clear();
    placedUntilMs = null;
    deps.onMayStart();
  };

  // 予約を捨てて、止めを解く。
  const drop = () => {
    attempt = { kind: "none" };
    releaseHold();
  };

  // 予約している間の1回。動いている作業がなければ、更新を始める。
  const advanceWaiting = async () => {
    const status = deps.updates.status();
    const { starter } = deps;
    // 新しい版がなくなった(端末で更新した、確かめ直したら最新だった)ときは、待つものがない。
    if (status.kind !== "available" || starter === undefined) {
      drop();
      return;
    }
    extendHold();
    if (deps.busy()) return;
    // 始めると決めたら、登録を待つ間も、始めた更新として扱う。取り消しと重ならないよう、await の前に決める。
    attempt = {
      kind: "started",
      tag: status.tag,
      startedAtMs: deps.clock.now().getTime(),
      holding: true,
    };
    const started = await starter.start();
    if (!started.ok) {
      attempt = { kind: "not-started", message: started.message };
      releaseHold();
    }
  };

  // 始めた更新の1回。記録を読んで、止めを延ばすか、解くかを決める。
  const followStarted = async () => {
    const record = await deps.records.read();
    const current = attempt;
    if (current.kind !== "started") return;
    const { holds, settled } = resolve(record);
    if (holds) {
      extendHold();
      // 失敗と見なした後に、遅れて記録が書かれたときも、終わりに解けるよう、置いたことを覚える。
      if (!current.holding) attempt = { ...current, holding: true };
    } else if (current.holding) {
      attempt = { ...current, holding: false };
      releaseHold();
    }
    if (settled && !rechecked) {
      rechecked = true;
      deps.updates.recheck();
    }
  };

  return {
    view: async () => resolve(await deps.records.read()).view,
    reserve: async () => {
      const { view } = resolve(await deps.records.read());
      // 二度押しと、開いている別の画面からの頼みは、同じ状態を返す。
      if (
        attempt.kind === "waiting" ||
        (view.kind === "updating" && attempt.kind === "started")
      ) {
        return { ok: true, view };
      }
      const tag =
        view.kind === "available" && view.blocker === null
          ? view.tag
          : view.kind === "failed"
            ? view.retry?.tag
            : undefined;
      if (tag === undefined || deps.starter === undefined) {
        return { ok: false, reason: "not_updatable" };
      }
      attempt = { kind: "waiting", tag };
      rechecked = false;
      extendHold();
      deps.onMayStart();
      return { ok: true, view: { kind: "waiting", tag } };
    },
    cancel: () => {
      if (attempt.kind === "started") {
        return { ok: false, reason: "update_started" };
      }
      if (attempt.kind === "waiting") drop();
      return { ok: true };
    },
    tick: async () => {
      if (deps.isStopped()) return;
      if (attempt.kind === "waiting") await advanceWaiting();
      else if (attempt.kind === "started") await followStarted();
    },
  };
}
