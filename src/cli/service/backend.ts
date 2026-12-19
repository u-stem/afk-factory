/** サービスとして動かすプロセスの定義。launchd などの、動かす仕組みに依らない部分。 */
export type ServiceDefinition = {
  /** 実行ファイルの絶対パスと、その引数。 */
  readonly programArguments: readonly string[];
  /** 作業のフォルダ。チェックアウトの一番上である。 */
  readonly workingDirectory: string;
  readonly environment: Readonly<Record<string, string>>;
};

/** インストール済みの定義。ログの場所は、動かす仕組みが決めるので、読み戻したものを持つ。 */
export type InstalledService = ServiceDefinition & {
  readonly logPath: string;
};

/** 動かす仕組みが答える、サービスの今の状態。 */
export type ServiceState =
  | { readonly loaded: false }
  | {
      readonly loaded: true;
      /** 動いているか。仕組みの出力から読み取れなければ undefined。 */
      readonly running: boolean | undefined;
      readonly pid: number | undefined;
      /** 起動した回数。読み取れなければ undefined。 */
      readonly runs: number | undefined;
      /** 最後の終了。仕組みの言葉のまま。読み取れなければ undefined。 */
      readonly lastExit: string | undefined;
    };

/**
 * 更新を裏で動かす job の、今の状態。仕組みの言葉は、この型に直して渡す。
 *
 * - `absent`: 登録がない
 * - `running`: 動いている
 * - `finished`: 1回動いて、終わった。登録は残っている
 * - `unknown`: 登録はあるが、動いているのか、終わったのか、読み取れない。始まる前のものも、ここに入る
 */
export type UpdateJobState =
  | { readonly kind: "absent" }
  | { readonly kind: "running"; readonly pid: number | undefined }
  | { readonly kind: "finished"; readonly exit: string | undefined }
  | { readonly kind: "unknown" };

/**
 * 更新を、サーバーとは別の job として、裏で動かす入口。
 *
 * 登録した直後に、1回だけ動く。サービスを外しても、止まらない。
 * 終わった job は、登録が残る。次の登録の前に、`remove` で外す。
 */
export type UpdateJob = {
  /** job の定義のファイルの絶対パス。ログインで起動しない場所に置く。 */
  readonly unitPath: string;
  /** job の出力を書くファイルの絶対パス。 */
  readonly logPath: string;
  /** 定義のファイルの中身を作る。 */
  readonly render: (definition: ServiceDefinition) => string;
  /** 今の状態を問い合わせる。仕組みが答えなければ、投げる。 */
  readonly inspect: () => Promise<UpdateJobState>;
  /** 登録して、すぐ動かす。すでに登録があれば、投げる。 */
  readonly start: () => Promise<void>;
  /** 登録を外す。登録がなくても、失敗にしない。動いているものを外すと、止まる。 */
  readonly remove: () => Promise<void>;
  /** 利用者が、手で登録を外すときのコマンド。状態を読めない登録を、外す手段として伝える。 */
  readonly removeCommand: string;
};

/**
 * サービスを動かす仕組み(macOS なら launchd)への入口。
 *
 * アプリケーションの部分(`service.ts`)は、この型だけを知る。
 * Linux の `systemd --user` を足すときは、この型を実装する。
 * 失敗は、`CliError` を投げて伝える。
 */
export type ServiceBackend = {
  /** 定義のファイル(plist など)の絶対パス。 */
  readonly unitPath: string;
  /** サーバーの出力を書くファイルの絶対パス。 */
  readonly logPath: string;
  /** 定義のファイルの中身を作る。 */
  readonly render: (definition: ServiceDefinition) => string;
  /** 定義のファイルの中身を読み戻す。読めなければ undefined。 */
  readonly describe: (text: string) => InstalledService | undefined;
  /** 今の状態を問い合わせる。仕組みが答えなければ、投げる。 */
  readonly inspect: () => Promise<ServiceState>;
  /** 登録して起こす。ログインのたびに起きるようにもする。 */
  readonly start: () => Promise<void>;
  /** 止める。次の `start` まで、ログインしても止まったままにする。 */
  readonly stop: () => Promise<void>;
  /** 登録を外す。読み込まれていなくても、失敗にしない。 */
  readonly unload: () => Promise<void>;
  /** 登録済みで止まっているものを、起こす。 */
  readonly kick: () => Promise<void>;
  /** 更新を裏で動かす job。 */
  readonly updateJob: UpdateJob;
};
