import type { CommandSpec } from "@/cli/command";
import { type Context, println } from "@/cli/context";
import { withMark } from "@/cli/lib/style";
import { padEnd } from "@/cli/lib/text";
import { parseServerVersion } from "@/cli/server-version";
import { COMMAND_NAME } from "@/shared/app-name";
import { shortCommit } from "@/shared/version-text";

// 端末で、版の桁をそろえる。見出しの幅は、「サーバー」の8桁で、見出しと版の間は空白2つである。
const LABEL_WIDTH = 8;
const GAP = "  ";

// サーバーの版を待つ時間の上限(ミリ秒)。サーバーが起きていなくても、版の表示を待たせないため。
const SERVER_TIMEOUT_MS = 3000;

// `名前 (コミット)` の形にする。名前がなければコミットだけ。どちらもなければ undefined。
function lineOf(
  name: string | undefined,
  commit: string | undefined,
): string | undefined {
  if (name === undefined) return commit;
  return commit === undefined ? name : `${name} (${commit})`;
}

// サーバーの版。つなげなかったとき、使ってはいけないとき、版を知らせない古いサーバーのとき、形の合わない値のときは、その欄を undefined にする。
// 版の表示は、サーバーがなくても成功させる。失敗は、どれも「分からない」として扱う。
async function readServerVersion(context: Context) {
  if (!context.mayCallServer) return undefined;
  try {
    return parseServerVersion(await context.api.getFactory());
  } catch {
    return undefined;
  }
}

// コミットが違うときに知らせる。標準エラーに、`!` を付けた1行と、直し方の1行を書く。
// 直し方のコマンドは水色にする。端末でないときは、印も字下げも付けない。
function adviseMismatch(context: Context): void {
  const { errStyle: style, io } = context;
  const lead = style.marked ? "  " : "";
  io.err(
    `${withMark(style, "attention", style.dim("CLI とサーバーのコミットが違います。食い違うと、操作が失敗することがあります。"))}\n`,
  );
  io.err(
    `${lead}${style.dim("そろえるには: ")}${style.cyan(`${COMMAND_NAME} update`)}${style.dim("（サービスのとき。ほかは git pull とサーバーの再起動。docs/reference/upgrading.md）")}\n`,
  );
}

async function run(_args: unknown, context: Context): Promise<void> {
  const local = await context.io.version();
  // サーバーの行と同じ決まりで書く。タグがあればタグとコミット、なければコミットだけ。
  // git を読めないときだけ、`package.json` の版を出す。その版は、リリースでは変わらないので、動いている版の正ではない。
  const own =
    lineOf(
      local.tag,
      local.commit === undefined ? undefined : shortCommit(local.commit),
    ) ?? local.version;
  // 見出しの幅は、決まっている。CLI の行は、サーバーを待たずに、先に書く。
  const row = (label: string, value: string) =>
    context.style.marked
      ? `${context.style.dim(padEnd(label, LABEL_WIDTH))}${GAP}${value}`
      : `${label} ${value}`;
  // 1行だけを出す `--version` では、ほかの道具と同じく、コマンドの名前を見出しにする。2行のときは、サーバーと区別する。
  println(context, row(context.mayCallServer ? "CLI" : COMMAND_NAME, own));
  const server = await readServerVersion(context);
  const line =
    server === undefined
      ? undefined
      : lineOf(
          server.tag,
          server.commit === undefined ? undefined : shortCommit(server.commit),
        );
  if (line !== undefined) println(context, row("サーバー", line));
  // 形の確かめは、短く切ったコミットも受けるので、長さが揃うとは限らない。短い方が、長い方の前方に当たるかで比べる。
  if (
    server !== undefined &&
    line !== undefined &&
    local.commit !== undefined &&
    server.commit !== undefined &&
    !server.commit.startsWith(local.commit) &&
    !local.commit.startsWith(server.commit)
  ) {
    adviseMismatch(context);
  }
}

export const versionCommand: CommandSpec = {
  name: "version",
  group: "その他",
  summary: "CLI とサーバーのバージョンとコミットを表示する",
  offline: true,
  timeouts: {
    read: SERVER_TIMEOUT_MS,
    write: SERVER_TIMEOUT_MS,
    slow: SERVER_TIMEOUT_MS,
  },
  positionals: [],
  options: {},
  examples: [
    [
      `${COMMAND_NAME} version`,
      "バージョンを表示する。サーバーに接続できなければ CLI の分だけ表示する",
    ],
    [
      `${COMMAND_NAME} --version`,
      "CLI のバージョンだけを表示する。サーバーは呼ばない。-V でも同じ",
    ],
  ],
  run,
};
