import type { RenderEnv } from "@/cli/context";
import type { Safe } from "@/cli/lib/safe";
import { type MarkKind, withMark } from "@/cli/lib/style";
import { displayWidth, toOneLine } from "@/cli/lib/text";
import { wrapText } from "@/cli/lib/wrap";
import { parseServerVersion } from "@/cli/server-version";
import type { Factory } from "@/shared/api-types";
import { APP_NAME } from "@/shared/app-name";
import { attentionItem, attentionText } from "@/shared/attention-text";
import { codexLoginSentence } from "@/shared/codex-login-text";
import { HOLD_TEXT, idleStatus } from "@/shared/idle-status";
import { loginSentence, loginState } from "@/shared/login";
import { isDecisionPauseReason } from "@/shared/run-failure-text";
import { serverVersionText } from "@/shared/version-text";
import { workItemRef } from "@/shared/work-item-ref";
import { autoRunOffNoteOf, sectionFactory } from "@/shared/work-item-sections";

// 状態の行の字下げ。印があるときは、印がこの桁に入る。
const INDENT = "  ";

// 状態の行の文字の字下げ。出番の文と、件数の行もここから書く。印の幅(印と空白の2桁)の分、状態の行の文字より右に置く。
const BODY_INDENT = "    ";

const RUNNING_TEXT = "動いています";

const IDLE_TEXT = "休んでいます";

// 自動進行が入っていて、着手の確かめが「着手できるものがない」で終わっているときの理由。画面は、この理由を出さない。
const NOTHING_TO_START_TEXT = "着手できるタスクはありません";

// 見出しと値の間の空白。
const LABEL_GAP = "  ";

// 件数の行。値は、行を出すときに決める。
type Row = {
  readonly label: string;
  readonly value: string;
  /** 手が要る、失敗している行には印を付ける。ふだんの行は付けない。 */
  readonly mark?: MarkKind;
  /** 値の下に、利用者が打つコマンドを添える。 */
  readonly command?: string;
};

// 1行の文字を、幅を超えるときだけ、次の行に折る。幅が決まっていなければ(パイプやファイル)折らない。
function wrapped(text: string, room: number | undefined): string[] {
  return room === undefined ? [text] : wrapText(text, Math.max(1, room));
}

// 状態の行。動いているか、休んでいるかを書く。理由は、薄く後ろに添える。入りきらなければ、次の行に折って書く。
function stateLines(
  factory: Safe<Factory>,
  env: RenderEnv,
  reason: string | undefined,
): string[] {
  const { style } = env;
  const head = `${INDENT}${withMark(
    style,
    factory.running ? "running" : "idle",
    style.bold(factory.running ? RUNNING_TEXT : IDLE_TEXT),
  )}`;
  if (reason === undefined) return [head];
  const text = toOneLine(reason);
  const inline = displayWidth(head) + LABEL_GAP.length + displayWidth(text);
  if (env.width === undefined || inline <= env.width) {
    return [`${head}${LABEL_GAP}${style.dim(text)}`];
  }
  return [
    head,
    ...wrapped(text, env.width - BODY_INDENT.length).map(
      (line) => `${BODY_INDENT}${style.dim(line)}`,
    ),
  ];
}

// 着手しなかった理由。止めているときは、画面の知らせと同じ文を書く。止めている間は、ほかの理由を確かめない。
// 人の出番にも入っている理由は、人の出番だけに書く。
// 動いていない間だけ、次の2つを書く。どちらも、動いている間は、伝えることがない。
// - 自動進行が切れているときは、一覧の着手待ちと同じ文で、着手されないこと
// - 着手の確かめが、着手できるタスクがないと答えたとき
function reasonOf(factory: Safe<Factory>, env: RenderEnv): string | undefined {
  if (factory.hold !== null) return HOLD_TEXT;
  const listed = factory.attention.some(
    (attention) => attention.key === `idle:${factory.idleReason}`,
  );
  if (listed) return undefined;
  const idle = idleStatus(factory, env.now, env.timeZone)?.text;
  if (idle !== undefined || factory.running) return idle;
  if (!factory.settings.autoRun) {
    return autoRunOffNoteOf(sectionFactory(factory));
  }
  return factory.idleReason === "nothing_to_start"
    ? NOTHING_TO_START_TEXT
    : undefined;
}

// 本文がタスクの名前のときだけ、名前の前に添えるタスクの番号(`AFK-84 `)。`afktory show` に渡せるようにするため。
// 添えるかは、`afktory wait` と同じく `attentionItem` で決める。
function numberPrefix(attention: Safe<Factory>["attention"][number]): string {
  const item = attentionItem(attention);
  return item === undefined ? "" : `${workItemRef(item.number)} `;
}

