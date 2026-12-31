/** VM から見せるフォルダ。VM の中でも、同じ絶対パスで見える。 */
export type SandboxMount = {
  readonly path: string;
  readonly readOnly: boolean;
};

/** 作る VM の形。 */
export type SandboxSpec = {
  /** VM の名前。使えるのは、英数字と `-` と `.` で、63文字までである。 */
  readonly name: string;
  /**
   * 見せるフォルダ。1つ以上要り、1つ目は書けるものに限る。
   *
   * 読むだけのフォルダの中に、書けるフォルダを重ねてよい。後から足すとき(`mount`)は、重ねられない。
   */
  readonly mounts: readonly [
    SandboxMount & { readonly readOnly: false },
    ...SandboxMount[],
  ];
  readonly cpus: number;
  readonly memoryMib: number;
  /** 道具を入れたひな形の名前。null なら、`sbx` の既定のイメージから作る。 */
  readonly template: string | null;
  /**
   * VM から届いてよい、この Mac のポート。80 と 443 は選べない。null なら、どこにも届かない。
   *
   * ほかのポートには届かない。例外は 80 と 443 で、`127.0.0.1` を指す外の名前を使えば届きうる。
   */
  readonly hostPort: number | null;
};

/** 今ある VM の1台。 */
export type SandboxInfo = {
  readonly name: string;
  /** 動いているか。止まっている VM は、メモリを使わず、ファイルを残している。 */
  readonly running: boolean;
  readonly cpus: number;
  readonly memoryMib: number;
  readonly createdAt: Date;
  /** VM の中から書けるように見せているフォルダの、絶対パス。 */
  readonly writable: readonly string[];
};

/**
 * VM の操作の結果。
 *
 * - `not_installed`: VM の道具を起動できない
 * - `timed_out`: 時間内に終わらなかったか、サーバーが止めた
 * - `refused`: 道具が失敗を答えた
 */
export type SandboxOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: "not_installed" | "timed_out" | "refused";
      /** 道具の出力の末尾。 */
      readonly output: string;
    };

/**
 * 実行を閉じ込める VM を操作する。
 *
 * どの操作も、例外は投げない。
 */
export interface RunSandbox {
  /**
   * VM を作り、通信の決まりを付けて、動かし続ける。
   *
   * 途中で失敗したか、時間内に終わらなければ、作りかけの VM を消す。消せなくても、返すのは最初の失敗である。
   * 消せなかったときと、途中でサーバーが終わったときは、作りかけが残りうる。呼ぶ側が、後で `list` から見つけて消す。
   * 同じ名前の VM が既にあるか、今ある VM を読めなければ、何にも触れずに失敗を返す。
   */
  create(spec: SandboxSpec): Promise<SandboxOutcome>;
  /** 止めた VM を起こす。動いていれば、何も変わらない。止まる前に動いていたコンテナは、起動しない。 */
  start(name: string): Promise<SandboxOutcome>;
  /** VM を止める。中で動いているものは、すべて止まる。ファイルは残る。 */
  stop(name: string): Promise<SandboxOutcome>;
  /** VM を、中のファイルとコンテナごと消す。なければ、何もしない。見せたフォルダは消さない。 */
  remove(name: string): Promise<SandboxOutcome>;
  /**
   * 動いている VM に、フォルダを1つ足して見せる。VM の中でも、同じ絶対パスで見える。既に見せていれば、何も変わらない。
   *
   * 止めて起こしても残る。フォルダは、VM を消すまで残すこと。なくなると、VM を起こせない。
   * フォルダ自身を作り直すと、VM からは古いものを指したままで読めないので、作り直さないフォルダを渡す。
   */
  mount(name: string, mount: SandboxMount): Promise<SandboxOutcome>;
  /** 今ある VM の一覧。ファクトリーが作っていないものも含む。読めなければ undefined。 */
  list(): Promise<readonly SandboxInfo[] | undefined>;
}
