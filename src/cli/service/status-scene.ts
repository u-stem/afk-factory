import { valueAt } from "@/cli/lib/array";
import { commandText } from "@/cli/lib/message";
import { type MarkKind, type Style, withMark } from "@/cli/lib/style";
import { toOneLine } from "@/cli/lib/text";
import { wrapText } from "@/cli/lib/wrap";
import {
  lastExitText,
  orUnknown,
  serverText,
  type StatusReport,
  UNKNOWN,
} from "@/cli/service/service";
import { updateRow } from "@/cli/service/update-status";
import { formatPairs } from "@/cli/table";

// 場面の字下げ。印が、この桁に入る。
const INDENT = "  ";

// 結論の文字より右、補足の文と表を置く字下げ。印の幅(印と空白の2桁)の分、結論の文字に揃える。
const BODY_INDENT = "    ";

/** 端末に出すときの、装飾と幅。 */
type SceneEnv = {
  readonly style: Style;
  /** 収める桁数。分からなければ undefined(折らない)。 */
  readonly width: number | undefined;
  /** パスを、端末に見せる形にする。 */
  readonly place: (path: string) => string;
};

type Conclusion = {
  readonly kind: MarkKind;
  readonly text: string;
  /** 結論の後ろに、薄く添える値。 */
  readonly sub: string | undefined;
};

// 動いているときに添える、版と pid と画面の URL。分かったものだけを、点で区切る。
function runningSub(report: StatusReport): string {
  const parts = [
    serverText(report),
    report.pid === null ? undefined : `pid ${report.pid}`,
    report.locations === null
      ? undefined
      : `http://127.0.0.1:${report.locations.port}`,
  ];
  return parts.filter((part) => part !== undefined).join(" · ");
}

// 1行目の結論。止まっているときは、読み込まれているか(失敗し続けているかもしれない)と、外してあるか(止めたまま)で分ける。
function conclusionOf(report: StatusReport): Conclusion {
  if (!report.installed) {
    return report.loaded === true
      ? {
          kind: "attention",
          text: "入っていません",
          sub: "ただし、launchd には読み込まれています",
        }
      : { kind: "idle", text: "入っていません", sub: undefined };
  }
  if (report.running === true) {
    return {
      kind: "done",
      text: "動いています",
      sub: runningSub(report) || undefined,
    };
  }
  if (report.running === false) {
    return report.loaded === true
      ? { kind: "failed", text: "止まっています", sub: "読み込み済み" }
      : { kind: "idle", text: "止まっています", sub: undefined };
  }
  return {
    kind: "attention",
    text: `動いているかは${UNKNOWN}です`,
    sub: undefined,
  };
}

// 結論の下に並べる、場所と状態の表。URL を結論に書いていないとき(動いていないとき)は、ポートも並べる。
function rowsOf(
  report: StatusReport,
  place: (path: string) => string,
): [string, string | undefined][] {
  const shown = (path: string | null) =>
    path === null ? UNKNOWN : place(toOneLine(path));
  const rows: [string, string | undefined][] = [];
  if (report.installed || report.loaded === true) {
    rows.push(["定義", place(toOneLine(report.definition))]);
    if (report.running === false) {
      rows.push(["最後の終了", lastExitText(report.lastExit)]);
    }
  }
  if (report.installed) {
    rows.push(["チェックアウト", shown(report.checkout)]);
    rows.push(["Bun", shown(report.bun)]);
    rows.push(["データベース", shown(report.locations?.database ?? null)]);
    rows.push(["データのフォルダ", shown(report.locations?.dataDir ?? null)]);
    rows.push(["Claude のログイン", shown(report.locations?.login ?? null)]);
    if (report.running !== true) {
      rows.push([
        "ポート",
        report.locations === null ? UNKNOWN : String(report.locations.port),
      ]);
    }
    rows.push(["更新", orUnknownRow(updateRow(report.update))]);
  }
  rows.push(["ログ", place(toOneLine(report.log))]);
  return rows;
}

// 更新が動いていないときは、行を出さない。
function orUnknownRow(value: string | undefined): string | undefined {
  return value === undefined ? undefined : orUnknown(value);
}

/**
 * 状態を、端末に出す行にする。
 *
 * 1行目に結論を書く。気をつけることは、その下に `!` で並べる。
 * 場所と状態は、薄い見出しで、その下に並べる。
 * ファイルから読んだ値は、端末の制御に使える文字を除いて出す。
 *
 * @param report `serviceStatus` の結果。
 * @param env 装飾と、幅と、パスの見せ方。
 */
export function statusScene(report: StatusReport, env: SceneEnv): string[] {
  const { style } = env;
  const conclusion = conclusionOf(report);
  const head = `${INDENT}${withMark(style, conclusion.kind, style.bold(conclusion.text))}`;
  const lines = [
    conclusion.sub === undefined
      ? head
      : `${head}  ${style.dim(conclusion.sub)}`,
  ];
  const room =
    env.width === undefined ? 1 : Math.max(1, env.width - BODY_INDENT.length);
  for (const problem of report.problems) {
    const wrapped =
      env.width === undefined
        ? [toOneLine(problem)]
        : wrapText(toOneLine(problem), room);
    const first = valueAt(wrapped, 0, "");
    lines.push(
      `${INDENT}${withMark(style, "attention", commandText(style, first))}`,
      ...wrapped
        .slice(1)
        .map((line) => `${BODY_INDENT}${commandText(style, line)}`),
    );
  }
  const table = formatPairs(
    rowsOf(report, env.place).flatMap(([label, value]) =>
      value === undefined
        ? []
        : [[{ text: label, paint: style.dim }, { text: value }] as const],
    ),
    BODY_INDENT,
  );
  return [...lines, "", ...table];
}
