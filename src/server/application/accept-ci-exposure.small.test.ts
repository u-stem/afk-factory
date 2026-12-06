import { describe, expect, test } from "bun:test";

import { createAcceptCiExposure } from "@/server/application/accept-ci-exposure";
import type {
  CiRepositoryRecord,
  NewCiAcceptance,
} from "@/server/application/ports/ci-exposure-records";
import { createStartBlocks } from "@/server/application/start-blocks";
import type {
  CiAcceptance,
  CiAcceptanceChoice,
  CiExposureCheck,
  CiFinding,
} from "@/server/domain/ci-exposure";
import { ciFindingsKey } from "@/server/domain/ci-exposure";

const NOW = new Date("2026-12-05T09:10:00.000Z");
const CHECKED_AT = new Date("2026-12-05T09:00:00.000Z");
const EARLIER = new Date("2026-12-05T08:00:00.000Z");

const NPM_TOKEN: CiFinding = { kind: "repository_secret", name: "NPM_TOKEN" };
const DEPLOY_KEY: CiFinding = {
  kind: "organization_secret",
  name: "DEPLOY_KEY",
};

// 画面が見せた、NPM_TOKEN だけの集まりの鍵。
const SHOWN = ciFindingsKey([NPM_TOKEN]);

// 記録の見つかったものを、そのまま見せた画面の鍵。
function shownOf(stored: CiRepositoryRecord): string {
  return ciFindingsKey(stored.check?.findings ?? []);
}

const EXPOSED: CiExposureCheck = {
  findings: [NPM_TOKEN],
  checkedAt: CHECKED_AT,
  actionsEnabled: true,
};

function record(
  check: CiExposureCheck | null,
  acceptance: CiAcceptance | null = null,
): CiRepositoryRecord {
  return {
    repository: {
      id: "r1",
      productId: "p1",
      fullName: "acme/web",
      githubId: "R_1",
    },
    check,
    acceptance,
  };
}

// 偽の保存先で組み立てる。足した受け入れと、着手を確かめさせた回数を記録する。
// item-1 には、r1 の CI の印が付いている。
function setUp(options: { stored?: CiRepositoryRecord | undefined } = {}) {
  const stored = "stored" in options ? options.stored : record(EXPOSED);
  const added: NewCiAcceptance[] = [];
  const blocks = createStartBlocks();
  blocks.set("item-1", { reason: "ci_exposure", repositoryId: "r1" });
  const started = { count: 0 };
  const accept = createAcceptCiExposure({
    records: {
      find: () => stored,
      addAcceptance: (acceptance) => {
        added.push(acceptance);
      },
    },
    blocks,
    clock: { now: () => NOW },
    ids: { generate: () => "acceptance-1" },
    onMayStart: () => {
      started.count += 1;
    },
  });
  return { accept, added, blocks, started };
}

