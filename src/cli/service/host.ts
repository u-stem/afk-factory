import type { ServiceBackend } from "@/cli/service/backend";
import type { DataLockState } from "@/cli/service/data-lock";

const ENTRY_KINDS = ["symlink", "file", "directory", "other"] as const;

/** パスにあるものの種類。リンクは、たどらずに数える。 */
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** 取った排他の鍵。 */
type FileLock = {
  /** 鍵を手放す。 */
  readonly release: () => Promise<void>;
};

/** サービスの操作と `afktory setup` が使う、ファイルの入出力。本物は `files.ts`、テストは偽物を渡す。 */
export type ServiceFiles = {
  /** ファイルを読む。なければ undefined。 */
  readonly readText: (path: string) => Promise<string | undefined>;
  /** ファイルを書く。同じフォルダの一時ファイルに書いてから、置き換える。権限は `mode` にする。 */
  readonly writeText: (
    path: string,
    text: string,
    mode: number,
  ) => Promise<void>;
  /** ファイルを、バイト列として読む。なければ undefined。 */
  readonly readBytes: (path: string) => Promise<Uint8Array | undefined>;
  /** バイト列を書く。`writeText` と同じく、同じフォルダの一時ファイルに書いてから、置き換える。 */
  readonly writeBytes: (
    path: string,
    bytes: Uint8Array,
    mode: number,
  ) => Promise<void>;
  /** フォルダを、親ごと作る。あれば何もしない。 */
  readonly makeDir: (path: string, mode: number) => Promise<void>;
  /**
   * OS が持ち主の終了で手放す、排他の鍵を取る。
   *
   * ほかのプロセスが持っていれば、短く(100ミリ秒)待ってから、undefined を返す。
   * 同時に始まった操作の全員が、互いに阻まれて断られないための、待ちである。
   * 持ち主が、どう終わっても(SIGKILL を含む)、鍵は OS が外す。残りの鍵の掃除は、要らない。
   * 鍵に使うファイルは、なければ作る。中身は使わない。
   */
  readonly lockExclusive: (path: string) => Promise<FileLock | undefined>;
  /** ファイルを消す。なければ何もしない。 */
  readonly remove: (path: string) => Promise<void>;
  /** フォルダを、中身ごと消す。なければ何もしない。記号リンクは、リンクだけを消す。 */
  readonly removeTree: (path: string) => Promise<void>;
  /** 名前を変える。行き先にファイルがあれば、置き換える。 */
  readonly rename: (from: string, to: string) => Promise<void>;
  /** ファイルの大きさ(バイト)。なければ undefined。 */
  readonly size: (path: string) => Promise<number | undefined>;
  /** 通常のファイルで、実行できるか。 */
  readonly isExecutable: (path: string) => Promise<boolean>;
  /** フォルダの中の名前の一覧。フォルダがなければ undefined。 */
  readonly listDirectory: (
    path: string,
  ) => Promise<readonly string[] | undefined>;
  /** 通常のファイルか。 */
  readonly isFile: (path: string) => Promise<boolean>;
  /** フォルダか。 */
  readonly isDirectory: (path: string) => Promise<boolean>;
  /** 自分が書き込めるフォルダか。 */
  readonly isWritableDirectory: (path: string) => Promise<boolean>;
  /** パスにあるものの種類。リンクはたどらない。なければ undefined。 */
  readonly entryKind: (path: string) => Promise<EntryKind | undefined>;
  /** リンクをすべてたどった、本当のパス。なければ(リンク先がないときも)undefined。 */
  readonly realPath: (path: string) => Promise<string | undefined>;
  /** `path` に、`target` を指す記号リンクを作る。`path` に何かあれば、失敗する。 */
  readonly makeSymlink: (target: string, path: string) => Promise<void>;
  /**
   * 終わりの `lines` 行を読む。
   *
   * @returns 読んだ文字列と、読み終えた位置(バイト)と、そのファイルの識別(inode)。ファイルがなければ undefined。
   */
  readonly tail: (
    path: string,
    lines: number,
  ) => Promise<
    | {
        readonly text: string;
        readonly end: number;
        readonly identity: number;
      }
    | undefined
  >;
  /**
   * `from` の位置から後に足された文字列を、止められるまで、`write` に渡し続ける。
   *
   * `identity` は、`from` を測ったファイルの識別。読んだ後で別のファイルに替わっていたら、先頭から読む。
   */
  readonly follow: (
    path: string,
    from: number,
    identity: number | undefined,
    write: (text: string) => void,
  ) => Promise<void>;
};

