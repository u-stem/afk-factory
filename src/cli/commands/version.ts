import type { CommandSpec } from "@/cli/command";
import { advise, type Context, println } from "@/cli/context";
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

// サーバーの版。つなげなかったとき、使えない接続先のとき、版が分からないときは undefined。
// 版の表示は、サーバーがなくても成功させる。失敗は、どれも「分からない」として扱う。
async function readServerVersion(context: Context) {
  if (!context.serverUrlUsable) return undefined;
  try {
    return (await context.api.getFactory()).version;
  } catch {
    return undefined;
  }
}

async function run(_args: unknown, context: Context): Promise<void> {
  const local = await context.io.version();
  const own = lineOf(local.tag ?? local.version, local.commit);
  println(context, `afkctl ${own}`);
  const server = await readServerVersion(context);
  if (server === undefined) return;
  const commit =
    server.commit === null ? undefined : shortCommit(server.commit);
  const line = lineOf(server.tag ?? undefined, commit);
  if (line === undefined) return;
  println(context, `サーバー ${line}`);
  // `afkctl` の短いコミットは、`git` が決めた長さなので、サーバーの長いコミットの前方と比べる。
  if (
    local.commit !== undefined &&
    server.commit !== null &&
    !server.commit.startsWith(local.commit)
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
      "版を出す。サーバーにつながらなくても出す。--version と -V でも同じ",
    ],
  ],
  run,
};
