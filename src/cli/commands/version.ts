import type { CommandSpec } from "@/cli/command";
import { type Context, println } from "@/cli/context";

async function run(_args: unknown, context: Context): Promise<void> {
  const { version, commit } = await context.io.version();
  println(
    context,
    `afkctl ${version}${commit === undefined ? "" : ` (${commit})`}`,
  );
}

export const versionCommand: CommandSpec = {
  name: "version",
  group: "そのほか",
  summary: "afkctl の版と、チェックアウトのコミットを出す",
  offline: true,
  positionals: [],
  options: {},
  examples: [["afkctl version", "版を出す。--version と -V でも同じ"]],
  run,
};