// 本文の1行。番号の後ろに続く文は、折っても、番号の後ろに揃える。
function bodyLines(
  prefix: string,
  text: string,
  room: number | undefined,
): string[] {
  const hang = " ".repeat(displayWidth(prefix));
  return wrapped(
    text,
    room === undefined ? undefined : room - displayWidth(prefix),
  ).map((line, index) => `${index === 0 ? prefix : hang}${line}`);
}

// 人の出番を、同じ題ごとにまとめる。題は1度だけ書き、本文を1件ずつ並べる。
// 組は、最初の1件が現れた順に並べ、組の中は、現れた順のままにする。
// 同じ組の中に、同じ本文の行が2つ並ぶときは、1つだけ書く(タスクを指さない本文は、題と同じく、同じ文になる)。
function attentionGroups(
  attention: Safe<Factory>["attention"],
  env: RenderEnv,
  room: number | undefined,
): { readonly title: string; readonly bodies: readonly string[][] }[] {
  const groups = new Map<string, Map<string, string[]>>();
  for (const entry of attention) {
    const { title, body } = attentionText(entry, env.now, env.timeZone);
    const key = toOneLine(title);
    const lines = bodyLines(numberPrefix(entry), toOneLine(body), room);
    const bodies = groups.get(key) ?? new Map<string, string[]>();
    bodies.set(lines.join("\n"), lines);
    groups.set(key, bodies);
  }
  return [...groups].map(([title, bodies]) => ({
    title,
    bodies: [...bodies.values()],
  }));
}

// 人の出番。題ごとに空行で区切って並べる。件数は、まとめる前の件数である。
function attentionLines(factory: Safe<Factory>, env: RenderEnv): string[] {
  const { style } = env;
  const room =
    env.width === undefined ? undefined : env.width - BODY_INDENT.length;
  const heading = `対応が必要なもの: ${factory.attention.length}件`;
  const lines = [
    `${INDENT}${withMark(style, "attention", style.bold(heading))}`,
  ];
  for (const group of attentionGroups(factory.attention, env, room)) {
    lines.push(
      "",
      ...wrapped(group.title, room).map((line) => `${BODY_INDENT}${line}`),
      ...group.bodies.flat().map((line) => `${BODY_INDENT}${style.dim(line)}`),
    );
  }
  return lines;
}

// ログインの行の印。切れているか、ログインしていなければ失敗、期限が近ければ手が要る。ふだんは付けない。
function loginMark(
  factory: Safe<Factory>,
  env: RenderEnv,
): MarkKind | undefined {
  switch (loginState(factory.login, env.now.getTime())) {
    case "logged_out":
    case "expired":
      return "failed";
    case "expiring":
      return "attention";
    case "logged_in":
      return undefined;
  }
}

// 人の出番の一覧が、すでに1件ずつ書いている件数。件数の行は、一覧と同じことを2度言わないために、これで足りるかを見る。
function listedCounts(factory: Safe<Factory>) {
  const entries = factory.attention;
  const stops = entries.filter((entry) => entry.kind === "decision_needed");
  const confirmations = stops.filter((entry) =>
    isDecisionPauseReason(entry.reason),
  );
  return {
    input: entries.filter((entry) => entry.kind === "input_needed").length,
    confirmations: confirmations.length,
    // ファクトリーが自分では再開しなかった一時停止。
    cutOff: stops.length - confirmations.length,
    gate: entries.filter(
      (entry) =>
        entry.kind === "decision_needed" &&
        (entry.reason === "requirements_review" ||
          entry.reason === "design_review"),
    ).length,
  };
}

// 件数の行。0件は書かない。人の出番の一覧が全部を書いている件数も書かない。
// 一時停止は、確認待ちと呼ぶもの(人の判断を待つ一時停止)を除いて数える。人の出番の一覧が、1件ずつ書いている。
// 承認した後から続きが始まるまでの短い間は、一覧に載らないので、一時停止に数える。
function countRows(factory: Safe<Factory>): Row[] {
  const listed = listedCounts(factory);
  // 人の確認や入力を待つ件数には、手が要ることを示す印を付ける。一覧の同じ区切りと同じである。一時停止には付けない。
  const counts: readonly (readonly [
    string,
    number,
    number,
    MarkKind | undefined,
  ])[] = [
    ["PR の確認待ち", factory.inReviewCount, 0, "attention"],
    ["入力待ち", factory.awaitingInputCount, listed.input, "attention"],
    ["要件と設計の確認待ち", factory.gateReviewCount, listed.gate, "attention"],
    [
      "一時停止",
      factory.pausedCount - listed.confirmations,
      listed.cutOff,
      undefined,
    ],
  ];
  return counts.flatMap(([label, count, named, mark]) =>
    count <= named
      ? []
      : [
          {
            label,
            value: `${count}件`,
            ...(mark === undefined ? {} : { mark }),
          },
        ],
  );
}