/**
 * ポートのサーバーに問い合わせた結果。
 *
 * - `none`: つなぐのを拒まれた。サーバーはいない
 * - `unknown`: 待ち受けはあるが、ファクトリーのサーバーの答えを、読めなかった。理由は次のとおりである
 *   - `timeout`: 時間内に答えなかった。忙しいファクトリーのサーバーかもしれない
 *   - `error`: エラーの状態コード(5xx)か、途中で切れた答えである。ファクトリーのサーバーかもしれない
 *   - `unauthorized`: アクセスキーを断った(401)。鍵の置き場が違うファクトリーのサーバーかもしれない
 *   - `not-factory`: ファクトリーのサーバーではないと、はっきり分かる答え(JSON でない本文、4xx、形の違う JSON)である
 * - `factory`: ファクトリーのサーバーが答えた
 *
 * 止める前の確かめは、`none` だけを「守るものがない」とみなす。`unknown` は、分からないので、止めない。
 */
export type ServerAnswer =
  | { readonly kind: "none" }
  | {
      readonly kind: "unknown";
      readonly reason: "timeout" | "error" | "unauthorized" | "not-factory";
    }
  | {
      readonly kind: "factory";
      /** 実行が進行中か。 */
      readonly running: boolean;
      /**
       * サーバーが始めたものが、何か動いているか。実行のほかに、登録の前の確かめとパターンの判断とアシスタントのエージェント、git、gh なども数える。
       * `inFlight` を知らせない古いサーバーでは、`running` と同じ。
       */
      readonly inFlight: boolean;
      /** サーバーの版のタグ。知らせなければ undefined。 */
      readonly tag: string | undefined;
      /** サーバーの短いコミット。知らせなければ undefined。 */
      readonly commit: string | undefined;
    };

/**
 * サーバーに、新しい作業の開始を止めてもらう頼みの結果。
 *
 * - `held`: 止めた
 * - `unsupported`: 止める口がない。古いサーバーである
 * - `failed`: 頼みが届かなかったか、断られた
 */
export type HoldResult = "held" | "unsupported" | "failed";

/**
 * サーバーが答える、この Mac とデバイスをつなぐ Tailscale の様子。意味は、サーバーの `PhoneTunnelState` と画面の文にある。
 *
 * サーバーが増やしたことは、`phones-probe.small.test.ts` の型が見つける。
 */
export const TUNNEL_KINDS = [
  "missing",
  "not_running",
  "signed_out",
  "no_owner",
  "no_https",
  "not_served",
  "public",
  "shared",
  "moved",
  "ready",
] as const;

/** `TUNNEL_KINDS` のどれか。 */
export type TunnelKind = (typeof TUNNEL_KINDS)[number];

/**
 * サーバーが答える、VM を使う準備の不足。意味は、サーバーの `DockerProblem` にある。
 *
 * サーバーが増やしたことは、`docker-probe.small.test.ts` の型が見つける。
 */
export const DOCKER_PROBLEMS = [
  "docker_not_ready",
  "docker_login_missing",
  "docker_github_login",
] as const;

/** VM を使う準備の答え。 */
export type DockerAnswer = {
  /** VM を動かす道具(`sbx`)が入っているか。 */
  readonly installed: boolean;
  /** 足りない準備。足りていれば null。 */
  readonly problem: (typeof DOCKER_PROBLEMS)[number] | null;
};

/** デバイスをつなぐ様子の答え。 */
export type PhonesAnswer = {
  readonly kind: TunnelKind;
  /** Tailscale が、この Mac に付けた名前。まだ分からなければ null。 */
  readonly host: string | null;
  /** 登録したデバイスの数。 */
  readonly registered: number;
};

/** `ServiceHost.runTool` の結果。 */
export type ToolResult = {
  /** 終了コード。 */
  readonly code: number;
  /** 標準出力。 */
  readonly stdout: string;
  /** 標準エラー。`captureStderr` を頼んだときだけ持つ。 */
  readonly stderr?: string;
};

