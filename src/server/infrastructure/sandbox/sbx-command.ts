import { VERSION_OVERRIDE_VARIABLE } from "@/server/infrastructure/git/version-override";

/**
 * `sbx` を差し替える環境変数。`bun preview` と e2e が、偽のコマンドを渡すために使う。
 *
 * 値は、実行ファイルの絶対パスである。本物のファクトリーは、この変数を使わない。
 *
 * @public
 */
export const SBX_PATH_VARIABLE = "AFK_FACTORY_SBX_PATH";

// サービスの PATH は、入れたときのシェルのものなので、後から入れた sbx が見えない。Homebrew が置く場所を、絶対パスで見る。
// sbx が動く Mac は Apple シリコンだけなので、Intel の Homebrew の場所は見ない。
const CANDIDATES = ["/opt/homebrew/bin/sbx"] as const;

/**
 * この Mac の `sbx` を探す。
 *
 * 版を固定したサーバー(`bun preview` と e2e)は、偽のコマンドを渡されなければ、入っていないものとする。
 * 利用者の VM を、見本の画面に出さず、触れもしないためである。
 *
 * @param env 環境変数。空文字は、ないものとみなす。
 * @param exists ファイルがあるかを答える関数。
 * @returns コマンドの絶対パス。入っていなければ undefined。
 */
export function resolveSbxCommand(
  env: Readonly<Record<string, string | undefined>>,
  exists: (path: string) => boolean,
): string | undefined {
  const given = env[SBX_PATH_VARIABLE];
  if (given !== undefined && given !== "") return given;
  const fixedVersion = env[VERSION_OVERRIDE_VARIABLE];
  if (fixedVersion !== undefined && fixedVersion !== "") return undefined;
  return CANDIDATES.find(exists);
}

/** コマンドを流す VM と、その中の場所。 */
export type SandboxTarget = {
  /** `sbx` のパスか名前。 */
  readonly command: string;
  /** VM の名前。 */
  readonly name: string;
  /** VM の中の作業フォルダの絶対パス。 */
  readonly cwd: string;
  /** 真なら、足す環境変数を、標準入力から `名前=値` の行で読む。引数に書くと、`ps` で値が見えるためである。 */
  readonly envFromStdin?: boolean;
  /** 真なら、VM の中の管理者として流す。 */
  readonly asRoot?: boolean;
};

/**
 * コマンドを、VM の中で流す引数の並びに包む。
 *
 * 終了コードは、中のコマンドのものが、そのまま返る。125 だけは、`sbx` が流せなかったことを表す。
 * 包んだコマンドを止めても、中で始まったプロセスは残る。中まで止めるには、`enterSandbox` の `close` を使う。
 *
 * @param target 流す VM と、その中の場所。
 * @param argv 実行するコマンドの、VM の中のパスか名前と、その引数。
 * @returns `sbx` を先頭にした、引数の並び。
 */
export function sandboxExecArgv(
  target: SandboxTarget,
  argv: readonly string[],
): string[] {
  return [
    target.command,
    "--no-input",
    "exec",
    "--no-progress",
    "--workdir",
    target.cwd,
    ...(target.envFromStdin === true ? ["--env-file", "/dev/stdin"] : []),
    ...(target.asRoot === true ? ["--user", "root"] : []),
    target.name,
    ...argv,
  ];
}
