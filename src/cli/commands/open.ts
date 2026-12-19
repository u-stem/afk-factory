import { type CommandSpec, type ParsedArgs, takeOptional } from "@/cli/command";
import { type Context, printSuccess } from "@/cli/context";
import { failure } from "@/cli/errors";
import type { OpenResult } from "@/cli/opener";
import { createItemResolver, nameOf } from "@/cli/resolve";
import { screenUrl } from "@/cli/screen-url";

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

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const ref = takeOptional(openCommand, args.positionals);
  const item =
    ref === undefined
      ? undefined
      : await createItemResolver(context.api).resolve(ref);
  const url = screenUrl(context.baseUrl, item?.id);
  const result = await context.io.openUrl(url);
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
  summary: "作業項目の画面をブラウザで開く",
  positionals: [{ name: "項目", optional: true, candidates: "item" }],
  options: {},
  examples: [
    ["afkctl open 16", "項目の画面を既定のブラウザで開く"],
    ["afkctl open", "画面の入口を開く"],
  ],
  run,
};
