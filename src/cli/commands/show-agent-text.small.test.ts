import { describe, expect, test } from "bun:test";

import {
  cli,
  detail,
  json,
  REQUEST_ANSWERS,
  run,
  summary,
} from "@/cli/fakes.test-support";
import type { Run } from "@/shared/api-types";

// 端末でない出力に、エージェントが書いた文が混ざらないことを、文の印で確かめる。
// 外す文(レビューの結果と、その指摘への修正の実行の文)と、出す文(調査の報告など。docs/reference/safety.md)を、分けて確かめる。

const ITEM = summary({
  id: "0192ce07-0000-7000-8000-000000000016",
  number: 16,
  title: "acme/blog#31 のレビュー",
  kind: "review",
  status: "reported",
});

const WITHHELD = [
  "MARK-review-summary",
  "MARK-review-finding-body",
  "MARK-pre-pr-summary",
  "MARK-fix-reply",
  "MARK-entry-body",
  "MARK-entry-reply",
] as const;

const REPORT: NonNullable<Run["reviewReport"]> = {
  outcome: "reviewed",
  stopReason: null,
  summary: "MARK-review-summary",
  findings: [
    {
      path: "src/a.ts",
      line: 1,
      label: "imo",
      depth: null,
      aspect: null,
      title: "MARK-review-finding-title",
      body: "MARK-review-finding-body",
      checked: [],
    },
  ],
  unverified: [],
  checked: [],
  ciFailed: false,
  aspects: null,
  headSha: "0123456789abcdef0123456789abcdef01234567",
  mode: "read_only",
  executed: false,
  ranPrCode: null,
  previous: null,
  unstructured: false,
  truncated: false,
};

const INVESTIGATION: NonNullable<Run["report"]> = {
  overview: "MARK-investigation-overview",
  conclusion: "",
  confidence: null,
  confidenceReason: null,
  findings: [],
  scope: [],
  unverified: [],
  nextSteps: [],
  unstructured: false,
  truncated: false,
};

const ENTRIES = [
  {
    id: "e-1",
    kind: "review_finding",
    body: "MARK-entry-body",
    github: null,
    finding: {
      location: "src/a.ts:1",
      label: "imo",
      title: "MARK-heading",
      status: null,
    },
    reply: {
      kind: "decline",
      body: "MARK-entry-reply",
      repliedAt: "2026-12-04T00:50:00.000Z",
      post: null,
    },
  },
] as const satisfies NonNullable<Run["changeRequest"]>["entries"];

const PRE: Run["prePrReviews"][number] = {
  headSha: "a".repeat(40),
  outcome: "reviewed",
  reason: null,
  report: { ...REPORT, summary: "MARK-pre-pr-summary", findings: [] },
  costUsd: 0.5,
  activeMs: 1000,
  forcedReason: null,
  createdAt: "2026-12-04T09:10:00.000Z",
  fix: null,
};

const DETAIL = detail({
  id: ITEM.id,
  number: 16,
  title: ITEM.title,
  kind: "review",
  status: "reported",
  changeRequest: {
    entries: [...ENTRIES],
    requestedAt: "2026-12-04T00:45:00.000Z",
    willStart: true,
    wait: null,
    ...REQUEST_ANSWERS,
  },
});

const RUN = run({
  phase: "reporting",
  reviewReport: REPORT,
  report: INVESTIGATION,
  findingFixes: [{ index: 0, status: "declined", reply: "MARK-fix-reply" }],
  prePrReviews: [PRE],
  changeRequest: {
    entries: [...ENTRIES],
    requestedAt: "2026-12-04T00:45:00.000Z",
    notice: null,
  },
});

// `--json` に出る形。操作の録画と、画面の撮影の記録は、画面だけに出すので、持たない。
const { recording: _recording, screenshots: _screenshots, ...SHOWN_RUN } = RUN;

function routes(runs: readonly Run[] = [RUN]) {
  return {
    "GET /api/work-items": json({
      items: [ITEM],
      doneCount: 0,
      doneCountByProduct: {},
    }),
    [`GET /api/work-items/${ITEM.id}`]: json(DETAIL),
    [`GET /api/work-items/${ITEM.id}/runs`]: json({ items: runs }),
    "GET /api/products": json({ items: [] }),
    "GET /api/work-items/done?limit=1000": json({ items: [], hasMore: false }),
  };
}

