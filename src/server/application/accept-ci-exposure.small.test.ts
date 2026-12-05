import { describe, expect, test } from "bun:test";

import { createAcceptCiExposure } from "@/server/application/accept-ci-exposure";
import type {
  CiRepositoryRecord,
  NewCiAcceptance,
} from "@/server/application/ports/ci-exposure-records";
import { createStartBlocks } from "@/server/application/start-blocks";
import type {
  CiAcceptance,
  CiExposureCheck,
  CiFinding,
} from "@/server/domain/ci-exposure";

const NOW = new Date("2026-12-05T09:10:00.000Z");
const CHECKED_AT = new Date("2026-12-05T09:00:00.000Z");
const EARLIER = new Date("2026-12-05T08:00:00.000Z");

const NPM_TOKEN: CiFinding = { kind: "repository_secret", name: "NPM_TOKEN" };

const EXPOSED: CiExposureCheck = {
  findings: [NPM_TOKEN],
  checkedAt: CHECKED_AT,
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

    expect(accept("p1", "r9", { checkedAt: CHECKED_AT })).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test.each<[string, CiRepositoryRecord, Date]>([
    ["another check time", record(EXPOSED), NOW],
    ["unchecked", record(null), CHECKED_AT],
  ])(
    "refuses a result the screen did not show (%s)",
    (_case, stored, checkedAt) => {
      const { accept } = setUp({ stored });

      expect(accept("p1", "r1", { checkedAt })).toEqual({
        ok: false,
        reason: "stale",
      });
    },
  );

  test("adds the acceptance of the findings it showed", () => {
    const { accept, added } = setUp();

    accept("p1", "r1", { checkedAt: CHECKED_AT });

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

    expect(accept("p1", "r1", { checkedAt: CHECKED_AT })).toEqual({
      ok: true,
      value: {
        state: "accepted",
        findings: [NPM_TOKEN],
        checkedAt: CHECKED_AT,
        acceptedAt: NOW,
      },
    });
  });

  test("clears the CI marks of the repository", () => {
    const { accept, blocks } = setUp();

    accept("p1", "r1", { checkedAt: CHECKED_AT });

    expect(blocks.get("item-1")).toBeUndefined();
  });

  test("asks to start after accepting", () => {
    const { accept, started } = setUp();

    accept("p1", "r1", { checkedAt: CHECKED_AT });

    expect(started.count).toBe(1);
  });

  test.each<[string, CiRepositoryRecord]>([
    ["safe", record({ findings: [], checkedAt: CHECKED_AT })],
    [
      "accepted",
      record(EXPOSED, { accepted: [NPM_TOKEN], decidedAt: EARLIER }),
    ],
  ])("adds nothing when no decision is needed (%s)", (_case, stored) => {
    const { accept, added } = setUp({ stored });

    accept("p1", "r1", { checkedAt: CHECKED_AT });

    expect(added).toEqual([]);
  });

  test("returns the current state when no decision is needed", () => {
    const { accept } = setUp({
      stored: record(EXPOSED, { accepted: [NPM_TOKEN], decidedAt: EARLIER }),
    });

    expect(accept("p1", "r1", { checkedAt: CHECKED_AT })).toEqual({
      ok: true,
      value: {
        state: "accepted",
        findings: [NPM_TOKEN],
        checkedAt: CHECKED_AT,
        acceptedAt: EARLIER,
      },
    });
  });
});
