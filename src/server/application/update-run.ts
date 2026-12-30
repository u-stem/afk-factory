import type { FactoryHold } from "@/server/application/factory-hold";
import type { Clock } from "@/server/application/ports/clock";
import type { LastUpdate } from "@/server/application/ports/last-update";
import type { UpdateRecords } from "@/server/application/ports/update-records";
import type { UpdateStarter } from "@/server/application/ports/update-starter";
import type { UpdateStarts } from "@/server/application/ports/update-starts";
import type { ReleaseWatch } from "@/server/application/watch-release";
import {
  AUTO_GIVE_UP_PAUSE_MS,
  AUTO_REFUSED_RETRY_LIMIT,
  AUTO_REFUSED_RETRY_MS,
  AUTO_WAIT_MS,
  automaticUpdateWaitEndMs,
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

/** 更新の予約と、始めた更新。人が画面から頼むものと、サーバーが自分で決めるもの(自動の更新)がある。 */
export type UpdateRun = {
  /** 画面が示す、更新の状態。更新の記録を読む。 */
  readonly view: () => Promise<UpdateView>;
  /**
   * 更新を予約する。
   *
   * 新しい版があり、妨げがないとき(`available`)と、前の更新が失敗した後で、もう一度始められるときだけ受ける。
   * 予約した更新と、始めた更新に、もう一度頼んだときは、同じ状態を返す。
   * 予約したら、すぐ新しい作業の開始を止める。動いている作業が終わるのは、見張り(`tick`)が待つ。
   * 自動で予約したものに頼んだときは、人が頼んだ予約にする。自動の更新を切っても、消えない。
   */
  readonly reserve: () => Promise<ReserveUpdateResult>;
  /**
   * 予約を取り消す。止めも解く。
   *
   * 更新を始めた後は、取り消せない。予約していなければ、何もせずに成功にする。
   * 画面が2つ開いていて、片方が先に取り消したときも、もう片方の頼みは成功にする。
   * 取り消した版は、サーバーを起こし直すか、もっと新しい版が出るまで、自動では始めない。
   */
  readonly cancel: () => CancelUpdateResult;
  /**
   * 自動の更新を、予約する。着手の確かめが、新しい作業を始める前に呼ぶ。
   *
   * 予約するのは、次のすべてを満たすときだけである。
   * - 自動の更新が入っていて、更新を始める口がある
   * - 新しい版があり、妨げがない
   * - 前の更新が終わっている(予約も、始めた更新も、動いていない)
   * - その版を、まだ始めていない。人が取り消した版でも、ない
   * - 前の更新から、設定の間隔が過ぎている(前の更新の時刻が分からなければ、待たない)
   * 呼ぶ側が、動いている作業がないことを確かめてから呼ぶ。作業が動いている間に、予約して、止めることはしない。
   * 予約したら、すぐ新しい作業の開始を止める。更新は、見張り(`tick`)が、動いている処理が終わってから始める。
   *
   * @returns 予約したか。予約したときは、呼ぶ側は新しい作業を始めない。
   */
  readonly reserveAutomatic: () => boolean;
  /**
   * 自動の更新を、今、予約できるか。`reserveAutomatic` と同じ条件で答え、何も変えない。
   *
   * 実行が動いている間に、新しい作業を始めると、実行の合間が来ず、更新を予約できない。
   * 着手の確かめが、これが真の間は新しい作業を始めず、動いている実行が終わるのを待つために使う。
   */
  readonly canReserveAutomatic: () => boolean;
  /**
   * 見張りの1回。予約と、始めた更新の進み具合を、見る。
   *
   * 予約している間は、止めを延ばし続け、動いている作業がなくなったら、更新を始める。
   * 自動の予約は、自動の更新が切られたときと、待つ上限(`AUTO_WAIT_MS`)を過ぎたときに、捨てる。
   * 上限を過ぎて捨てたときは、間(`AUTO_GIVE_UP_PAUSE_MS`)を置くまで、自動では予約しない。
   * 始めた後は、記録を読んで、更新が終わったか、途中で消えたら、止めを解く。
   * 動いている作業として数えない。数えると、自分が自分を待つ。
   */
  readonly tick: () => Promise<void>;
};

/**
 * 更新のユースケースを作る。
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
 * そのあとに、端末の `afktory update` や `afktory service restart` が置き直した止めは、解かない。
 * 止めを延ばすときも、ほかの長い止めは、縮めない。
 * ほかの止めを、見張りのたびに解かないため。
 *
 * 自動の更新は、同じ仕組みの上に、「誰が予約するか」だけを足す。
 * 同じ版の更新を、自動で繰り返さないため、更新を始める前に、更新先のタグを残す(`UpdateStarts`)。
 * 更新が失敗して戻ると、サーバーは起こし直されて、メモリが消える。更新の記録は、読めなくなることがある。
 * どちらにも頼らず、残したタグと同じ版は、自動では始めない。もっと新しい版が出れば、また始める。
 * 残したタグが読めない間は、自動では始めない。読めなくなったときと、読めるようになったときに、1回ずつ知らせる。
 * 例外は、自動で始めた更新が、何も変えずに断られた(`refused`)ときである。
 * 断られた理由が、始める直前に動き出した処理かもしれないので、間を置いて、回数を限って、もう一度試す。
 * タグを残せなかったときと、読めなかったときは、自動では始めない。
 *
 * 自動の更新は、前の更新が終わった時刻(`LastUpdate`)から、設定の間隔を空ける。
 * 間隔を待つ間は、予約できないものとして答えるので、着手の確かめは、着手を控えない。
 * 人の予約は、間隔を見ない。予約した後に間隔を延ばしても、その予約は消さない。
 *
 * @param deps `updates` は新しい版の見張り。`records` は更新の記録。
 *   `starter` は更新を始める口で、更新を始められないサーバー(見張りがないもの)では undefined。
 *   `hold` は止める印の置き場。`busy` は、動いている作業があるか(自分と、見張りの確かめは数えない)。
 *   `server` は、動いているサーバーの版のコミットと、起動した時刻(ミリ秒)。
 *   `autoUpdate` は、自動の更新が入っているか。`autoUpdateIntervalHours` は、自動の更新の間に空ける時間(0 なら空けない)。`lastUpdate` は、前の更新が終わった時刻を読む口。
 *   どれも確かめるたびに読むので、変えた設定は、次の確かめから効く。
 *   `starts` は、更新を始めた版の記憶。`onError` は、記憶の失敗の出し先。`countError` は、続く失敗を、書かずに数える先。`log` は、記憶が読めるようになったことの出し先。
 *   `onMayStart` は、止めを置いた後と解いた後に呼ぶ。着手の確かめを急がせる。`isStopped` はサーバーを止めているか。
 */
export function createUpdateRun(deps: {
  readonly updates: Pick<ReleaseWatch, "status" | "recheck">;
  readonly records: UpdateRecords;
  readonly starter: UpdateStarter | undefined;
  readonly hold: Pick<FactoryHold, "set" | "clear" | "untilMs">;
  readonly busy: () => boolean;
  readonly autoUpdate: () => boolean;
  readonly autoUpdateIntervalHours: () => number;
  readonly lastUpdate: LastUpdate;
  readonly starts: UpdateStarts;
  readonly onError: (error: unknown) => void;
  readonly countError: (error: unknown) => void;
  readonly log: (message: string) => void;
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
  // 今の予約と更新を、誰が頼んだか。自動の予約に人が頼み直したら、人にする。
  let origin: "human" | "auto" = "human";
  // 予約した時刻(ミリ秒)。自動の予約の、待つ上限を数える。
  let reservedAtMs = 0;
  // この起動の間、自動では始めない版。人が取り消した版と、タグを残せなかった版。
  const declined = new Set<string>();
  // 待ちきれずに諦めた後、自動で予約しない時刻(ミリ秒)。終わらない処理が続く間、予約と諦めを繰り返さないため。
  let pausedUntilMs = 0;
  // 自動で始めた更新が断られたとき、同じ版をもう一度試してよい時刻。数えた回数は、起こし直すまで減らさない。
  let retry: { readonly tag: string; readonly atMs: number } | null = null;
  let retriesScheduled = 0;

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

  // 止めを置く。ほかの止め(端末の `afktory update` が頼んだ長い止め)は、縮めない。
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

  // 残したタグと、版の関係。`retry` は、断られた後に、もう一度試してよい版である。
  // 読めない間は、`unreadable` である。読めなくなったときと、戻ったときに、1回ずつ知らせる。
  let markerFailing = false;
  const markerOf = (tag: string): "free" | "retry" | "used" | "unreadable" => {
    let last: string | null;
    try {
      last = deps.starts.lastTag();
    } catch (error) {
      if (markerFailing) deps.countError(error);
      else deps.onError(error);
      markerFailing = true;
      return "unreadable";
    }
    if (markerFailing) {
      markerFailing = false;
      deps.log("The memory of the update can be read again.");
    }
    if (last !== tag) return "free";
    return retry !== null && retry.tag === tag ? "retry" : "used";
  };

  // 自動の更新が、今の版を始めうるか。自動の更新の入切、前の更新の終わり、前の更新からの間隔、断られた後の間は、見ない。
  // 何も変えない。画面の文(`automatic`)と、予約(`reserveAutomatic`)が、同じ条件を使うため。
  const automaticCandidate = (): {
    readonly tag: string;
    readonly marker: "free" | "retry";
  } | null => {
    const status = deps.updates.status();
    if (
      deps.starter === undefined ||
      status.kind !== "available" ||
      status.blocker !== null ||
      declined.has(status.tag)
    ) {
      return null;
    }
    const marker = markerOf(status.tag);
    return marker === "free" || marker === "retry"
      ? { tag: status.tag, marker }
      : null;
  };

  // 前の更新からの間隔を待つなら、待ち終わる時刻。待たないときは null。
  // 予約と、画面が示す時刻(`automaticNotBeforeMs`)が、同じ判断を使うため。
  const intervalWaitEndMs = (nowMs: number): number | null =>
    automaticUpdateWaitEndMs({
      intervalHours: deps.autoUpdateIntervalHours(),
      lastEndedAtMs: deps.lastUpdate.endedAtMs(),
      nowMs,
    });

  // 自動の更新を、今、予約してよいか。予約してよいときは、その版を返す。何も変えない。
  // 予約(`reserveAutomatic`)と、予約できるかの問い(`canReserveAutomatic`)が、同じ条件を使うため。
  const reservableAutomatic = (): ReturnType<typeof automaticCandidate> => {
    const over =
      attempt.kind === "none" ||
      attempt.kind === "not-started" ||
      (attempt.kind === "started" && !attempt.holding);
    const nowMs = deps.clock.now().getTime();
    if (
      deps.isStopped() ||
      !deps.autoUpdate() ||
      !over ||
      nowMs < pausedUntilMs
    ) {
      return null;
    }
    const candidate = automaticCandidate();
    if (candidate === null) return null;
    // 断られた版は、間が過ぎたときだけ試す。
    if (
      candidate.marker === "retry" &&
      (retry === null || nowMs < retry.atMs)
    ) {
      return null;
    }
    return intervalWaitEndMs(nowMs) === null ? candidate : null;
  };

  // 画面が示す状態にする。新しい版があるときは、自動で始めるかと、間隔を待つなら、待ち終わる時刻を添える。
  // 失敗を示している間も、次の版が間隔を待っていれば、その版と時刻を添える。
  const present = (view: UpdateView): UpdateView => {
    if (view.kind !== "available" && view.kind !== "failed") return view;
    const candidate = automaticCandidate();
    const waitEndMs =
      candidate === null ? null : intervalWaitEndMs(deps.clock.now().getTime());
    if (view.kind === "failed") {
      return candidate === null || waitEndMs === null
        ? view
        : {
            ...view,
            automaticNext: { tag: candidate.tag, notBeforeMs: waitEndMs },
          };
    }
    if (candidate === null) return { ...view, automatic: false };
    return waitEndMs === null
      ? { ...view, automatic: true }
      : { ...view, automatic: true, automaticNotBeforeMs: waitEndMs };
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
    if (origin === "auto") {
      // 自動の予約は、自動の更新が切られたら捨てる。待つ上限を過ぎたら、この起動の間は諦める。
      // 時計が戻っていても(待った時間が負)、上限を過ぎたものとして、止めが解けなくなるのを防ぐ。
      const waitedMs = deps.clock.now().getTime() - reservedAtMs;
      if (!deps.autoUpdate()) {
        drop();
        return;
      }
      if (waitedMs < 0 || waitedMs >= AUTO_WAIT_MS) {
        pausedUntilMs = deps.clock.now().getTime() + AUTO_GIVE_UP_PAUSE_MS;
        drop();
        return;
      }
    }
    extendHold();
    if (deps.busy()) return;
    // 始める前に、更新先を残す。自動のときは、残せなければ始めない。人が頼んだ更新は、残せなくても始める。
    try {
      deps.starts.remember(status.tag);
    } catch (error) {
      deps.onError(error);
      if (origin === "auto") {
        declined.add(status.tag);
        drop();
        return;
      }
    }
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

  // 自動で始めた更新が、更新先を決めた後で、何も変えずに断られたとき、間を置いてもう一度試す。
  // 更新先が決まる前の断りは、版のせいではなく、繰り返しても同じなので、試さない。
  const scheduleRetry = (tag: string, view: UpdateView) => {
    if (
      origin !== "auto" ||
      view.kind !== "failed" ||
      view.outcome !== "refused" ||
      view.to === null ||
      retriesScheduled >= AUTO_REFUSED_RETRY_LIMIT
    ) {
      return;
    }
    retriesScheduled += 1;
    retry = { tag, atMs: deps.clock.now().getTime() + AUTO_REFUSED_RETRY_MS };
  };

  // 始めた更新の1回。記録を読んで、止めを延ばすか、解くかを決める。
  const followStarted = async () => {
    const record = await deps.records.read();
    const current = attempt;
    if (current.kind !== "started") return;
    const { view, holds, settled } = resolve(record);
    if (holds) {
      extendHold();
      // 失敗と見なした後に、遅れて記録が書かれたときも、終わりに解けるよう、置いたことを覚える。
      if (!current.holding) attempt = { ...current, holding: true };
    } else if (current.holding) {
      attempt = { ...current, holding: false };
      releaseHold();
      scheduleRetry(current.tag, view);
    }
    if (settled && !rechecked) {
      rechecked = true;
      deps.updates.recheck();
    }
  };

  return {
    view: async () => present(resolve(await deps.records.read()).view),
    reserve: async () => {
      const { view } = resolve(await deps.records.read());
      // 二度押しと、開いている別の画面からの頼みは、同じ状態を返す。
      if (attempt.kind === "waiting") {
        origin = "human";
        return { ok: true, view };
      }
      if (view.kind === "updating" && attempt.kind === "started") {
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
      origin = "human";
      rechecked = false;
      extendHold();
      deps.onMayStart();
      return { ok: true, view: { kind: "waiting", tag } };
    },
    cancel: () => {
      if (attempt.kind === "started") {
        return { ok: false, reason: "update_started" };
      }
      if (attempt.kind === "waiting") {
        declined.add(attempt.tag);
        drop();
      }
      return { ok: true };
    },
    reserveAutomatic: () => {
      const candidate = reservableAutomatic();
      if (candidate === null) return false;
      // 断られた版は、間が過ぎたときだけ、1回試す。
      if (candidate.marker === "retry") retry = null;
      attempt = { kind: "waiting", tag: candidate.tag };
      origin = "auto";
      reservedAtMs = deps.clock.now().getTime();
      rechecked = false;
      extendHold();
      return true;
    },
    canReserveAutomatic: () => reservableAutomatic() !== null,
    tick: async () => {
      if (deps.isStopped()) return;
      if (attempt.kind === "waiting") await advanceWaiting();
      else if (attempt.kind === "started") await followStarted();
    },
  };
}
