import type { AfkApi, Transport } from "@/cli/client";
import type { EditOutcome } from "@/cli/editor";
import type { FileRead, TextRead } from "@/cli/input";
import { hintText } from "@/cli/lib/message";
import type { Clock, CursorGuard, Screen } from "@/cli/lib/step";
import { type Style, withMark } from "@/cli/lib/style";
import { escapeJson, stripControl } from "@/cli/lib/text";
import type { OpenResult } from "@/cli/opener";
import type { ServiceHost } from "@/cli/service/host";
import type { VersionInfo } from "@/cli/version";

/**
 * 端末と環境への入出力。`main.ts` が本物を渡し、テストは偽物を渡す。
 *
 * 入出力をここに集めるので、コマンドの本体は、プロセスにも標準入出力にも直に触れない。
 */
export type Io = {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** 標準出力に書く。改行は呼び出し側が付ける。 */
  readonly out: (text: string) => void;
  /** 標準エラーに書く。改行は呼び出し側が付ける。 */
  readonly err: (text: string) => void;
  /** 標準出力が端末か。パイプやファイルなら false。 */
  readonly outIsTty: boolean;
  /** 標準エラーが端末か。 */
  readonly errIsTty: boolean;
  /** 標準入力が端末か。 */
  readonly inIsTty: boolean;
  /** 端末の桁数。分からなければ undefined。 */
  readonly columns: number | undefined;
  /** 標準入力を、上限までの大きさで、最後まで読む。 */
  readonly readStdin: (maxBytes: number) => Promise<TextRead>;
  /** 標準入力から、次の1行を読む。改行は含めない。入力が閉じていれば undefined。端末の入力に使う。 */
  readonly readLine: () => Promise<string | undefined>;
  /** ファイルを、通常のファイルに限り、上限までの大きさで読む。 */
  readonly readFile: (path: string, maxBytes: number) => Promise<FileRead>;
  /** テキストを、利用者のエディタで編集してもらう。上限(バイト)を超える結果は、読み切らずに止める。 */
  readonly edit: (initial: string, maxBytes: number) => Promise<EditOutcome>;
  /** 送れなかった文を、ファイルに残す。残したファイルの絶対パスを返し、書けなければ undefined を返す。 */
  readonly keepText: (text: string) => Promise<string | undefined>;
  /** CLI の版を読む。 */
  readonly version: () => Promise<VersionInfo>;
  /** URL を、既定のブラウザで開く。 */
  readonly openUrl: (url: string) => Promise<OpenResult>;
  /** `afktory service` が使う、ファイルと `launchctl` などへのつなぎ目。 */
  readonly service: ServiceHost;
  /** HTTP を送る関数。 */
  readonly transport: Transport;
  readonly now: () => Date;
  /** 日時を書く時間帯(IANA の名前)。undefined なら、この端末の時間帯。 */
  readonly timeZone: string | undefined;
  /** 待つ間の1行を描くための、時計とタイマー。`afktory wait` は、待った長さを、この時計で測る。 */
  readonly clock: Clock;
  /** `ms` ミリ秒たつまで待つ。待つ間は、プロセスを終わらせない(`clock` のタイマーとは違う)。 */
  readonly sleep: (ms: number) => Promise<void>;
  /** 待つ間の1行を描くときの、カーソルの見張り。 */
  readonly guard: CursorGuard;
};

/**
 * コマンドの本体が使える入出力。
 *
 * HTTP を送る関数(`transport`)は含めない。コマンドは、`AfkApi` を通してだけサーバーを呼べる。
 */
type CommandIo = Pick<
  Io,
  | "out"
  | "err"
  | "inIsTty"
  | "outIsTty"
  | "readStdin"
  | "readLine"
  | "readFile"
  | "edit"
  | "keepText"
  | "openUrl"
  | "version"
  | "service"
  | "clock"
  | "sleep"
>;

/** 端末に出すときの表の幅の既定。端末の桁数が分からないときに使う。 */
const DEFAULT_COLUMNS = 80;

