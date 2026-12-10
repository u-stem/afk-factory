import { describe, expect, test } from "bun:test";

import type { FailureKind, WorkItemKind } from "@/shared/api-types";
import { pullRequestConflictNotice } from "@/shared/pull-request-conflict-text";
import { waitsForAutoRun } from "@/shared/request-entry-text";
import { rowNoteOf, stallBandTextOf } from "@/shared/run-labels";

// ファクトリーが自分で衝突の解消を並べるときの、画面の見え方。
// 一覧の行の文、詳細の知らせの帯、詳細の衝突の知らせは、どれも既にある決まりで決まる。
// `auto_conflict` を足しても、状態ごとの組み合わせが、決めた表のとおりに出ることを、1行ずつ確かめる。
// 人の出番は、サーバーが決める(`get-factory.small.test.ts`)。

const ASK = "「衝突の解消を頼む」を押す";
const CONFLICT_ROW = "衝突しています";
const WAITING_BAND = "実行の枠が空いたら、修正を始めます";
const FAILED_BAND = "修正できませんでした。PR は、依頼の前のままです";
const AUTO_RUN_BAND =
  "自動進行が切れているため、まだ始めません。自動進行を入れるか、画面から修正依頼か質問を足すと、始めます";

type State = {
  readonly kind?: WorkItemKind;
  readonly conflicting: boolean;
  /** 並んでいる依頼の中身の種別。並んでいなければ undefined。 */
  readonly queued?: readonly string[];
  readonly autoRun: boolean;
  /** 一番新しい実行が、失敗した修正の実行のとき、その失敗の種類。 */
  readonly failure?: FailureKind;
  /** 一番新しい実行が、成功した修正の実行か。 */
  readonly succeeded?: boolean;
};

const RUN = {
  phase: "publishing",
  fixCount: 0,
  startedAt: "2026-12-10T00:00:00.000Z",
  prNumber: 7,
  prUrl: "https://github.com/acme/web/pull/7",
  pauseReason: null,
  resumeRequested: false,
  activeMs: 0,
  pausedMs: 0,
  resumesAt: null,
} as const;

// 状態から、一覧の行の PR の後ろの文と、知らせの帯と、衝突の知らせを、既にある関数で決める。
function appearanceOf(state: State) {
  const run =
    state.failure !== undefined
      ? {
          ...RUN,
          result: "failed" as const,
          failureKind: state.failure,
          originRunId: "run-1",
        }
      : {
          ...RUN,
          result: "succeeded" as const,
          failureKind: null,
          originRunId: state.succeeded === true ? "run-1" : null,
        };
  const queued = state.queued !== undefined;
  const item = {
    kind: state.kind ?? "feature",
    status: "in_review" as const,
    startBlocker: null,
    run,
    changeRequestQueued: queued,
    pullRequestConflicting: state.conflicting,
  };
  const entries = (state.queued ?? []).map((kind) => ({ kind }));
  const row = rowNoteOf(item, 3, 0);
  return {
    row: row?.kind === "pull_request" ? row.after : undefined,
    band: stallBandTextOf(
      {
        ...item,
        changeRequestWaitsForAutoRun:
          queued && waitsForAutoRun(entries, state.autoRun),
      },
      0,
    ),
    notice: pullRequestConflictNotice(
      {
        status: item.status,
        kind: item.kind,
        pullRequestConflicting: state.conflicting,
        changeRequest: queued ? { entries } : null,
        run,
      },
      ASK,
    )?.resolution,
  };
}

describe("what the screen shows while the factory resolves a conflict by itself", () => {
  test("shows a request that the factory queued, while auto run is on", () => {
    expect(
      appearanceOf({
        conflicting: true,
        queued: ["auto_conflict"],
        autoRun: true,
      }),
    ).toEqual({
      row: "修正待ち",
      band: WAITING_BAND,
      notice: undefined,
    });
  });

  // 衝突を解消して push した実行も、衝突がもうなく、エージェントを起こさずに終えた実行も、成功で終わり、印は外れる。
  test.each(["resolved and pushed", "gone, with no agent run"])(
    "shows nothing once the conflict was %s",
    () => {
      expect(
        appearanceOf({ conflicting: false, autoRun: true, succeeded: true }),
      ).toEqual({ row: undefined, band: undefined, notice: undefined });
    },
  );

  test("shows the notice without the button after a failure that cannot be resolved", () => {
    expect(
      appearanceOf({
        conflicting: true,
        autoRun: true,
        failure: "conflict_unsupported",
      }),
    ).toEqual({ row: CONFLICT_ROW, band: FAILED_BAND, notice: "manual" });
  });

  test("shows the notice with the button after another failure", () => {
    expect(
      appearanceOf({
        conflicting: true,
        autoRun: true,
        failure: "conflict_unresolved",
      }),
    ).toEqual({ row: CONFLICT_ROW, band: FAILED_BAND, notice: "available" });
  });

  test.each<[string, State, "available" | "manual"]>([
    ["auto run is off", { conflicting: true, autoRun: false }, "available"],
    [
      "the item is a setup item",
      { conflicting: true, autoRun: true, kind: "setup" },
      "manual",
    ],
    [
      "a human pushed the head, the base is not the default, or the limit is reached",
      { conflicting: true, autoRun: true },
      "available",
    ],
  ])(
    "shows the row and the notice as before when %s",
    (_case, state, notice) => {
      expect(appearanceOf(state)).toEqual({
        row: CONFLICT_ROW,
        band: undefined,
        notice,
      });
    },
  );

  // 人が、並べた依頼を取り下げると、依頼は並んでいない。ファクトリーは、自分では頼み直さないので、ボタンが戻る。
  test("shows the notice with the button again after a person withdrew the request", () => {
    expect(appearanceOf({ conflicting: true, autoRun: true })).toEqual({
      row: CONFLICT_ROW,
      band: undefined,
      notice: "available",
    });
  });

  test("shows a request that waits for auto run, after auto run was switched off", () => {
    expect(
      appearanceOf({
        conflicting: true,
        queued: ["auto_conflict"],
        autoRun: false,
      }),
    ).toEqual({ row: "修正待ち", band: AUTO_RUN_BAND, notice: undefined });
  });

  test("shows a request that a human asked for as waiting, even while auto run is off", () => {
    expect(
      appearanceOf({
        conflicting: true,
        queued: ["auto_conflict", "conflict"],
        autoRun: false,
      }),
    ).toEqual({ row: "修正待ち", band: WAITING_BAND, notice: undefined });
  });
});
