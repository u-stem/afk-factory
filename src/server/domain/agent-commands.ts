import type { WorkLogLine } from "@/server/domain/work-log";

/** コマンドを動かす道具の名前。入力の `command` に、動かしたコマンドが入る。 */
const COMMAND_TOOL = "Bash";

// 道具の入力から、コマンドの文を読む。文字列でないか空なら undefined。
function commandOf(input: unknown): string | undefined {
  if (typeof input !== "object" || input === null) return undefined;
  const command: unknown = Reflect.get(input, "command");
  return typeof command === "string" && command.trim() !== ""
    ? command
    : undefined;
}

/**
 * 作業ログの素材から、エージェントが `Bash` で動かしたコマンドを、出た順に取り出す。
 *
 * サブエージェントの中で動かしたコマンドも含む。結果は読まない。動かしたか、拒まれたか、通ったかは、分けない。
 * ファイルはエージェントが書き足せるので(`docs/factory/agent.md` の「安全の境界」)、取り出した値は、動かした証拠ではない。
 *
 * @param lines ファイルの順に並べた素材。
 * @returns コマンドの文。同じものも、出た回数だけ並ぶ。
 */
export function agentCommands(
  lines: readonly WorkLogLine[],
): readonly string[] {
  return lines.flatMap((line) => {
    if (line.kind !== "tool_use" || line.name !== COMMAND_TOOL) return [];
    const command = commandOf(line.input);
    return command === undefined ? [] : [command];
  });
}