/**
 * サービスのコマンドと `afktory setup` が使う、環境とのつなぎ目をまとめたもの。
 *
 * `main.ts` が本物(`real-host.ts`)を渡し、テストは偽物を渡す。
 */
export type ServiceHost = {
  /** コマンドを実行したシェルの環境変数。PATH を写すのに使う。 */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** この CLI が属するチェックアウトの絶対パス。サービスが動かすサーバーの場所になる。 */
  readonly root: string;
  /** ホームフォルダの絶対パス。 */
  readonly home: string;
  /** このユーザーの uid。持たない環境では undefined。 */
  readonly uid: number | undefined;
  /** この CLI のプロセスの pid。ほかのプロセスとの排他で、持ち主として書く。 */
  readonly pid: number;
  /** その pid のプロセスが、生きているか。 */
  readonly isProcessAlive: (pid: number) => Promise<boolean>;
  /** サービスを動かす仕組み。対応しない環境では undefined。 */
  readonly backend: ServiceBackend | undefined;
  readonly files: ServiceFiles;
  /** チェックアウトの `mise.toml` が決める Bun の絶対パス。見つからなければ undefined。 */
  readonly resolveBun: (root: string) => Promise<string | undefined>;
  /** 127.0.0.1 の、そのポートで、だれかが待ち受けているか。 */
  readonly portHeld: (port: number) => Promise<boolean>;
  /** そのポートのサーバーに問い合わせる。 */
  readonly probeServer: (port: number) => Promise<ServerAnswer>;
  /**
   * そのポートのサーバーに、今から `seconds` 秒の間、新しい作業の開始を止めてもらう。
   * 止めても、進んでいる実行と、動いている処理は止まらない。期限が来れば、サーバーが自分で解く。
   */
  readonly holdServer: (port: number, seconds: number) => Promise<HoldResult>;
  /** そのポートのサーバーに頼んだ止めを、やめてもらう。届かなくても、投げない。 */
  readonly releaseServer: (port: number) => Promise<void>;
  /** そのポートのサーバーに、デバイスをつなぐ様子を問い合わせる。答えないか、読めなければ undefined。 */
  readonly readPhones: (port: number) => Promise<PhonesAnswer | undefined>;
  /**
   * ポートのサーバーに、VM を使う準備の様子を聞く。
   *
   * @returns 様子。答えないか、読めなければ undefined。投げない。
   */
  readonly readDocker: (port: number) => Promise<DockerAnswer | undefined>;
  /** その DB の鍵を、サーバーが持っているか。鍵は取らず、何も書かない。 */
  readonly databaseLock: (databasePath: string) => Promise<DataLockState>;
  /**
   * 道具(`gh` や `claude`)を、絶対パスで動かして、終わりを待つ。
   *
   * 渡した環境変数だけで動かす。呼んだシェルの環境は、混ぜない。
   * 作業のフォルダは、`cwd` で決める。渡さなければ、一時フォルダである。
   *
   * @returns 結果。起動できないときと、時間内に終わらないときは undefined。
   */
  readonly runTool: (
    command: readonly string[],
    options: {
      readonly env: Readonly<Record<string, string>>;
      readonly timeoutMs: number;
      /** 作業のフォルダの絶対パス。 */
      readonly cwd?: string;
      /**
       * 道具を、自分のプロセスグループで動かして、時間切れのときは、孫のプロセスまで止める。
       * 端末の Ctrl-C は、道具には届かなくなる。
       */
      readonly killGroup?: boolean;
      /** 標準エラーも受け取る。省くと、捨てる。道具が出す文で、失敗の種類を見分けるときだけ使う。 */
      readonly captureStderr?: boolean;
    },
  ) => Promise<ToolResult | undefined>;
  /**
   * 道具を、呼んだシェルの環境で、この端末につないだまま動かして、終わりを待つ。作業のフォルダは、一時フォルダである。
   *
   * @returns 終了コード。起動できなければ undefined。
   */
  readonly runAttached: (
    command: readonly string[],
  ) => Promise<number | undefined>;
  /** ミリ秒、待つ。`signal` が止まったら、すぐに終わる。 */
  readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** 今の時刻(エポックからのミリ秒)。待つ時間の上限を数えるのに使う。 */
  readonly now: () => number;
};