/** 出力を整えるのに使う、端末の状態と時刻。 */
export type RenderEnv = {
  /** 標準出力の装飾。 */
  readonly style: Style;
  /** 標準出力に収める桁数。端末でなければ undefined(切らない)。 */
  readonly width: number | undefined;
  readonly now: Date;
  /** 日時を書く時間帯(IANA の名前)。undefined なら、この端末の時間帯。 */
  readonly timeZone: string | undefined;
};

/** コマンドの本体が受け取る、1回の呼び出しの文脈。 */
export type Context = RenderEnv & {
  readonly io: CommandIo;
  /**
   * 待つ間の1行。`io.out` と `io.err` は、これを通して書く。
   * 描いている間に書くと、先に消してから書き、また描く。
   */
  readonly screen: Screen;
  /** 標準エラーの装飾。標準出力が端末でも、標準エラーがファイルなら、色は付かない。 */
  readonly errStyle: Style;
  readonly api: AfkApi;
  /** 接続先の URL(`parseBaseUrl` を通したもの)。画面の URL を作るのに使う。 */
  readonly baseUrl: string;
  /**
   * サーバーを呼んでよいか。サーバーが無くても動くコマンド(`offline`)だけが見る。
   * 接続先が使えない値のとき(そのときの `baseUrl` は既定の接続先で、利用者が書いたものではない)と、
   * `--version` と `-V` で呼んだときは、false になる。
   */
  readonly mayCallServer: boolean;
  /** `--json` が付いているか。 */
  readonly json: boolean;
};

/**
 * 標準出力に収める桁数を決める。
 *
 * 端末のときだけ収め、パイプやファイルには切らずに出す。
 *
 * @param io 入出力。
 */
export function outputWidth(io: Io): number | undefined {
  if (!io.outIsTty) return undefined;
  return io.columns ?? DEFAULT_COLUMNS;
}

/**
 * 1行を標準出力に書く。
 *
 * @param context 呼び出しの文脈。
 * @param line 書く1行。改行は付けて書く。
 */
export function println(context: Context, line: string): void {
  context.io.out(`${line}\n`);
}

/**
 * 1件の操作が済んだことを、標準出力に1行で書く。
 *
 * 端末では、文の頭に `✓` を付ける。パイプとファイルには、文をそのまま書く。
 *
 * @param context 呼び出しの文脈。
 * @param line 書く1行。改行は付けて書く。印は付けない。
 */
export function printSuccess(context: Context, line: string): void {
  println(context, withMark(context.style, "done", line));
}

/**
 * `printSuccess` の行の下に続ける補足を、標準出力に1行で書く。
 *
 * 端末では、成功の文の頭に付く印と同じ幅だけ字下げして、文に揃える。パイプとファイルには、字下げしない。
 *
 * @param context 呼び出しの文脈。
 * @param line 書く1行。装飾は、呼び出し側が付ける。
 */
export function printDetail(context: Context, line: string): void {
  println(context, `${context.style.marked ? "  " : ""}${line}`);
}

/**
 * 次の手などの助言を、標準エラーに薄く書く。文の中の `afktory …` のコマンドは、水色にする。
 *
 * 結果(足したタスク、一覧の表、タスクごとの成否)は標準出力、助言は標準エラーに分ける。`gh` と同じ決まりである。
 * 結果をパイプに渡しても、助言が混ざらない。
 * 端末の制御に使える文字は、色を付ける前に除く。
 *
 * @param context 呼び出しの文脈。
 * @param line 書く1行。改行は付けて書く。
 */
export function advise(context: Context, line: string): void {
  context.io.err(`${hintText(context.errStyle, stripControl(line))}\n`);
}

/**
 * API の応答を、そのまま JSON で標準出力に書く。
 *
 * 値は変えない。端末の制御に使える文字は、読み戻せる形(`\uXXXX`)に直して出す。
 *
 * @param context 呼び出しの文脈。
 * @param value 書く値。
 */
export function printJson(context: Context, value: unknown): void {
  println(context, escapeJson(JSON.stringify(value, null, 2)));
}
