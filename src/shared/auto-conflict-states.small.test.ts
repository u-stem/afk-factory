import { describe, expect, test } from "bun:test";

import type {
  ChangeRequestStop,
  FailureKind,
  WorkItemKind,
} from "@/shared/api-types";
import { pullRequestConflictNotice } from "@/shared/pull-request-conflict-text";
import { changeRequestWaitOf } from "@/shared/request-entry-text";
import { rowNoteOf, stallBandTextOf } from "@/shared/run-labels";

// ファクトリーが自分で衝突の解消を並べるときの、画面の見え方。
// 一覧の行の文、詳細の知らせの帯、詳細の衝突の知らせは、どれも既にある決まりで決まる。
// `auto_conflict` を足しても、状態ごとの組み合わせが、決めた表のとおりに出ることを、1行ずつ確かめる。
// 人の出番は、サーバーが決める(`get-factory.small.test.ts`)。

const ASK = "「衝突の解消を頼む」を押す";
const CONFLICT_ROW = "衝突しています";
const WAITING_BAND = "実行の枠が空いたら修正を始めます";
const FAILED_BAND = "修正できませんでした。PR は依頼の前のままです";
const NOT_STARTING_BAND = "ファクトリーが並べた衝突の解消は今は始まりません";
const DENIED_BAND =
  "リポジトリを使えないためまだ始めません。使えるようになると始めます";

type State = {
  readonly kind?: WorkItemKind;
  readonly conflicting: boolean;
  /** 並んでいる依頼の中身の種別。並んでいなければ undefined。 */
  readonly queued?: readonly string[];
  readonly autoRun: boolean;
  /** 使用率、利用の上限、リポジトリの印のどれかが、人が頼んでいない作業を止めているか。 */
  readonly held?: boolean;
  /** リポジトリを使ってはいけない印があるか。人が頼んだ依頼も止める。 */
  readonly denied?: boolean;
  /** 一番新しい実行が、失敗した修正の実行のとき、その失敗の種類。 */
  readonly failure?: FailureKind;
  /** 一番新しい実行が、成功した修正の実行か。 */
  readonly succeeded?: boolean;
};

const RUN = {
  phase: "publishing",
  fixCount: 0,
  limitStop: null,
  startedAt: "2026-12-10T00:00:00.000Z",
  prNumber: 7,
  prUrl: "https://github.com/acme/web/pull/7",
  pauseReason: null,
  resumeRequested: false,
  activeMs: 0,
  pausedMs: 0,
  resumesAt: null,
  stopResume: "none",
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
    inputState: null,
  };
  const entries = (state.queued ?? []).map((kind) => ({ kind }));
  const human = entries.some(
    (entry) => entry.kind === "screen" || entry.kind === "conflict",
  );
  // 依頼を止めているもの。サーバーが決める(`PullRequestWaits.requestWaitOf`)。どれもなければ、依頼は始まる(`queuedRequestWillStart`)。
  const cause = ((): ChangeRequestStop["cause"] | null => {
    if (state.denied === true) return "repository_unavailable";
    if (human) return null;
    if (!state.autoRun) return "auto_run_off";
    return state.held === true ? "usage_threshold" : null;
  })();
  const request = queued
    ? {
        entries,
        willStart: cause === null,
        wait: cause === null ? null : { cause },
      }
    : null;
  const row = rowNoteOf(item, 3, 0);
  return {
    row: row?.kind === "pull_request" ? row.after : undefined,
    band: stallBandTextOf(
      {
        ...item,
        changeRequestWait: changeRequestWaitOf(request),
      },
      0,
    ),
    notice: pullRequestConflictNotice(
      {
        status: item.status,
        kind: item.kind,
        pullRequestConflicting: state.conflicting,
        changeRequest: request,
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

  // 承認か自動マージを見つけて止めた実行は、何も push していない。人が頼めば、人が頼んだ依頼として始まる。
  test("shows the notice with the button after the review state stopped the run", () => {
    expect(
      appearanceOf({
        conflicting: true,
        autoRun: true,
        failure: "review_state_unsafe",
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

  // 依頼が並んでいなければ、見え方は同じである。人が push した先頭、既定でない取り込み先、承認済みか自動マージの PR、上限、取り下げのどれでも、ファクトリーは並べず、ボタンが出る。
  test("shows the notice with the button when nothing is queued and auto run is on, as after a withdrawal, a head that a human pushed, a base that is not the default, an approval or the limit", () => {
    expect(appearanceOf({ conflicting: true, autoRun: true })).toEqual({
      row: CONFLICT_ROW,
      band: undefined,
      notice: "available",
    });
  });

  // 並べた依頼が始まらないときは、帯が始まらないと言い、知らせが頼む操作を出す。人が頼むと、人が頼んだ依頼になって始まる。
  test.each<[string, State]>([
    [
      "auto run was switched off",
      { conflicting: true, queued: ["auto_conflict"], autoRun: false },
    ],
    [
      "the usage holds the work back",
      {
        conflicting: true,
        queued: ["auto_conflict"],
        autoRun: true,
        held: true,
      },
    ],
  ])(
    "shows the row, the band and the notice with the button when %s",
    (_case, state) => {
      expect(appearanceOf(state)).toEqual({
        row: "修正待ち",
        band: NOT_STARTING_BAND,
        notice: "available",
      });
    },
  );

  test("shows a request that a human asked for as waiting, even while auto run is off", () => {
    expect(
      appearanceOf({
        conflicting: true,
        queued: ["auto_conflict", "conflict"],
        autoRun: false,
      }),
    ).toEqual({ row: "修正待ち", band: WAITING_BAND, notice: undefined });
  });

  // 止める理由が、人が頼んだ依頼にも効くとき(リポジトリの印)は、止めているものを言う。ファクトリーが並べた依頼の文は出さない。
  // 頼む操作は、人が頼んだ依頼には何もしない。
  test.each<[string, readonly string[]]>([
    ["a request that a human asked for", ["conflict"]],
    [
      "a request that a human asked for, over the one of the factory",
      ["auto_conflict", "conflict"],
    ],
    [
      "a typed request with the one of the factory",
      ["screen", "auto_conflict"],
    ],
  ])(
    "tells that the repository stops %s, and shows no notice of the conflict",
    (_case, queued) => {
      expect(
        appearanceOf({
          conflicting: true,
          queued,
          autoRun: true,
          denied: true,
        }),
      ).toEqual({ row: "修正待ち", band: DENIED_BAND, notice: undefined });
    },
  );

  test("shows a request that the factory queued as waiting for a person, and a request that starts as waiting for a slot", () => {
    expect([
      appearanceOf({
        conflicting: true,
        queued: ["auto_conflict"],
        autoRun: true,
        denied: true,
      }),
      appearanceOf({
        conflicting: true,
        queued: ["auto_conflict"],
        autoRun: true,
      }),
    ]).toEqual([
      { row: "修正待ち", band: NOT_STARTING_BAND, notice: "available" },
      { row: "修正待ち", band: WAITING_BAND, notice: undefined },
    ]);
  });
});
