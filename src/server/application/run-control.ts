/** 止められた実行の流れが、何も書かずに抜けるための例外。止めた側が、実行と作業項目の状態を書いてある。 */
export class RunStopped extends Error {
  constructor() {
    super("the run was stopped");
  }
}

/** 1つの実行の流れが持つ、止める合図。 */
export type RunStop = {
  /** 止める合図。エージェントとコマンドに渡す。合図が出ると、動いているプロセスをプロセスグループごと止める。 */
  readonly signal: AbortSignal;
  /**
   * 止める合図が出ていれば、`RunStopped` を投げる。
   *
   * git や gh のように合図を受けない手順の後に呼び、止めた後に次の手順へ進まないようにする。
   */
  check(): void;
  /**
   * 止められない区間に入る。push の直前に呼び、流れが終わるまで出ない。
   *
   * 入った後は、`RunControl.canStop` が false を返す。PR を作った後に、作業項目を一時停止や中止にしないため。
   *
   * @throws 既に止める合図が出ていれば `RunStopped`。
   */
  enterCritical(): void;
  /** 流れが終わったら呼ぶ。同じ実行を再開した、新しい流れの登録は消さない。 */
  end(): void;
};

/** 動いている実行の流れを、実行の ID で止める。メモリにだけ持ち、サーバーを起こし直すと消える。 */
export type RunControl = {
  /** 実行の流れを始めるときに呼び、止める合図を受け取る。 */
  begin(runId: string): RunStop;
  /** 流れがまだ動いているか。止めた流れも、`end` を呼ぶまでは動いているとみなす。 */
  isActive(runId: string): boolean;
  /** 今、止めてよいか。止められない区間の途中だけ false。流れがなければ、止めるものがないので true。 */
  canStop(runId: string): boolean;
  /**
   * 止めた流れも含めて、`end` を呼んでいない流れが1つでもあるか。
   *
   * 止めた流れは、git の clone のように合図を受けない手順を終えるまで動き続ける。その間に次の項目を始めないため、着手の確かめが見る。
   */
  hasActive(): boolean;
  /** 流れに止める合図を出す。流れがないか、止められない区間の途中なら、何もしない。 */
  stop(runId: string): void;
  /**
   * すべての流れに、止められない区間の途中でも、止める合図を出す。この後に始めた流れにも、始めから合図を出しておく。
   *
   * 開発中にサーバーのコードを評価し直すときに、前の評価の流れを止めるために呼ぶ。
   * 前の評価の接続は閉じるので、流れは何も書かずに抜け、worktree を残す。その実行は、新しい評価が起動時の手当てで扱う。
   */
  stopAll(): void;
};

type Flow = {
  readonly controller: AbortController;
  critical: boolean;
};

/**
 * 空の `RunControl` を作る。
 *
 * @returns サーバーに1つだけ作り、実行の流れ、一時停止、中止、着手に同じものを渡す。
 */
export function createRunControl(): RunControl {
  const flows = new Map<string, Flow>();
  let closed = false;
  return {
    begin(runId) {
      const flow: Flow = { controller: new AbortController(), critical: false };
      if (closed) flow.controller.abort();
      flows.set(runId, flow);
      const check = () => {
        if (flow.controller.signal.aborted) throw new RunStopped();
      };
      return {
        signal: flow.controller.signal,
        check,
        enterCritical() {
          check();
          flow.critical = true;
        },
        end() {
          if (flows.get(runId) === flow) flows.delete(runId);
        },
      };
    },
    isActive: (runId) => flows.has(runId),
    hasActive: () => flows.size > 0,
    canStop: (runId) => flows.get(runId)?.critical !== true,
    stop(runId) {
      const flow = flows.get(runId);
      if (flow === undefined || flow.critical) return;
      flow.controller.abort();
    },
    stopAll() {
      closed = true;
      for (const flow of flows.values()) flow.controller.abort();
    },
  };
}
