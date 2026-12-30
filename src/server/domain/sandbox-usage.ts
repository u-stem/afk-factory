/**
 * VM の中のコンテナの様子。
 *
 * - `starting`: 動き始めたが、ヘルスチェックがまだ通っていない
 * - `running`: 動いている。ヘルスチェックがあれば、通っている
 * - `unhealthy`: 動いているが、ヘルスチェックが通らない
 * - `restarting`: 落ちて、起動し直している
 * - `finished`: 終了コード 0 で終わった。1回だけ動くコンテナの、ふつうの終わりである
 * - `failed`: 0 以外の終了コードで終わった
 * - `stopped`: 上のどれでもなく、動いていない
 */
export type ContainerState =
  | "starting"
  | "running"
  | "unhealthy"
  | "restarting"
  | "finished"
  | "failed"
  | "stopped";

/** VM の中のコンテナの1つ。 */
export type ContainerUsage = {
  /** compose のサービスの名前。compose で起こしていなければ、コンテナの名前。リポジトリが決めた文なので、信頼しない。 */
  readonly name: string;
  readonly state: ContainerState;
  /** 使っているメモリ(バイト)。動いていないか、読めなければ null。 */
  readonly memoryBytes: number | null;
};

/** 動いている VM の中の様子。 */
export type SandboxUsage = {
  /** VM のメモリ(バイト)。`used` は、使っていて空けられない分。読めなければ null。 */
  readonly memory: { readonly used: number; readonly total: number } | null;
  /** コンテナ。名前の順。VM の中の Docker が答えなければ null。 */
  readonly containers: readonly ContainerUsage[] | null;
  /** 上限を超えて、`containers` に入れなかったコンテナの数。 */
  readonly omittedContainers: number;
};

/**
 * Docker が答えた値から、コンテナの様子を決める。
 *
 * @param seen Docker の値。`exitCode` は、終わったコンテナの終了コードで、分からなければ null。
 * @returns コンテナの様子。知らない値は `stopped` にする。
 */
export function containerStateOf(seen: {
  readonly state: string;
  readonly health: string | null;
  readonly exitCode: number | null;
}): ContainerState {
  switch (seen.state) {
    case "running":
      if (seen.health === "starting") return "starting";
      return seen.health === "unhealthy" ? "unhealthy" : "running";
    case "restarting":
      return "restarting";
    case "exited":
      if (seen.exitCode === null) return "stopped";
      return seen.exitCode === 0 ? "finished" : "failed";
    default:
      return "stopped";
  }
}
