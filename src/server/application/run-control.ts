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
   * 止められない区間に入る。流れが終わるまで出ない。
   *
   * 2か所から呼ぶ。入った後は、`RunControl.canStop` が false を返す。
   * - push の直前: PR を作った後に、作業項目を一時停止や中止にしないため
   * - 失敗を書く直前: 片付けの途中で止められて、実行は失敗、作業項目は一時停止か中止のまま残らないようにするため
   *
   * @throws 既に止める合図が出ていれば `RunStopped`。
   */
  enterCritical(): void;
  /** 流れが終わったら呼ぶ。同じ実行のほかの流れの登録は消さない。 */
  end(): void;
};

/** 動いている実行の流れを、実行の ID で止める。メモリにだけ持ち、サーバーを起こし直すと消える。 */
export type RunControl = {
  /**
   * 実行の流れを始めるときに呼び、止める合図を受け取る。
   *
   * 同じ実行の前の流れが残っていれば、止める合図を出す。同じ worktree を、2つの流れが触らないようにするため。
   * 前の流れも、`end` を呼ぶまでは動いているとみなす。
   * 前の流れが止められない区間の途中でも、合図を出す。
   * 前提として、そうした流れのある実行を、別の流れで始める道はない。
   * 再開は、同じ worktree を使う流れが動いていれば控える(`activeRunIds`)。開発中の評価し直しは、前の流れをすべて止めてある(`stopAll`)。
   */
  begin(runId: string): RunStop;
  /** 流れがまだ動いているか。止めた流れも、`end` を呼ぶまでは動いているとみなす。 */
  isActive(runId: string): boolean;
  /**
   * 今、止めてよいか。流れがなければ、止めるものがないので true。
   *
   * 止められない区間(push から PR を作り終えるまでと、失敗を書き終えるまで)の途中だけ false。
   */
  canStop(runId: string): boolean;
  /**
   * 止めた流れも含めて、`end` を呼んでいない流れが1つでもあるか。
   *
   * 止めた流れは、git の clone のように合図を受けない手順を終えるまで動き続ける。その間に次の項目を始めないため、着手の確かめが見る。
   * 流れの集まりを評価し直しの間で共有すると(`runFlowsIn`)、前の評価の止めた流れも含める。
   */
  hasActive(): boolean;
  /**
   * `end` を呼んでいない流れを持つ実行の ID を、重ねずに返す。
   *
   * 止めた流れも含める。`hasActive` と同じく、流れの集まりを評価し直しの間で共有すると、前の評価の流れも含める。
   *
   * @returns 実行の ID。流れが最初に始まった順に並ぶ。
   */
  activeRunIds(): readonly string[];
  /** 実行の流れに止める合図を出す。流れがないか、止められない区間の途中なら、何もしない。 */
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
  readonly runId: string;
  readonly controller: AbortController;
  critical: boolean;
};

/**
 * 動いている実行の流れの集まり。
 *
 * 開発中の評価し直しをまたいで残すため、`RunControl` の外に出してある(`runFlowsIn`)。
 */
export type RunFlows = Set<Flow>;

// 値が実行の流れの集まりか。中身は、この関数だけが足すので、集まりかどうかだけを見る。
function isRunFlows(value: unknown): value is RunFlows {
  return value instanceof Set;
}

/**
 * 実行の流れの集まりを、`holder` の `slot` から読む。なければ作って置く。
 *
 * `bun --hot` は `main.ts` を評価し直すが、`globalThis` は残る。評価ごとに `RunControl` を作り直しても、
 * 前の評価の流れが、止める合図の後も、同じプロセスの中で抜けるまで動き続けることを、新しい評価が見られるようにする。
 * 前の評価の子のプロセスは、その評価の登録(`ProcessRegistry`)が止めるので、ここが守るのは、子ではなく、流れ自身が worktree に触れる間である。
 * 新しい評価の `hasActive` が、その流れが抜けるまで true を返し、同じ worktree への再開を控える。
 *
 * @param holder 集まりを置く場所。サーバーは `globalThis` を渡す。
 * @param slot 置く場所の鍵。
 */
export function runFlowsIn(holder: object, slot: symbol): RunFlows {
  const existing: unknown = Reflect.get(holder, slot);
  if (isRunFlows(existing)) return existing;
  const created: RunFlows = new Set();
  Reflect.set(holder, slot, created);
  return created;
}

/**
 * 空の `RunControl` を作る。
 *
 * `stopAll` で閉じるのは、この `RunControl` だけである。流れの集まりを共有しても、新しい評価は閉じない。
 *
 * @param flows 動いている流れの集まり。評価し直しをまたいで共有するときだけ渡す(`runFlowsIn`)。省くと、空の集まりを作る。
 * @returns サーバーに1つだけ作り、実行の流れ、一時停止、中止、着手に同じものを渡す。
 */
export function createRunControl(flows: RunFlows = new Set()): RunControl {
  const flowsOf = (runId: string) =>
    [...flows].filter((flow) => flow.runId === runId);
  let closed = false;
  return {
    begin(runId) {
      for (const older of flowsOf(runId)) older.controller.abort();
      const flow: Flow = {
        runId,
        controller: new AbortController(),
        critical: false,
      };
      if (closed) flow.controller.abort();
      flows.add(flow);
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
          flows.delete(flow);
        },
      };
    },
    isActive: (runId) => flowsOf(runId).length > 0,
    hasActive: () => flows.size > 0,
    activeRunIds: () => [...new Set([...flows].map((flow) => flow.runId))],
    canStop: (runId) => flowsOf(runId).every((flow) => !flow.critical),
    stop(runId) {
      for (const flow of flowsOf(runId)) {
        if (!flow.critical) flow.controller.abort();
      }
    },
    stopAll() {
      closed = true;
      for (const flow of flows) flow.controller.abort();
    },
  };
}