describe("afktory show --json outside a terminal", () => {
  test.each(WITHHELD)("does not print %s", async (mark) => {
    const result = await cli(["show", "16", "--json"], routes());

    expect(result.stdout).not.toContain(mark);
  });

  test("tells that the result is withheld", async () => {
    const result = await cli(["show", "16", "--json"], routes());

    expect(JSON.parse(result.stdout).reviewResultWithheld).toBe(true);
  });

  test("keeps the report of an investigation, which afktory show prints on purpose", async () => {
    const result = await cli(["show", "16", "--json"], routes());

    expect(result.stdout).toContain("MARK-investigation-overview");
  });

  test("keeps the heading of a finding, which afktory show prints on purpose", async () => {
    const result = await cli(["show", "16", "--json"], routes());

    expect(result.stdout).toContain("MARK-heading");
  });
});

describe("afktory show --json on a terminal or with --result", () => {
  test.each(WITHHELD)("prints %s on a terminal", async (mark) => {
    const result = await cli(["show", "16", "--json"], routes(), {
      outIsTty: true,
    });

    expect(result.stdout).toContain(mark);
  });

  test.each(WITHHELD)("prints %s with --result", async (mark) => {
    const result = await cli(["show", "16", "--json", "--result"], routes());

    expect(result.stdout).toContain(mark);
  });

  test("does not tell that the result is withheld on a terminal", async () => {
    const result = await cli(["show", "16", "--json"], routes(), {
      outIsTty: true,
    });

    expect(JSON.parse(result.stdout).reviewResultWithheld).toBeUndefined();
  });
});

describe("afktory show outside a terminal", () => {
  test.each(WITHHELD)("does not print %s", async (mark) => {
    const result = await cli(["show", "16"], routes());

    expect(result.stdout).not.toContain(mark);
  });

  test("tells in place of the reply of a finding that it was not printed", async () => {
    const result = await cli(["show", "16"], routes());

    expect(result.stdout).toContain(
      "  答えは端末でないため表示していません。端末で afktory show 16 を開いて読んでください\n",
    );
  });
});

describe("afktory show outside a terminal with two answers to findings", () => {
  test("tells once that the answers were not printed", async () => {
    const entries = [...ENTRIES, { ...ENTRIES[0], id: "e-2" }];
    const result = await cli(
      ["show", "16"],
      routes([
        run({
          changeRequest: {
            entries,
            requestedAt: "2026-12-04T00:45:00.000Z",
            notice: null,
          },
        }),
      ]),
    );

    expect(result.stdout.split("答えは端末でないため").length - 1).toBe(1);
  });
});

describe("afktory show outside a terminal with an answer to an entry that has a finding record", () => {
  test("does not print the answer although the kind is not the finding kind", async () => {
    const result = await cli(
      ["show", "16"],
      routes([
        run({
          changeRequest: {
            entries: [{ ...ENTRIES[0], kind: "review_comment" }],
            requestedAt: "2026-12-04T00:45:00.000Z",
            notice: null,
          },
        }),
      ]),
    );

    expect(result.stdout).not.toContain("MARK-entry-reply");
  });
});

describe("afktory show --json on a terminal or with --result, as it is", () => {
  test("prints the item and the runs as they are on a terminal", async () => {
    const result = await cli(["show", "16", "--json"], routes(), {
      outIsTty: true,
    });

    expect(JSON.parse(result.stdout)).toEqual({
      item: DETAIL,
      runs: [SHOWN_RUN],
    });
  });

  test("prints the item and the runs as they are with --result", async () => {
    const result = await cli(["show", "16", "--json", "--result"], routes());

    expect(JSON.parse(result.stdout)).toEqual({
      item: DETAIL,
      runs: [SHOWN_RUN],
    });
  });
});

describe("afktory show on a terminal or with --result", () => {
  test.each(["MARK-fix-reply", "MARK-review-summary", "MARK-entry-reply"])(
    "prints %s on a terminal",
    async (mark) => {
      const result = await cli(["show", "16"], routes(), { outIsTty: true });

      expect(result.stdout).toContain(mark);
    },
  );

  test.each(["MARK-fix-reply", "MARK-review-summary", "MARK-entry-reply"])(
    "prints %s with --result",
    async (mark) => {
      const result = await cli(["show", "16", "--result"], routes());

      expect(result.stdout).toContain(mark);
    },
  );
});
