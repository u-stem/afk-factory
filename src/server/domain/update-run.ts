import type { UpdateStatus } from "@/server/domain/update-status";

/**
 * 更新の記録(`update.json`)の形の版。
 *
 * 書くのは `afktory update --report` で、サーバーは読むだけである。
 * `src/cli/service/update-record.ts` の `UPDATE_RECORD_FORMAT` の写しで、食い違いは `update-record-parity.small.test.ts` が見つける。
 * 知らない版の記録は、「記録なし」として扱う。
 */
export const UPDATE_RECORD_FORMAT = 1;

/** 更新が書く段階。進む順に並べる。意味は CLI の `update-record.ts` にある。 */
export const UPDATE_RECORD_PHASES = [
  "fetch",
  "hold",
  "stop",
  "swap",
  "tools",
  "start",
  "verify",
  "rollback",
] as const;

/** 更新の終わりの形。意味は CLI の `update-record.ts` にある。 */
export const UPDATE_RECORD_OUTCOMES = [
  "updated",
  "current",
  "refused",
  "rolled-back",
  "left-stopped",
  "unconfirmed",
] as const;

/** 記録の中の版。 */
type UpdateVersion = {
  readonly tag: string | null;
  readonly commit: string;
};

/**
 * 更新が書いた記録。
 *
 * `outcome` が null の間は、更新の途中である。
 * 更新が動いているかは、記録からは分からない。最後に書いた時刻(`updatedAt`)が古いときは、途中で消えたとみなす。
 */
export type UpdateRecord = {
  readonly phase: (typeof UPDATE_RECORD_PHASES)[number];
  readonly outcome: (typeof UPDATE_RECORD_OUTCOMES)[number] | null;
  readonly from: UpdateVersion | null;
  readonly to: UpdateVersion | null;
  readonly message: string | null;
  /** 更新が始まった時刻(UTC のミリ秒)。読めなければ null。 */
  readonly startedAtMs: number | null;
  /** 記録を最後に書いた時刻(UTC のミリ秒)。読めなければ null。 */
  readonly updatedAtMs: number | null;
};

/** 画面が示す、失敗の形。サービスを止めたままにした失敗(`left-stopped`)は、サーバーが答えている間は存在しない。 */
const FAILED_VIEW_OUTCOMES = ["refused", "rolled-back", "unconfirmed"] as const;

/** 画面が示す、失敗の形。 */
type FailedViewOutcome = (typeof FAILED_VIEW_OUTCOMES)[number];

/**
 * 画面と API が示す、更新の状態。
 *
 * 見張りが確かめた状態(`UpdateStatus`)に、画面から始めた更新の進み具合を足す。
 * - `available`: 見張りの状態に、`automatic` を足せる。
 *   自動の更新が入っていれば、サーバーがこの版を自分で始めるか。入っているかは見ない。
 *   サーバーが答えるときは、いつも付ける。古いサーバーは付けない。
 *   `automaticNotBeforeMs` は、自分で始める版が前の更新からの間隔を待っているときだけ付ける、待ち終わる時刻(UTC のミリ秒)
 * - `waiting`: 更新を予約して、動いている作業が終わるのを待っている。新しい作業は始めない
 * - `updating`: 更新が始まっている。`tag` は更新先で、分からなければ null
 * - `failed`: 最後の更新が失敗で終わった。`message` は理由で、分からなければ null。
 *   `retry` は、今すぐもう一度更新を始められるときの、更新先。
 *   `automaticNext` は、サーバーが自分で始める版が前の更新からの間隔を待っているときだけ付ける、その版と待ち終わる時刻(UTC のミリ秒)
 */
export type UpdateView =
  | Exclude<UpdateStatus, { readonly kind: "available" }>
  | (Extract<UpdateStatus, { readonly kind: "available" }> & {
      readonly automatic?: boolean;
      readonly automaticNotBeforeMs?: number;
    })
  | { readonly kind: "waiting"; readonly tag: string }
  | { readonly kind: "updating"; readonly tag: string | null }
  | {
      readonly kind: "failed";
      readonly outcome: FailedViewOutcome;
      readonly from: UpdateVersion | null;
      readonly to: UpdateVersion | null;
      readonly message: string | null;
      readonly retry: { readonly tag: string } | null;
      readonly automaticNext?: {
        readonly tag: string;
        readonly notBeforeMs: number;
      };
    };

/**
 * サーバーのメモリが持つ、画面から始めた更新。
 *
 * - `none`: 予約していない
 * - `waiting`: 予約して、動いている作業が終わるのを待っている
 * - `started`: 更新を始めた。`startedAtMs` は、始めると決めた時刻。`holding` は、止めを置いたままか
 * - `not-started`: 更新を始められなかった。`message` は理由
 */