describe("createAcceptCiExposure", () => {
  test("returns not found for an unknown repository", () => {
    const { accept } = setUp({ stored: undefined });

    expect(
      accept("p1", "r9", { findingsKey: SHOWN, choice: "accept" }),
    ).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  // 画面が見せた集まりと、記録の集まりが合わない場合。
  const STALE_CASES: [string, CiRepositoryRecord, string][] = [
    [
      "another set",
      record({
        findings: [NPM_TOKEN, DEPLOY_KEY],
        checkedAt: CHECKED_AT,
        actionsEnabled: true,
      }),
      SHOWN,
    ],
    ["fewer findings", record(EXPOSED), ciFindingsKey([NPM_TOKEN, DEPLOY_KEY])],
    ["unchecked", record(null), SHOWN],
  ];

  test.each(STALE_CASES)(
    "refuses a result the screen did not show (%s)",
    (_case, stored, findingsKey) => {
      const { accept } = setUp({ stored });

      expect(accept("p1", "r1", { findingsKey, choice: "accept" })).toEqual({
        ok: false,
        reason: "stale",
      });
    },
  );

  test.each(STALE_CASES)(
    "adds no acceptance for a result the screen did not show (%s)",
    (_case, stored, findingsKey) => {
      const { accept, added } = setUp({ stored });

      accept("p1", "r1", { findingsKey, choice: "accept" });

      expect(added).toEqual([]);
    },
  );

  test("keeps the CI marks after refusing a stale result", () => {
    const { accept, blocks } = setUp();

    accept("p1", "r1", {
      findingsKey: ciFindingsKey([DEPLOY_KEY]),
      choice: "accept",
    });

    expect(blocks.get("item-1")).toEqual({
      reason: "ci_exposure",
      repositoryId: "r1",
    });
  });

  test("accepts the findings it showed after a recheck moved the check time", () => {
    const { accept } = setUp({
      stored: record({
        findings: [NPM_TOKEN],
        checkedAt: NOW,
        actionsEnabled: true,
      }),
    });

    expect(
      accept("p1", "r1", { findingsKey: SHOWN, choice: "accept" }).ok,
    ).toBe(true);
  });

  test("adds the acceptance of the findings it showed", () => {
    const { accept, added } = setUp();

    accept("p1", "r1", { findingsKey: SHOWN, choice: "accept" });

    expect(added).toEqual([
      {
        id: "acceptance-1",
        productId: "p1",
        githubId: "R_1",
        fullName: "acme/web",
        choice: "accept",
        accepted: [NPM_TOKEN],
        decidedAt: NOW,
      },
    ]);
  });

  test("returns the accepted state", () => {
    const { accept } = setUp();

    expect(
      accept("p1", "r1", { findingsKey: SHOWN, choice: "accept" }),
    ).toEqual({
      ok: true,
      value: {
        state: "accepted",
        findings: [NPM_TOKEN],
        findingsKey: SHOWN,
        checkedAt: CHECKED_AT,
        acceptedAt: NOW,
      },
    });
  });

  test("clears the CI marks of the repository", () => {
    const { accept, blocks } = setUp();

    accept("p1", "r1", { findingsKey: SHOWN, choice: "accept" });

    expect(blocks.get("item-1")).toBeUndefined();
  });

  test("asks to start after accepting", () => {
    const { accept, started } = setUp();

    accept("p1", "r1", { findingsKey: SHOWN, choice: "accept" });

    expect(started.count).toBe(1);
  });

  test.each<[string, CiRepositoryRecord]>([
    [
      "safe",
      record({ findings: [], checkedAt: CHECKED_AT, actionsEnabled: true }),
    ],
    [
      "accepted",
      record(EXPOSED, {
        accepted: [NPM_TOKEN],
        decidedAt: EARLIER,
        choice: "accept",
      }),
    ],
  ])("adds nothing when no decision is needed (%s)", (_case, stored) => {
    const { accept, added } = setUp({ stored });

    accept("p1", "r1", { findingsKey: shownOf(stored), choice: "accept" });

    expect(added).toEqual([]);
  });

  test.each<[string, CiRepositoryRecord]>([
    [
      "safe",
      record({ findings: [], checkedAt: CHECKED_AT, actionsEnabled: true }),
    ],
    [
      "accepted",
      record(EXPOSED, {
        accepted: [NPM_TOKEN],
        decidedAt: EARLIER,
        choice: "accept",
      }),
    ],
  ])(
    "does not ask to start when no decision is needed (%s)",
    (_case, stored) => {
      const { accept, started } = setUp({ stored });

      accept("p1", "r1", { findingsKey: shownOf(stored), choice: "accept" });

      expect(started.count).toBe(0);
    },
  );

  test("returns the current state when no decision is needed", () => {
    const { accept } = setUp({
      stored: record(EXPOSED, {
        accepted: [NPM_TOKEN],
        decidedAt: EARLIER,
        choice: "accept",
      }),
    });

    expect(
      accept("p1", "r1", { findingsKey: SHOWN, choice: "accept" }),
    ).toEqual({
      ok: true,
      value: {
        state: "accepted",
        findings: [NPM_TOKEN],
        findingsKey: SHOWN,
        checkedAt: CHECKED_AT,
        acceptedAt: EARLIER,
      },
    });
  });

  // 受け入れの記録。選び方だけを変えられる。
  function decided(choice: CiAcceptanceChoice): CiAcceptance {
    return { accepted: [NPM_TOKEN], decidedAt: EARLIER, choice };
  }

  test("adds the choice to hold the CI files", () => {
    const { accept, added } = setUp();

    accept("p1", "r1", { findingsKey: SHOWN, choice: "hold_ci_files" });

    expect(added.map((acceptance) => acceptance.choice)).toEqual([
      "hold_ci_files",
    ]);
  });

  test("returns the held state", () => {
    const { accept } = setUp();

    expect(
      accept("p1", "r1", { findingsKey: SHOWN, choice: "hold_ci_files" }),
    ).toEqual({
      ok: true,
      value: {
        state: "held",
        findings: [NPM_TOKEN],
        findingsKey: SHOWN,
        checkedAt: CHECKED_AT,
        acceptedAt: NOW,
      },
    });
  });

  test.each<[string, CiAcceptanceChoice]>([
    ["accept", "accept"],
    ["hold", "hold_ci_files"],
  ])("adds nothing when the choice stays (%s)", (_case, choice) => {
    const { accept, added } = setUp({
      stored: record(EXPOSED, decided(choice)),
    });

    accept("p1", "r1", { findingsKey: SHOWN, choice });

    expect(added).toEqual([]);
  });

  test.each<[string, CiAcceptanceChoice, CiAcceptanceChoice]>([
    ["accept to hold", "accept", "hold_ci_files"],
    ["hold to accept", "hold_ci_files", "accept"],
  ])("adds the new choice when the choice changes (%s)", (_case, from, to) => {
    const { accept, added } = setUp({
      stored: record(EXPOSED, decided(from)),
    });

    accept("p1", "r1", { findingsKey: SHOWN, choice: to });

    expect(added.map((acceptance) => acceptance.choice)).toEqual([to]);
  });

  test("asks to start after changing the choice", () => {
    const { accept, started } = setUp({
      stored: record(EXPOSED, decided("hold_ci_files")),
    });

    accept("p1", "r1", { findingsKey: SHOWN, choice: "accept" });

    expect(started.count).toBe(1);
  });
});
