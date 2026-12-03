/**
 * `bun dev` が待ち受けるポートの決め方。
 */

const FIRST_WORKTREE_PORT = 23502;
const LAST_WORKTREE_PORT = 23509;

/**
 * worktree の開発サーバーが使うポート。小さい順に試す。
 *
 * worktree は使い捨てで、メインの checkout の `bun dev` と並べて動かす。
 * メインの checkout は 23501 に固定する（`src/server/infrastructure/listen-port.ts`）。
 * 理由は、URL が変わると、ブックマークと、オリジンごとの localStorage の設定（テーマ、アクセント色）が外れるため。
 * 23501 を開いて、worktree の画面を見間違えることも防ぐ。
 */
export const WORKTREE_PORTS: readonly number[] = Array.from(
  { length: LAST_WORKTREE_PORT - FIRST_WORKTREE_PORT + 1 },
  (_, index) => FIRST_WORKTREE_PORT + index,
);

/** worktree 用のポートがすべて使用中のときに投げる。 */
export class NoFreeDevPortError extends Error {
  constructor() {
    super(
      `No free port from ${FIRST_WORKTREE_PORT} to ${LAST_WORKTREE_PORT} for the development server. Stop one of the servers using them, or start with PORT=<free port>.`,
    );
    this.name = "NoFreeDevPortError";
  }
}

/**
 * 開発サーバーに渡すポートを決める。
 *
 * - `PORT` などで指定されているときは、何も決めない。指定が、どの checkout でも優先される
 * - メインの checkout では、何も決めない。サーバーが 23501 を使い、使用中なら止まる
 * - worktree では、{@link WORKTREE_PORTS} の中で使用中でない最初のポートを選ぶ
 *
 * @param options.explicitPort 環境変数でポートが指定されているか。
 * @param options.isWorktree git の worktree で動いているか。
 * @param options.busyPorts 使用中と分かっているポート。
 * @returns 子プロセスの `PORT` に渡すポート。決めないときは undefined。
 * @throws {NoFreeDevPortError} worktree で、範囲のポートがすべて使用中のとき。
 */
export function chooseDevPort(options: {
  explicitPort: boolean;
  isWorktree: boolean;
  busyPorts: ReadonlySet<number>;
}): number | undefined {
  if (options.explicitPort || !options.isWorktree) return undefined;
  const port = WORKTREE_PORTS.find(
    (candidate) => !options.busyPorts.has(candidate),
  );
  if (port === undefined) throw new NoFreeDevPortError();
  return port;
}