// codex のログインの行。codex のモデルを選んでいないか、この欄を持たない古いサーバーなら、出さない。
function codexLoginRows(login: Safe<Factory>["codexLogin"] | undefined): Row[] {
  if (login === null || login === undefined) return [];
  const row = {
    label: "Codex のログイン",
    value: codexLoginSentence(login.state),
  };
  if (login.state === "logged_in") return [row];
  return [
    login.state === "logged_out"
      ? { ...row, mark: "failed", command: toOneLine(login.command) }
      : { ...row, mark: "failed" },
  ];
}

function rows(factory: Safe<Factory>, env: RenderEnv): Row[] {
  const mark = loginMark(factory, env);
  return [
    { label: "自動進行", value: factory.settings.autoRun ? "有効" : "無効" },
    {
      label: "ログイン",
      value: loginSentence(factory.login, env.now, env.timeZone),
      ...(mark === undefined
        ? {}
        : { mark, command: toOneLine(factory.login.command) }),
    },
    ...codexLoginRows(factory.codexLogin),
    ...countRows(factory),
  ];
}

// 見出しを薄くして、値と並べる。手が要る行は、印を、状態の行の印と同じ桁に置く。端末でなければ、印の桁は空白にする。
function rowLines(rowList: readonly Row[], env: RenderEnv): string[] {
  const { style } = env;
  const labelWidth = Math.max(...rowList.map((row) => displayWidth(row.label)));
  const valueColumn = BODY_INDENT.length + labelWidth + LABEL_GAP.length;
  return rowList.flatMap((row) => {
    const lead =
      row.mark !== undefined && style.marked
        ? `${INDENT}${style.mark(row.mark)} `
        : BODY_INDENT;
    // 値が幅に収まらなければ、値の桁から、次の行に折る。
    const parts = wrapped(
      row.value,
      env.width === undefined ? undefined : env.width - valueColumn,
    );
    const first = parts.slice(0, 1).join("");
    const rest = parts.slice(1);
    const lines = [
      `${lead}${style.dim(row.label)}${" ".repeat(labelWidth - displayWidth(row.label))}${LABEL_GAP}${first}`,
      ...rest.map((line) => `${" ".repeat(valueColumn)}${line}`),
    ];
    if (row.command !== undefined) {
      // コマンドは、切らず、折らない。コピーして使えるようにするため。値の桁ではなく、本文の字下げに置いて、幅を超えにくくする。
      lines.push(`${BODY_INDENT}${style.cyan(row.command)}`);
    }
    return lines;
  });
}

/**
 * ファクトリーの状態を、読む形にする。
 *
 * 1行目は名前と版、次に、動いているか休んでいるかと、その理由を書く。
 * 人の出番(ブラウザの通知と同じ文)があれば、状態の行の下に、1件ずつ並べる。
 * そのあとに、自動進行の入切、ログイン、0件でない件数を、薄い見出しで並べる。
 * 着手しなかった理由が人の出番にも入っているときは、人の出番だけに書く。
 * 件数は、人の出番の一覧が1件ずつ書いているものは、書かない(一覧が全部を書いていなければ、件数を書く)。
 * 人の出番の題と文には、タスクのタイトルが入る。サーバーの値は、洗った型(`Safe`)でだけ受ける。
 *
 * @param factory ファクトリーの状態。
 * @param env 端末の状態と時刻。
 * @returns 出力する行。
 */
export function renderStatus(factory: Safe<Factory>, env: RenderEnv): string[] {
  const { style } = env;
  // 版を知らせない古いサーバーでは、名前だけを出す。
  const server = parseServerVersion(factory);
  const version =
    server === undefined
      ? null
      : serverVersionText({
          tag: server.tag ?? null,
          commit: server.commit ?? null,
        });
  const lines = [
    `${INDENT}${style.bold(APP_NAME)}${version === null ? "" : `${LABEL_GAP}${style.dim(version)}`}`,
    "",
    ...stateLines(factory, env, reasonOf(factory, env)),
  ];
  if (factory.attention.length > 0) lines.push(...attentionLines(factory, env));
  lines.push("", ...rowLines(rows(factory, env), env));
  return lines;
}
