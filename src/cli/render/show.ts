import type { Product, Run, WorkItemDetail } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import { stripControl, toOneLine } from "@/cli/lib/text";
import { pauseText, phaseText, rowNote } from "@/cli/render/notes";
import { type Cell, formatPairs, formatTable, type Row } from "@/cli/table";
import { formatDateTime } from "@/shared/date-format";
import { formatMinutes, formatUsd } from "@/shared/duration";
import { FAILURE_LABELS, RUN_RESULT_LABELS } from "@/shared/run-labels";
import { sourceLabel } from "@/shared/source-label";
import { KIND_LABELS, STATUS_LABELS } from "@/shared/work-item-labels";

// 属性の見出し。画面の詳細の右の欄と同じ言葉と順である。
const LABELS = {
  kind: "種別",
  status: "状態",
  pullRequest: "PR",
  product: "プロダクト",
  repository: "リポジトリ",
  source: "追加元",
  createdAt: "登録日時",
  updatedAt: "更新日時",
} as const;

const UNDECIDED = "未定";

// 今の実行。待機中に戻した項目(やり直した項目)は、前の実行を今の実行として出さない。
function currentRun(detail: WorkItemDetail, runs: readonly Run[]) {
  return detail.status === "todo" ? undefined : runs[0];
}

// 属するプロダクトの行。生きているプロダクトがなければ、行を出さない。
function productText(
  detail: WorkItemDetail,
  products: readonly Product[],
): string | undefined {
  if (products.length === 0) return undefined;
  if (detail.productId === null) return UNDECIDED;
  const found = products.find((product) => product.id === detail.productId);
  return found === undefined ? undefined : toOneLine(found.name);
}

// リポジトリの行。選ぶ余地(リポジトリが2つ以上)があって決まっていなければ、未定と出す。
function repositoryText(
  detail: WorkItemDetail,
  products: readonly Product[],
): string | undefined {
  if (detail.repository !== null) return toOneLine(detail.repository);
  const found = products.find((product) => product.id === detail.productId);
  return found !== undefined && found.repositories.length >= 2
    ? UNDECIDED
    : undefined;
}

function attributes(
  detail: WorkItemDetail,
  runs: readonly Run[],
  products: readonly Product[],
  env: RenderEnv,
): string[] {
  const { style } = env;
  const pairs: (readonly [Cell, Cell])[] = [];
  const add = (label: string, value: string | undefined) => {
    if (value !== undefined) {
      pairs.push([{ text: label, paint: style.dim }, { text: value }]);
    }
  };
  add(LABELS.kind, KIND_LABELS[detail.kind]);
  add(LABELS.status, STATUS_LABELS[detail.status]);
  // 状態の下に、段階と経った時間、着手できない理由などを添える。確認待ちの PR は、PR の行に出る。
  const run = currentRun(detail, runs);
  const note =
    detail.status === "in_review"
      ? undefined
      : rowNote(
          {
            status: detail.status,
            startBlocker: detail.startBlocker,
            run: run ?? null,
          },
          env,
        );
  if (note !== undefined) {
    pairs.push([{ text: "" }, { text: note, paint: style.dim }]);
  }
  if (run !== undefined && run.prNumber !== null && run.prUrl !== null) {
    add(LABELS.pullRequest, `#${run.prNumber}  ${run.prUrl}`);
  }
  add(LABELS.product, productText(detail, products));
  add(LABELS.repository, repositoryText(detail, products));
  add(LABELS.source, sourceLabel(detail.source) ?? undefined);
  const at = (iso: string) =>
    formatDateTime(new Date(iso), env.now, env.timeZone);
  add(LABELS.createdAt, at(detail.createdAt));
  add(LABELS.updatedAt, at(detail.updatedAt));
  return formatPairs(pairs, "  ");
}

function descriptionLines(detail: WorkItemDetail, env: RenderEnv): string[] {
  const body = stripControl(detail.description).trim();
  if (body === "") return [`  ${env.style.dim("説明はありません。")}`];
  return body
    .split("\n")
    .map((line) => (line === "" ? "" : `  ${line.trimEnd()}`));
}

// 回の下に添える、失敗や一時停止の理由。
function runReason(run: Run, env: RenderEnv): string | undefined {
  if (run.failureKind !== null) return FAILURE_LABELS[run.failureKind];
  return pauseText(run, env);
}

function runRow(run: Run, env: RenderEnv): Row {
  const { style } = env;
  const elapsed =
    run.result === "running"
      ? env.now.getTime() - Date.parse(run.startedAt) - run.pausedMs
      : run.activeMs;
  const details = [
    phaseText(run),
    formatDateTime(new Date(run.startedAt), env.now, env.timeZone),
    formatMinutes(elapsed),
    formatUsd(run.costUsd),
    ...(run.prNumber === null ? [] : [`PR #${run.prNumber}`]),
  ].join(" · ");
  const reason = runReason(run, env);
  return {
    cells: [
      { text: `${run.attempt} 回目`, paint: style.dim },
      {
        text: RUN_RESULT_LABELS[run.result],
        paint: run.result === "failed" ? style.red : undefined,
      },
      { text: details, paint: style.dim },
    ],
    ...(reason === undefined ? {} : { note: { text: reason } }),
  };
}

/**
 * 作業項目1件の説明と、実行の履歴を、読む形にする。
 *
 * 属性は画面の詳細の右の欄と同じ言葉と順で、「追加元」は画面以外から足した項目だけに出す。
 * タイトルと説明は、利用者が書いたとは限らないので、制御文字を除いてから出す。
 *
 * @param detail 作業項目。
 * @param runs 実行の記録。新しい順。
 * @param products 生きているプロダクト。名前を引く。
 * @param env 端末の状態と時刻。
 * @returns 出力する行。
 */
export function renderDetail(
  detail: WorkItemDetail,
  runs: readonly Run[],
  products: readonly Product[],
  env: RenderEnv,
): string[] {
  const { style } = env;
  const lines = [
    `${style.dim(`#${detail.number}`)}  ${style.bold(toOneLine(detail.title))}`,
    "",
    ...attributes(detail, runs, products, env),
    "",
    style.bold("説明"),
    ...descriptionLines(detail, env),
    "",
  ];
  if (runs.length === 0) {
    lines.push(style.bold("実行"), `  ${style.dim("実行はまだありません。")}`);
    return lines;
  }
  lines.push(
    style.bold(`実行 (${runs.length})`),
    ...formatTable(
      runs.map((run) => runRow(run, env)),
      {
        align: ["left", "left", "left"],
        flex: 2,
        indent: "  ",
        width: env.width,
      },
    ),
  );
  return lines;
}
