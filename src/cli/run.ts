import { createClient, DEFAULT_URL, parseBaseUrl } from "@/cli/client";
import {
  closest,
  type CommandSpec,
  flagOption,
  parseCommandArgs,
} from "@/cli/command";
import { COMMANDS } from "@/cli/commands";
import { type Context, type Io, outputWidth } from "@/cli/context";
import { CliError, usageError } from "@/cli/errors";
import { renderCommandHelp, renderTopHelp } from "@/cli/help";
import { colorEnabled, createStyle } from "@/cli/lib/style";

// 想定外の例外のときの、次の手。多くは、`git pull` の後にサーバーを起こし直していないことによる。
const UNEXPECTED_HINT =
  "サーバーを再起動して、もう一度試してください。直らなければ、git pull の後に bun start し直したかを確かめてください。";

function writeLines(write: (text: string) => void, lines: readonly string[]) {
  write(`${lines.join("\n")}\n`);
}

// 失敗の文と、次の手を、標準エラーに書く。`afkctl:` は、色を使えるときだけ赤にする。
function reportError(error: unknown, io: Io, command: CommandSpec | undefined) {
  const style = createStyle(colorEnabled(io.errIsTty, io.env));
  const known = error instanceof CliError ? error : undefined;
  const message =
    known?.message ?? `予期しないエラーが起きました: ${String(error)}`;
  const hint = known === undefined ? UNEXPECTED_HINT : known.hint;
  const lines = [`${style.red("afkctl:")} ${message}`];
  for (const line of hint?.split("\n") ?? []) lines.push(`  ${line}`);
  if (known?.exitCode === 2) {
    const usage =
      command === undefined ? "afkctl --help" : `afkctl ${command.name} --help`;
    lines.push(`  使い方: ${usage}`);
  }
  writeLines(io.err, lines);
}

// 接続先。`AFK_FACTORY_URL` が空なら、既定を使う。
function baseUrlOf(io: Io): string {
  const text = io.env["AFK_FACTORY_URL"];
  return parseBaseUrl(text === undefined || text === "" ? DEFAULT_URL : text);
}

/**
 * `afkctl` を実行する。
 *
 * コマンドの本体が投げた失敗(`CliError`)は、標準エラーに文と次の手を書き、その終了コードを返す。
 * 想定外の例外も、内容を書いて 1 を返す。
 *
 * @param argv `afkctl` より後の引数。
 * @param io 端末と環境への入出力。
 * @returns 終了コード。0 は成功、1 は実行時の失敗、2 は使い方の誤り。
 */
export async function runCli(argv: readonly string[], io: Io): Promise<number> {
  const [first, ...rest] = argv;
  // `afkctl help <コマンド>` は、`afkctl <コマンド> --help` と同じ。
  const [name, args]: readonly [string | undefined, readonly string[]] =
    first === "help" ? [rest[0], ["--help"]] : [first, rest];
  let spec: CommandSpec | undefined;
  try {
    const style = createStyle(colorEnabled(io.outIsTty, io.env));
    if (name === undefined || name === "--help" || name === "-h") {
      writeLines(io.out, renderTopHelp(style, baseUrlOf(io)));
      return 0;
    }
    spec = COMMANDS.find((command) => command.name === name);
    if (spec === undefined) {
      const near = closest(
        name,
        COMMANDS.map((command) => command.name),
      );
      throw usageError(
        `不明なコマンドです: ${name}`,
        near === undefined ? undefined : `もしかして: afkctl ${near}`,
      );
    }
    const parsed = parseCommandArgs(spec, args);
    if (parsed.help) {
      writeLines(io.out, renderCommandHelp(spec, style));
      return 0;
    }
    const context: Context = {
      io,
      api: createClient(baseUrlOf(io), io.transport),
      style,
      width: outputWidth(io),
      json: flagOption(parsed, "json"),
      now: io.now(),
      timeZone: io.timeZone,
    };
    await spec.run(parsed, context);
    return 0;
  } catch (error) {
    reportError(error, io, spec);
    return error instanceof CliError ? error.exitCode : 1;
  }
}