export type UpdateAttempt =
  | { readonly kind: "none" }
  | { readonly kind: "waiting"; readonly tag: string }
  | {
      readonly kind: "started";
      readonly tag: string;
      readonly startedAtMs: number;
      readonly holding: boolean;
    }
  | { readonly kind: "not-started"; readonly message: string };

/** 予約の間、見張りのたびに延ばす、新しい作業の開始を止める長さ(秒)。見張りの間隔より十分に長い。 */
export const RESERVATION_HOLD_SECONDS = 30;

/** 更新を始めてから、記録が現れるのを待つ上限(ミリ秒)。更新の job は、始まってすぐ、最初の記録を書く。 */
export const UPDATE_RECORD_WAIT_MS = 60 * 1000;

/**
 * 自動の予約が、動いている処理の終わりを待つ上限(ミリ秒)。
 * 過ぎたら諦めて、新しい作業の開始を解く。終わらない処理のために、作業が始まらなくなるのを防ぐ。
 */
export const AUTO_WAIT_MS = 5 * 60 * 1000;

/** 自動の予約が、待つ上限を過ぎて諦めた後、もう一度予約するまでの間(ミリ秒)。 */
export const AUTO_GIVE_UP_PAUSE_MS = 30 * 60 * 1000;

/** 自動で始めた更新が、何も変えずに断られた後、同じ版をもう一度試すまでの間(ミリ秒)。 */
export const AUTO_REFUSED_RETRY_MS = 10 * 60 * 1000;

/** 自動で始めた更新が断られた後に、同じ版をもう一度試す回数の上限。サーバーを起こし直すまで数える。 */
export const AUTO_REFUSED_RETRY_LIMIT = 2;

/**
 * 自動の更新が、前の更新からの間隔を待つなら、待ち終わる時刻を返す。
 *
 * 前の更新の時刻が今より後のとき(時計が戻った)は、待たない。選んだ間隔より長く、待たせ続けないため。
 *
 * @param input `intervalHours` は空ける時間(0 なら空けない)。`lastEndedAtMs` は前の更新が終わった時刻(分からなければ null)。`nowMs` は今の時刻。
 * @returns 待ち終わる時刻(UTC のミリ秒)。今より後である。待たないときは null。
 */
export function automaticUpdateWaitEndMs(input: {
  readonly intervalHours: number;
  readonly lastEndedAtMs: number | null;
  readonly nowMs: number;
}): number | null {
  const { intervalHours, lastEndedAtMs, nowMs } = input;
  if (lastEndedAtMs === null || lastEndedAtMs > nowMs) return null;
  const endMs = lastEndedAtMs + intervalHours * 60 * 60 * 1000;
  return endMs > nowMs ? endMs : null;
}

/** 記録が更新されないまま、更新が途中で消えたとみなすまでの長さ(ミリ秒)。 */
export const UPDATE_STALL_MS = 10 * 60 * 1000;

/** 動いているサーバーの、記録との照らし合わせに使う値。 */
type RunningServer = {
  /** サーバーが動かしている版のコミット。分からなければ null。 */
  readonly commit: string | null;
  /** サーバーが起動した時刻(ミリ秒)。 */
  readonly startedAtMs: number;
};

// 記録のコミットが、サーバーのコミットと同じか。どちらかが短い形でも、前方が合えば同じとみなす。
function sameCommit(recorded: string, running: string): boolean {
  return recorded.startsWith(running) || running.startsWith(recorded);
}

// 画面から始めた更新を持たないサーバーが、記録を自分の更新に関わるものとして扱うか。
// 終わった記録は、動いている版が、元の版のままのときだけ関わる。
//   更新先の版で動いていれば、その後に、更新か戻す操作があった。失敗の表示は、動いている版が変わるまでだからである。
// 途中の記録は、動いている版が、元の版か更新先なら関わる。更新するプロセスが、起こし直したサーバーも、同じ記録を読むため。
// 版が分からない記録(取得の途中で止まった、取る前に断った)と、サーバー自身の版が分からないときは、
// このサーバーが動いている間に始まったものだけが関わる。
// 古い更新の記録を、今の更新の状態に見せないため。
function concernsServer(record: UpdateRecord, server: RunningServer): boolean {
  const { commit } = server;
  const candidates =
    record.outcome === null ? [record.from, record.to] : [record.from];
  const versions = candidates.filter((version) => version !== null);
  if (versions.length > 0 && commit !== null) {
    return versions.some((version) => sameCommit(version.commit, commit));
  }
  return (
    record.startedAtMs !== null && record.startedAtMs >= server.startedAtMs
  );
}

