import { hintText } from "@/cli/lib/message";
import { type MarkKind, type Style } from "@/cli/lib/style";
import { padEnd, wrapText } from "@/cli/lib/text";

/**
 * セットアップの1つの確かめの結果の状態。
 *
 * - `done`: 今回、変えて、整えた
 * - `ok`: すでに整っていた
 * - `needs`: 利用者の手が要る(`--check` では、変えれば整うものも含む)
 * - `unconfirmed`: 変えたが、整ったと確かめきれていない。手が要る項目には数えない
 * - `skipped`: この環境では対象でない
 */
const OUTCOME_STATES = [
  "done",
  "ok",
  "needs",
  "unconfirmed",
  "skipped",
] as const;

type OutcomeState = (typeof OUTCOME_STATES)[number];

/**
 * 結果の下に添える1行。
 *
 * - 文字列: 地の文。端末では薄く書く
 * - `command`: 利用者が打つコマンド。端末では水色にする
 * - `label` と `path`: 場所。端末では、パスを `~/…` に短くする
 */
export type NextLine =
  | string
  | { readonly command: string }
  | { readonly label: string; readonly path: string };

/** セットアップの1つの確かめの結果。 */
export type Outcome = {
  readonly state: OutcomeState;
  /** 項目の名前。 */
  readonly label: string;
  /** 状態を伝える短い文。句点は付けない。 */
  readonly text: string;
  /** 文に添える値(場所や URL)。端末では薄く書く。 */
  readonly sub?: string;
  /** 次の手や、補足の行。1行が1つの事柄である。 */
  readonly next?: readonly NextLine[];
};

/** 質問と、質問の前の説明を書く先。書く前に、回っている行を消す。 */
export type Prompter = {
  /** 質問の前の説明など、結果ではない途中の1行を書く。字下げは、呼び出し側が付ける。 */
  readonly line: (text: string) => void;
  /** 質問を、改行なしで書く。字下げは、呼び出し側が付ける。 */
  readonly ask: (text: string) => void;
};

const LABELS: Readonly<Record<OutcomeState, string>> = {
  done: "完了",
  ok: "済み",
  needs: "要対応",
  unconfirmed: "要確認",
  skipped: "省略",
};

// 端末の印。
const MARKS: Readonly<Record<OutcomeState, MarkKind>> = {
  done: "done",
  ok: "done",
  needs: "attention",
  unconfirmed: "attention",
  skipped: "idle",
};

// 行の頭の字下げ。印が、この桁に入る。
const INDENT = "  ";

// 項目の名前を置く幅。全角を2桁と数える。
const NAME_WIDTH = 12;

// 端末で、下の行を置く桁。印と空白の2桁と、項目の名前の幅の分、字下げする。
const BODY_INDENT = INDENT.length + 2 + NAME_WIDTH;

// 端末でないときの、下の行の字下げ。
const PIPE_BODY_INDENT = 6;

// 端末でないときの、状態の札の幅。`[要対応]` が一番広い。
const PIPE_LABEL_WIDTH = 8;

/** 結果を書くときの、装飾と幅と、パスの見せ方。 */
export type OutcomeEnv = {
  readonly style: Style;
  /** 収める桁数。分からなければ undefined(折らない)。 */
  readonly width: number | undefined;
  /** パスを、端末に見せる形にする。 */
  readonly place: (path: string) => string;
};

// 下の1行を、端末に出す行にする。地の文は、幅に収まるよう折って、薄く書く。コマンドは、折らず、水色にする。
function bodyLines(line: NextLine, env: OutcomeEnv): string[] {
  const { style } = env;
  const pad = " ".repeat(BODY_INDENT);
  if (typeof line === "string") {
    // 句読点は、行の頭に置かず、前の行の終わりに置く。その分(2桁)の余裕を見る。
    const room =
      env.width === undefined ? 1 : Math.max(1, env.width - BODY_INDENT - 2);
    const pieces =
      env.width === undefined
        ? [line]
        : wrapText(line, room, { hangPunctuation: true });
    return pieces.map((piece) => `${pad}${hintText(style, piece)}`);
  }
  if ("command" in line) return [`${pad}${style.cyan(line.command)}`];
  return [`${pad}${hintText(style, `${line.label}: ${env.place(line.path)}`)}`];
}

// 下の1行を、端末でないときに出す行にする。印も色も付けない。
function pipeLine(line: NextLine): string {
  const pad = " ".repeat(PIPE_BODY_INDENT);
  if (typeof line === "string") return `${pad}${line}`;
  if ("command" in line) return `${pad}${line.command}`;
  return `${pad}${line.label}: ${line.path}`;
}

/**
 * 結果を、書く行にする。
 *
 * 1行目に項目の名前と状態の文を、続く行に次の手や補足を並べる。
 * 端末では、状態を印で、下の行を項目の文に揃えて書く。
 * 端末でなければ、印の代わりに、行の頭に `[済み]` などの札を付ける。
 *
 * @param outcome 結果。
 * @param env 装飾と、幅と、パスの見せ方。
 */
export function outcomeLines(outcome: Outcome, env: OutcomeEnv): string[] {
  const { style } = env;
  const name = padEnd(outcome.label, NAME_WIDTH);
  const next = outcome.next ?? [];
  if (!style.marked) {
    const sub = outcome.sub === undefined ? "" : `  ${outcome.sub}`;
    const label = padEnd(`[${LABELS[outcome.state]}]`, PIPE_LABEL_WIDTH);
    return [
      `${INDENT}${label} ${name}${outcome.text}${sub}`,
      ...next.map(pipeLine),
    ];
  }
  const sub =
    outcome.sub === undefined ? "" : `  ${style.dim(env.place(outcome.sub))}`;
  return [
    `${INDENT}${style.mark(MARKS[outcome.state])} ${name}${outcome.text}${sub}`,
    ...next.flatMap((line) => bodyLines(line, env)),
  ];
}
