import { z } from "zod";

import type { CommandSpec } from "@/cli/command";
import { advise, type Context, println } from "@/cli/context";
import { isCommit, isReleaseTag } from "@/cli/version";
import { shortCommit } from "@/shared/version-text";

// サーバーの版を待つ時間の上限(ミリ秒)。サーバーが起きていなくても、版の表示を待たせないため。
const SERVER_TIMEOUT_MS = 3000;

// サーバーが返した版。欄は、形が合うものだけを使う。
const ServerBody = z.object({
  version: z.object({ tag: z.unknown(), commit: z.unknown() }),
});

// 形の合う文字列だけを返す。サーバーの文字列は、そのまま端末に出さない。
function known(
  value: unknown,
  fits: (text: string) => boolean,
): string | undefined {
  return typeof value === "string" && fits(value) ? value : undefined;
}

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
    const body = ServerBody.safeParse(await context.api.getFactory());
    if (!body.success) return undefined;
    return {
      tag: known(body.data.version.tag, isReleaseTag),
      commit: known(body.data.version.commit, isCommit),
    };
  } catch {
    return undefined;
  }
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
  println(context, `afkctl ${own}`);
  const server = await readServerVersion(context);
  if (server === undefined) return;
  const line = lineOf(
    server.tag,
    server.commit === undefined ? undefined : shortCommit(server.commit),
  );
  if (line === undefined) return;
  println(context, `サーバー ${line}`);
  // 形の確かめは、短く切ったコミットも受けるので、長さが揃うとは限らない。短い方が、長い方の前方に当たるかで比べる。
  if (
    local.commit !== undefined &&
    server.commit !== undefined &&
    !server.commit.startsWith(local.commit) &&
    !local.commit.startsWith(server.commit)
  ) {
    advise(
      context,
      "afkctl とサーバーのコミットが違います。食い違うと、操作が失敗することがあります（docs/guide/upgrading.md）。",
    );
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
