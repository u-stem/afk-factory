import {
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  takeOptional,
} from "@/cli/command";
import { advise, type Context, println, printSuccess } from "@/cli/context";
import { CliError, failure } from "@/cli/errors";
import type { OpenResult } from "@/cli/opener";
import { createItemResolver, nameOf } from "@/cli/resolve";
import { screenUrl } from "@/cli/screen-url";
import { COMMAND_NAME } from "@/shared/app-name";
import { signInScreenUrl } from "@/shared/sign-in-url";

// 開けなかった理由。次の手は、URL を自分で開くことである。
function openFailure(result: Exclude<OpenResult, { kind: "ok" }>, url: string) {
  const hint = `この URL をブラウザで開いてください: ${url}`;
  switch (result.kind) {
    case "unsupported":
      return failure(
        `この OS（${result.platform}）ではブラウザを開けません。`,
        hint,
      );
    case "missing":
      return failure(
        `ブラウザを開く ${result.command} が見つかりません。`,
        hint,
      );
    case "failed":
      return failure(`${result.command} が失敗しました。`, hint);
  }
}

// 開いた画面が、そのまま使えるように、サインインの番号を添える。作れなければ、理由と `instead` を伝えて、URL だけを返す。
// サインイン済みのブラウザは、番号がなくても、そのまま表示するため。
async function signedInUrl(
  context: Context,
  url: string,
  instead: string,
): Promise<string> {
  try {
    return signInScreenUrl(url, await context.api.createSignInCode());
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    // 1行目は理由、続きの行は次の手である。
    const reason = `サインインの番号を作れなかったので、${instead}。${error.message}`;
    advise(context, [reason, error.hint].join("\n"));
    return url;
  }
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOptional(openCommand, args.positionals);
  const item =
    ref === undefined
      ? undefined
      : await createItemResolver(context.api).resolve(ref);
  const url = screenUrl(context.baseUrl, item?.id);
  if (flagOption(args, "no-browser")) {
    println(
      context,
      await signedInUrl(context, url, "番号のない URL を表示します"),
    );
    return;
  }
  // 開けなかったときに見せる URL には、番号を入れない。端末の記録に残るため。
  const result = await context.io.openUrl(
    await signedInUrl(context, url, "URL だけを開きます"),
  );
  if (result.kind !== "ok") throw openFailure(result, url);
  printSuccess(
    context,
    item === undefined
      ? "画面をブラウザで開きました。"
      : `${nameOf(item)}の画面をブラウザで開きました。`,
  );
}

export const openCommand: CommandSpec = {
  name: "open",
  group: "見る",
  summary: "タスクの画面をブラウザで開く",
  positionals: [{ name: "タスク", optional: true, candidates: "item" }],
  options: {
    "no-browser": {
      type: "boolean",
      description: "開かずに、サインインの番号を添えた URL を表示する",
    },
  },
  examples: [
    [`${COMMAND_NAME} open 16`, "タスクの画面を既定のブラウザで開く"],
    [`${COMMAND_NAME} open`, "画面の入口を開く"],
    [
      `${COMMAND_NAME} open --no-browser`,
      "ほかのブラウザで開く URL を表示する",
    ],
  ],
  run,
};
