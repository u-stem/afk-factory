import { accessKeyFile } from "@/cli/access-key";
import { createClient, DEFAULT_URL, parseBaseUrl } from "@/cli/client";
import {
  closest,
  type CommandSpec,
  flagOption,
  HELP_COMMAND,
  parseCommandArgs,
} from "@/cli/command";
import { COMMANDS } from "@/cli/commands";
import { completeCommand } from "@/cli/commands/complete";
import { type Context, type Io, outputWidth } from "@/cli/context";
import { CliError, ReportedFailure, usageError } from "@/cli/errors";
import { renderCommandHelp, renderTopHelp } from "@/cli/help";
import { failureLine, hintText } from "@/cli/lib/message";
import { createScreen, type Screen, stepMode } from "@/cli/lib/step";
import { colorEnabled, createStyle } from "@/cli/lib/style";
import { excerpt, stripControl } from "@/cli/lib/text";

// 想定外の例外のときの、次の手。多くは、`git pull` の後にサーバーを起こし直していないことによる。
const UNEXPECTED_HINT =
  "サーバーを再起動してもう一度試してください。直らなければ git pull の後に bun start し直したかを確かめてください。";

// `--version` と `-V` は、`version` コマンドの別名である。ただし、サーバーは呼ばない。
function isVersionFlag(first: string | undefined): boolean {
  return first === "--version" || first === "-V";
}

function commandOf(first: string | undefined): string | undefined {
  return isVersionFlag(first) ? "version" : first;
}

/**
 * どのコマンドにも付けられる `--no-color` を、引数から取り除く。`--` より後ろは、位置で渡す値なので読まない。
 */
function takeNoColor(argv: readonly string[]): {
  readonly argv: readonly string[];
  readonly noColor: boolean;
} {
  const end = argv.indexOf("--");
  const head = end === -1 ? argv : argv.slice(0, end);
  const tail = end === -1 ? [] : argv.slice(end);
  const kept = head.filter((arg) => arg !== "--no-color");
  return { argv: [...kept, ...tail], noColor: kept.length !== head.length };
}

// 標準エラーの装飾。色は、端末で、切られていないときだけ。印は、端末なら色を切っていても付く。
function errorStyle(io: Io, noColor: boolean) {
  return createStyle(colorEnabled(io.errIsTty, io.env, noColor), io.errIsTty);
}

// 標準出力の装飾。
function outputStyle(io: Io, noColor: boolean) {
  return createStyle(colorEnabled(io.outIsTty, io.env, noColor), io.outIsTty);
}

function writeLines(write: (text: string) => void, lines: readonly string[]) {
  write(`${lines.join("\n")}\n`);
}

// 失敗の文と、次の手を、標準エラーに書く。端末では `✗ 文`、端末でなければ `afkctl: 文` で始める。
// 文と次の手には、利用者が書いた値や、サーバーが返した値が入りうる。端末の制御に使える文字は、色を付ける前に、ここで必ず除く。
function reportError(
  error: unknown,
  io: Io,
  command: CommandSpec | undefined,
  noColor: boolean,
) {
  if (error instanceof ReportedFailure) return;
  const style = errorStyle(io, noColor);
  const known = error instanceof CliError ? error : undefined;
  const message =
    known?.message ?? `予期しないエラーが起きました: ${String(error)}`;
  const hint = known === undefined ? UNEXPECTED_HINT : known.hint;
  const lines = [failureLine(style, stripControl(message))];
  for (const line of stripControl(hint ?? "").split("\n")) {
    if (line !== "") lines.push(`  ${hintText(style, line)}`);
  }
  if (known?.exitCode === 2) {
    const usage =
      command === undefined ? "afkctl --help" : `afkctl ${command.name} --help`;
    lines.push(`  ${hintText(style, `使い方: ${usage}`)}`);
  }
  writeLines(io.err, lines);
}

// 接続先に書かれた値。`AFK_FACTORY_URL` が空なら、既定を使う。
function configuredUrl(io: Io): string {
  const text = io.env["AFK_FACTORY_URL"];
  return text === undefined || text === "" ? DEFAULT_URL : text;
}

// ヘルプに書く接続先。使えない値でも、ヘルプは出す。値は、使えないと印を付けて、そのまま見せる。
function urlForHelp(io: Io): {
  readonly text: string;
  readonly valid: boolean;
} {
  const text = configuredUrl(io);
  try {
    return { text: parseBaseUrl(text), valid: true };
  } catch {
    return { text: excerpt(text), valid: false };
  }
}

