import { describe, expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import type { RenderEnv } from "@/cli/context";
import { detail, TIME_ZONE } from "@/cli/fakes.test-support";
import { toSafe } from "@/cli/lib/safe";
import { createStyle } from "@/cli/lib/style";
import { renderDetail } from "@/cli/render/show";
import { AttemptMeta } from "@/client/features/work-items/components/attempt-meta";
import type { ListedRun } from "@/server/application/list-runs";
import { createRunFixture } from "@/server/application/run-fixture.test-support";
import { RUN_RESULTS, type RunResult } from "@/server/domain/run";
import { RUN_PLACE_KINDS, type RunPlaceKind } from "@/server/domain/run-place";
import { toRunResponse } from "@/server/presentation/responses/runs";

// 囲いか VM の中で動いたことを、サーバーの応答から、画面の回の見出しと `afktory show` が同じに出すかを確かめる。
// 決まりは、docs/ui/detail.md と docs/reference/cli.md にある。

const STARTED_AT = new Date("2026-12-04T00:10:00.000Z");
const FINISHED_AT = new Date("2026-12-04T00:40:00.000Z");
const PLAIN: RenderEnv = {
  style: createStyle(false),
  width: undefined,
  now: FINISHED_AT,
  timeZone: TIME_ZONE,
};
const PLACE_TEXT = /(?:囲い|VM )の中で実行/;

function responseOf(result: RunResult, placeKind: RunPlaceKind | null) {
  const listed: ListedRun = {
    ...createRunFixture(STARTED_AT)({
      result,
      placeKind,
      finishedAt:
        result === "running" || result === "paused" ? null : FINISHED_AT,
    }),
    prClosed: false,
    stopResume: "none",
    noCommitEnding: null,
    inputRequest: null,
    continuesInputRequest: null,
    requirementsRedo: null,
    requirementsRedone: false,
    requirementsRedoable: false,
    requirementsRedoDigestAtDesign: null,
    designRedo: null,
    designRedone: false,
    designRedoable: false,
    mockupRevisions: [],
    mockupRedoable: false,
    screenRecording: null,
    screenshots: null,
    reviewPost: null,
    handoff: null,
    prePrReviews: [],
    claudeCodeVersions: [],
    models: [],
    modelMismatch: false,
    efforts: [],
    costBreakdown: null,
    requirements: null,
    design: null,
    designRefutation: null,
    changeRequest: null,
  };
  // 報告の省ける欄は、JSON にする前の型では undefined を含み、画面と CLI の型に合わない。この実行に報告はないので、値を変えずに型だけを絞る。
  return { ...toRunResponse(listed), reviewReport: null, prePrReviews: [] };
}

type Response = ReturnType<typeof responseOf>;

function screenText(run: Response): string | undefined {
  const html = renderToStaticMarkup(
    <AttemptMeta run={run} now={FINISHED_AT.getTime()} />,
  );
  return PLACE_TEXT.exec(html)?.[0];
}

function cliText(run: Response): string | undefined {
  const lines = renderDetail(
    toSafe(detail()),
    toSafe([run]),
    [],
    PLAIN,
    "http://127.0.0.1:3000/items/1",
    true,
  );
  return PLACE_TEXT.exec(lines.join("\n"))?.[0];
}

const EXPECTED: Readonly<Record<RunPlaceKind, string | undefined>> = {
  mac: undefined,
  confined: "囲いの中で実行",
  sandbox: "VM の中で実行",
};

describe.each(RUN_RESULTS)("a run that is %s", (result) => {
  test.each(RUN_PLACE_KINDS)(
    "tells the same place on the screen and in the CLI: %s",
    (kind) => {
      const run = responseOf(result, kind);

      expect([screenText(run), cliText(run)]).toEqual([
        EXPECTED[kind],
        EXPECTED[kind],
      ]);
    },
  );

  test("tells nothing when the place is not known", () => {
    const run = responseOf(result, null);

    expect([screenText(run), cliText(run)]).toEqual([undefined, undefined]);
  });
});
