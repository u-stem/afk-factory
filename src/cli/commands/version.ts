import type { CommandSpec } from "@/cli/command";
import { type Context, println } from "@/cli/context";
import { withMark } from "@/cli/lib/style";
import { parseServerVersion } from "@/cli/server-version";
import { formatPairs } from "@/cli/table";
import { shortCommit } from "@/shared/version-text";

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
    `${withMark(style, "attention", style.dim("afkctl とサーバーのコミットが違います。食い違うと、操作が失敗することがあります。"))}\n`,
  );
  io.err(
    `${lead}${style.dim("そろえるには: ")}${style.cyan("afkctl update")}${style.dim("（サービスのとき。ほかは docs/guide/upgrading.md）")}\n`,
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
  const server = await readServerVersion(context);
  const line =
    server === undefined
      ? undefined
      : lineOf(
          server.tag,
          server.commit === undefined ? undefined : shortCommit(server.commit),
        );
  // 端末では、2行の版の桁をそろえる。パイプとファイルには、見出しと版を空白1つでつなぐ。
  if (context.style.marked && line !== undefined) {
    for (const text of formatPairs([
      [{ text: "afkctl", paint: context.style.dim }, { text: own }],
      [{ text: "サーバー", paint: context.style.dim }, { text: line }],
    ])) {
      println(context, text);
    }
  } else {
    println(context, `afkctl ${own}`);
    if (line !== undefined) println(context, `サーバー ${line}`);
  }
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
  group: "そのほか",
  summary: "afkctl とサーバーの版とコミットを出す",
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
      "afkctl version",
      "版を出す。サーバーにつながらなくても、afkctl の版は出す",
    ],
    [
      "afkctl --version",
      "afkctl の版だけを出す。サーバーは呼ばない。-V でも同じ",
    ],
  ],
  run,
};
