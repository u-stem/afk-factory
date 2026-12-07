import { type CommandSpec, type ParsedArgs, takeOne } from "@/cli/command";
import { renderCompletion, type Shell, SHELLS } from "@/cli/completion";
import { type Context, println } from "@/cli/context";
import { usageError } from "@/cli/errors";
import { excerpt } from "@/cli/lib/text";

function isShell(text: string): text is Shell {
  return SHELLS.some((shell) => shell === text);
}

/**
 * シェルの補完のスクリプトを出すコマンドを作る。
 *
 * スクリプトは、コマンドの定義から作るので、全コマンドの一覧が要る。
 * 一覧がこのコマンドを含むので、一覧は、呼ぶときに引く関数で受ける。
 *
 * @param commands 全コマンドの一覧を返す関数。
 */
export function createCompletionCommand(
  commands: () => readonly CommandSpec[],
): CommandSpec {
  const spec: CommandSpec = {
    name: "completion",
    group: "そのほか",
    summary: "シェルの補完のスクリプトを出す（zsh、bash、fish）",
    offline: true,
    positionals: [
      {
        name: "シェル",
        candidates: SHELLS.map((shell) => ({
          value: shell,
          note: `${shell} の補完のスクリプト`,
        })),
      },
    ],
    options: {},
    examples: [
      [
        "afkctl completion zsh > ~/.zfunc/_afkctl",
        "zsh の補完を、置き場に書く",
      ],
      ['eval "$(afkctl completion bash)"', "bash の補完を、今のシェルに入れる"],
      [
        "afkctl completion fish > ~/.config/fish/completions/afkctl.fish",
        "fish の補完を、置き場に書く",
      ],
    ],
    async run(args: ParsedArgs, context: Context) {
      const text = takeOne(spec, args.positionals);
      if (!isShell(text)) {
        throw usageError(
          `シェルを読めません: ${excerpt(text)}`,
          `次のどれかにしてください: ${SHELLS.join("、")}`,
        );
      }
      for (const line of renderCompletion(text, commands())) {
        println(context, line);
      }
    },
  };
  return spec;
}
