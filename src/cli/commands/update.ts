import {
  type CommandSpec,
  flagOption,
  type ParsedArgs,
  stringOption,
} from "@/cli/command";
import { sayOn } from "@/cli/commands/service";
import type { Context } from "@/cli/context";
import { usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";
import { updateService } from "@/cli/service/update";

// pid の形。先頭が 0 でない、10桁までの10進数。
const PID = /^[1-9]\d{0,9}$/;

// `--server-pid` を数にする。付いていなければ undefined。
function serverPidOf(args: ParsedArgs): number | undefined {
  const value = stringOption(args, "server-pid");
  if (value === undefined) return undefined;
  if (!PID.test(value)) {
    throw usageError(
      `--server-pid は正の整数で指定してください: ${excerpt(value)}`,
    );
  }
  return Number(value);
}

async function run(args: ParsedArgs, context: Context): Promise<void> {
  const check = flagOption(args, "check");
  const json = flagOption(args, "json");
  const serverPid = serverPidOf(args);
  if (json && !check) {
    throw usageError("--json は、--check と一緒に指定してください。");
  }
  if (serverPid !== undefined && !json) {
    throw usageError("--server-pid は、--json と一緒に指定してください。");
  }
  await updateService(
    { host: context.io.service, say: sayOn(context) },
    { check, now: flagOption(args, "now"), json, serverPid },
  );
}

export const updateCommand: CommandSpec = {
  name: "update",
  group: "ファクトリー",
  summary: "サービスを、最新のリリースに更新する（macOS）",
  offline: true,
  positionals: [],
  options: {
    check: {
      type: "boolean",
      description: "サービスとチェックアウトを変えず、版を比べるだけ",
    },
    now: {
      type: "boolean",
      description: "実行が進行中でも、止めて更新する",
    },
    json: {
      type: "boolean",
      description: "--check の結果を、JSON の1行で出す",
    },
    "server-pid": {
      type: "string",
      value: "pid",
      description: "--json: サーバーの pid でなければ確かめない",
    },
  },
  examples: [
    ["afkctl update --check", "動いている版と、最新のリリースを比べる"],
    ["afkctl update --check --json", "同じ結果を、JSON の1行で出す"],
    ["afkctl update", "最新のリリースに更新して、起こし直す"],
    ["afkctl update --now", "実行が進行中でも、止めて更新する"],
  ],
  run,
};