/** `resolveUpdateView` の答え。 */
export type ResolvedUpdate = {
  readonly view: UpdateView;
  /** サーバーが、止めを延ばし続ける更新か。 */
  readonly holds: boolean;
  /** 更新が、失敗せずに終わったか。終わったなら、見張りの状態は古いので、確かめ直す。 */
  readonly settled: boolean;
};

/**
 * 画面が示す更新の状態を決める。
 *
 * 次の順に決める。
 * 1. 予約していて、始めていなければ、待ち。始められなかったなら、失敗
 * 2. 始めたなら、始めた後に書かれた記録だけを、その更新のものとする。
 *    記録が現れなければ、`UPDATE_RECORD_WAIT_MS` の間は更新中で、過ぎたら、始まらなかった失敗にする
 * 3. 始めていなければ、記録が、動いているサーバーの更新に関わるときだけ読む(`concernsServer`)。
 *    更新するプロセスが起こし直したサーバーが、同じ記録を読む場合と、端末から始めた更新を見る場合である
 * 4. 記録の途中(`outcome` が null)は更新中で、`UPDATE_STALL_MS` の間、書かれなければ、途中で消えたものとする。
 *    サーバーが始めた更新なら失敗として示し、始めていない更新は示さない
 * 5. 終わった記録は、更新した、すでに最新だった、サービスを止めたままにした、は見張りの状態にする。
 *    サーバーが答えているので、止まったままではない。失敗は、失敗として示す
 *
 * @param input `status` は見張りの状態。`attempt` はメモリの更新。`record` は更新の記録(なければ undefined)。
 *   `nowMs` は今の時刻。`server` は動いているサーバー。
 * @returns 示す状態と、サーバーが止めを延ばし続けるか(`holds`)と、更新が失敗せずに終わったか(`settled`)。
 */
export function resolveUpdateView(input: {
  readonly status: UpdateStatus;
  readonly attempt: UpdateAttempt;
  readonly record: UpdateRecord | undefined;
  readonly nowMs: number;
  readonly server: RunningServer;
}): ResolvedUpdate {
  const { status, attempt, record, nowMs, server } = input;
  const retry =
    status.kind === "available" && status.blocker === null
      ? { tag: status.tag }
      : null;
  const failed = (
    outcome: FailedViewOutcome,
    version: Pick<UpdateRecord, "from" | "to">,
    message: string | null,
  ): ResolvedUpdate => ({
    view: {
      kind: "failed",
      outcome,
      from: version.from,
      to: version.to,
      message,
      retry,
    },
    holds: false,
    settled: false,
  });
  const noVersions = { from: null, to: null };

  // 記録から決める。`own` は、サーバーが始めた更新の記録か。
  const fromRecord = (
    found: UpdateRecord,
    own: boolean,
    tag: string | null,
  ): ResolvedUpdate => {
    switch (found.outcome) {
      case null: {
        const { updatedAtMs } = found;
        if (updatedAtMs === null || nowMs - updatedAtMs >= UPDATE_STALL_MS) {
          // 更新するプロセスが消えた。サーバーが始めた更新なら、止めを延ばしたので、失敗として示す。
          // サーバーが始めていない更新は、すでに直した後かもしれない(新しいサーバーが答えている、手で起こし直した)。
          // 古い記録が、直した後も、失敗を言い続けないよう、示さない(`afktory service status` と同じ)。
          return own
            ? failed("unconfirmed", found, found.message)
            : { view: status, holds: false, settled: false };
        }
        return {
          view: { kind: "updating", tag: found.to?.tag ?? tag },
          holds: own,
          settled: false,
        };
      }
      case "refused":
      case "rolled-back":
      case "unconfirmed":
        return failed(found.outcome, found, found.message);
      case "updated":
      case "current":
      case "left-stopped":
        return { view: status, holds: false, settled: true };
    }
  };

  switch (attempt.kind) {
    case "waiting":
      return {
        view: { kind: "waiting", tag: attempt.tag },
        holds: true,
        settled: false,
      };
    case "not-started":
      return failed("refused", noVersions, attempt.message);
    case "started": {
      const afterStart =
        record !== undefined &&
        record.startedAtMs !== null &&
        record.startedAtMs >= attempt.startedAtMs;
      if (afterStart) {
        return fromRecord(record, true, attempt.tag);
      }
      if (nowMs - attempt.startedAtMs < UPDATE_RECORD_WAIT_MS) {
        return {
          view: { kind: "updating", tag: attempt.tag },
          holds: true,
          settled: false,
        };
      }
      return failed("refused", noVersions, null);
    }
    case "none":
      return record !== undefined && concernsServer(record, server)
        ? fromRecord(record, false, null)
        : { view: status, holds: false, settled: false };
  }
}
