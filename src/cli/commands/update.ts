import { type CommandSpec, flagOption, type ParsedArgs } from "@/cli/command";
import { sayOn } from "@/cli/commands/service";
import type { Context } from "@/cli/context";
import { updateService } from "@/cli/service/update";

async function run(args: ParsedArgs, context: Context): Promise<void> {
  await updateService(
    { host: context.io.service, say: sayOn(context) },
    { check: flagOption(args, "check"), now: flagOption(args, "now") },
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
  },
  examples: [
    ["afkctl update --check", "動いている版と、最新のリリースを比べる"],
    ["afkctl update", "最新のリリースに更新して、起こし直す"],
    ["afkctl update --now", "実行が進行中でも、止めて更新する"],
  ],
  run,
};
