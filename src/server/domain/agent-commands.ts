import type { LaunchLabel, WorkLogLine } from "@/server/domain/work-log";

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
 * `Bash` の呼び出しの結果。`failed` は道具がエラーを返したこと、`passed` はエラーがなかったこと、`unknown` は結果の行がないこと。
 *
 * 終了コードは読まない。パイプで終了コードが隠れたコマンドは、失敗しても `passed` になる。
 */
export type CommandOutcome = "passed" | "failed" | "unknown";

/** 動かしたコマンドと、その呼び出しの結果。 */
export type CommandRun = {
  readonly command: string;
  readonly outcome: CommandOutcome;
};

// 結果の行の有無と中身から、呼び出しの結果を決める。
function outcomeOf(error: boolean | undefined): CommandOutcome {
  if (error === undefined) return "unknown";
  return error ? "failed" : "passed";
}

/**
 * 作業ログの素材から、エージェントが `Bash` で動かしたコマンドを、結果と一緒に、出た順に取り出す。
 *
 * サブエージェントの中で動かしたコマンドも含む。動かしたか、拒まれたかは、分けない。
 * 結果は、呼び出しの ID で結ぶ。結果の行がない呼び出し(結果を待つ前に起動が止まったもの)は `unknown` である。
 * ファイルはエージェントが書き足せるので(`docs/factory/agent.md` の「安全の境界」)、取り出した値は、動かした証拠ではない。
 *
 * @param lines ファイルの順に並べた素材。
 * @returns コマンドの文と結果。同じものも、出た回数だけ並ぶ。
 */
export function agentCommandRuns(
  lines: readonly WorkLogLine[],
): readonly CommandRun[] {
  const errors = new Map<string, boolean>();
  for (const line of lines) {
    if (line.kind === "tool_result") errors.set(line.id, line.error);
  }
  return lines.flatMap((line): readonly CommandRun[] => {
    if (line.kind !== "tool_use" || line.name !== COMMAND_TOOL) return [];
    const command = commandOf(line.input);
    return command === undefined
      ? []
      : [{ command, outcome: outcomeOf(errors.get(line.id)) }];
  });
}

/**
 * 決まった名前の起動の間に、エージェントが `Bash` でコマンドを動かした記録があるかを答える。
 *
 * 起動は、ファクトリーが書いた印で区切る。一時停止と再開で起動が分かれても、同じ名前の起動をすべて見る。
 * 結果の行がない呼び出しは、動かしたと言えないので、数えない。
 * ログの先頭を読まなかったとき(`headCut`)、最初の印より前は、どの起動か分からない。読む起動の呼び出しを数えないよう、次のようにする。
 * - claude の読む起動は、`Bash` を断られてエラーになる。エラーのなかった呼び出しだけを数える
 * - codex の読む起動は、シェルでファイルを読むので、`Bash` が成功する(`readsByCommand`)。見分けられないので、1つも数えない
 * レビューの実行の作業ログだけに使う。
 *
 * @param source 実行の作業ログの素材と、先頭を読まなかったかと、読む起動もコマンドを動かすか。
 * @param label 見る起動の名前。
 */
export function ranCommandDuring(
  source: {
    readonly lines: readonly WorkLogLine[];
    readonly headCut: boolean;
    readonly readsByCommand: boolean;
  },
  label: LaunchLabel,
): boolean {
  const { lines, headCut, readsByCommand } = source;
  const isMarker = (line: WorkLogLine) => line.kind === "launch" && line.marked;
  const first = lines.findIndex(isMarker);
  const head = first === -1 ? lines : lines.slice(0, first);
  if (
    headCut &&
    !readsByCommand &&
    agentCommandRuns(head).some(({ outcome }) => outcome === "passed")
  ) {
    return true;
  }
  let inside = false;
  const during = lines.filter((line) => {
    if (line.kind === "launch" && line.marked) inside = line.label === label;
    return inside;
  });
  return agentCommandRuns(during).some(({ outcome }) => outcome !== "unknown");
}

/** 動かしたコマンドの、文字数の合計の上限。同じコマンドは1回だけ数える。超えたら、集めきれない。 */
const CHARS_MAX = 1_000_000;

/** コマンド1つの、数える長さの上限(文字数)。これより後ろは読まない。 */
const COMMAND_LENGTH_MAX = 10_000;

/**
 * 作業ログから集めた、動かしたコマンド1つ。同じコマンドは1つにまとめる。
 *
 * `outcome` は、最後に動かしたときの結果。`current` は、最後に動かしたのが、今の実行か(`add` に渡した値)。
 */
export type LoggedCommand = {
  readonly command: string;
  readonly count: number;
  readonly outcome: CommandOutcome;
  readonly current: boolean;
};

/** 実行ごとの作業ログから、動かしたコマンドを集める入れ物。 */
export type CommandLog = {
  /**
   * 1つの実行の作業ログの素材から、コマンドを足す。
   *
   * 同じコマンドは1つにまとめ、回数を数え、最後の結果に置き換える。1つのコマンドは、先頭から10,000文字までを数える。
   *
   * @param lines 実行の作業ログの素材。
   * @param current この実行が、今の実行か。
   * @returns 集めたコマンドの文字数の合計が、上限(100万文字)を超えたら false。それまでに足した分は残る。
   */
  add(lines: readonly WorkLogLine[], current: boolean): boolean;
  /** 集めたコマンド。最後に動かした順で、新しいものが後ろ。 */
  commands(): readonly LoggedCommand[];
};

/**
 * 動かしたコマンドを集める、空の入れ物を作る。
 *
 * 実行ごとに、古い実行から順に `add` で足す。1つずつ足すので、全部の作業ログを同時に持たなくてよい。
 */
export function createCommandLog(): CommandLog {
  const collected = new Map<string, LoggedCommand>();
  let chars = 0;
  return {
    add(lines, current) {
      for (const ran of agentCommandRuns(lines)) {
        const command = ran.command.slice(0, COMMAND_LENGTH_MAX);
        const before = collected.get(command);
        if (before === undefined) {
          chars += command.length;
          if (chars > CHARS_MAX) return false;
        }
        // 後ろに回して、最後に動かした順を保つ。
        collected.delete(command);
        collected.set(command, {
          command,
          count: (before?.count ?? 0) + 1,
          outcome: ran.outcome,
          current,
        });
      }
      return true;
    },
    commands: () => [...collected.values()],
  };
}