// 接続先のポート。`http` の既定のポートは、URL に書かれない。
function portOf(baseUrl: string): number {
  const { port } = new URL(baseUrl);
  return port === "" ? 80 : Number(port);
}

// サーバーを呼ばないコマンドに渡す接続先。使えない値なら、既定を渡す。
function offlineUrl(io: Io): string {
  const url = urlForHelp(io);
  return url.valid ? url.text : DEFAULT_URL;
}

/**
 * `afkctl` を実行する。
 *
 * コマンドの本体が投げた失敗(`CliError`)は、標準エラーに文と次の手を書き、その終了コードを返す。
 * 想定外の例外も、内容を書いて 1 を返す。
 *
 * @param argv `afkctl` より後の引数。
 * @param io 端末と環境への入出力。
 * @returns 終了コード。0 は成功、1 は実行時の失敗、2 は使い方の誤り。3 と 4 は、`afkctl wait` だけが使う(`WAIT_EXIT_CODES`)。
 */
export async function runCli(argv: readonly string[], io: Io): Promise<number> {
  const taken = takeNoColor(argv);
  const [first, ...rest] = taken.argv;
  // `afkctl help <コマンド>` は、`afkctl <コマンド> --help` と同じ。
  const [name, args]: readonly [string | undefined, readonly string[]] =
    first === "help" ? [rest[0], ["--help"]] : [commandOf(first), rest];
  let spec: CommandSpec | undefined;
  let screen: Screen | undefined;
  try {
    const style = outputStyle(io, taken.noColor);
    if (name === undefined || name === "--help" || name === "-h") {
      writeLines(io.out, renderTopHelp(style, urlForHelp(io)));
      return 0;
    }
    // `help` 自身にも、使い方がある。ほかのコマンドと同じ形で出す。
    if (first === "help" && name === HELP_COMMAND.name) {
      writeLines(io.out, renderCommandHelp(HELP_COMMAND, style));
      return 0;
    }
    // 補完の入口は、利用者が打つものではないので、コマンドの一覧には入っていない。
    spec = [...COMMANDS, completeCommand].find(
      (command) => command.name === name,
    );
    if (spec === undefined) {
      const near = closest(
        name,
        COMMANDS.map((command) => command.name),
      );
      throw usageError(
        `不明なコマンドです: ${excerpt(name)}`,
        near === undefined ? undefined : `もしかして: afkctl ${near}`,
      );
    }
    const parsed = parseCommandArgs(spec, args);
    if (parsed.help) {
      writeLines(io.out, renderCommandHelp(spec, style));
      return 0;
    }
    // サーバーを呼ばないコマンドは、接続先が使えない値でも動く。
    const baseUrl =
      spec.offline === true ? offlineUrl(io) : parseBaseUrl(configuredUrl(io));
    screen = createScreen({
      mode: stepMode(io),
      out: io.out,
      err: io.err,
      width: () => outputWidth(io),
      clock: io.clock,
      guard: io.guard,
      style,
      errStyle: errorStyle(io, taken.noColor),
    });
    const context: Context = {
      // コマンドには、HTTP を送る関数を渡さない。サーバーは、`api` を通してだけ呼べる。
      io: {
        out: screen.out,
        err: screen.err,
        inIsTty: io.inIsTty,
        outIsTty: io.outIsTty,
        readStdin: io.readStdin,
        readLine: io.readLine,
        readFile: io.readFile,
        edit: io.edit,
        openUrl: io.openUrl,
        version: io.version,
        service: io.service,
        clock: io.clock,
        sleep: io.sleep,
      },
      screen,
      api: createClient(
        baseUrl,
        io.transport,
        spec.timeouts,
        accessKeyFile(io.env, io.service.home, portOf(baseUrl)),
      ),
      baseUrl,
      mayCallServer:
        spec.offline !== true ||
        (urlForHelp(io).valid && !isVersionFlag(first)),
      style,
      errStyle: errorStyle(io, taken.noColor),
      width: outputWidth(io),
      json: flagOption(parsed, "json"),
      now: io.now(),
      timeZone: io.timeZone,
    };
    await spec.run(parsed, context);
    screen.close();
    return 0;
  } catch (error) {
    // 描いている途中の行を消して、カーソルを戻してから、失敗を書く。
    screen?.close();
    reportError(error, io, spec, taken.noColor);
    return error instanceof CliError ? error.exitCode : 1;
  }
}
