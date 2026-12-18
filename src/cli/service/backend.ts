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
};
