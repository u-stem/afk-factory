import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import {
  acknowledgeIssueChanges,
  addWorkItem,
  type AddWorkItemBody,
  addWorkItemWithImages,
  approveGateDocument,
  approvePush,
  cancelWorkItem,
  closeAndCancelWorkItem,
  closeAndRetryWorkItem,
  completeNoChange,
  confirmWorkItem,
  continueWorkItem,
  decideLeftoverIssue,
  deleteWorkItem,
  type DesignApproval,
  fetchCiFileContent,
  fetchCiFiles,
  fetchDesignMockup,
  fetchFinishedWorkItems,
  fetchFinishedWorks,
  fetchLeftoverIssues,
  fetchOpenMatches,
  fetchRecording,
  fetchRepositorySetups,
  fetchRunLog,
  fetchRuns,
  fetchScreenshot,
  fetchScreenshotMockup,
  fetchWorkItem,
  fetchWorkItemImage,
  fetchWorkItems,
  holdWorkItem,
  moveWorkItem,
  pauseWorkItem,
  recordCloseReason,
  redoGateDocument,
  redoMockup,
  releaseWorkItem,
  removeWorkItemImage,
  requestChanges,
  requestConflictResolution,
  requestMergedAudit,
  requestRereview,
  requestReviewPost,
  restoreWorkItem,
  resumeWorkItem,
  retryWorkItem,
  uncancelWorkItem,
  updateWorkItem,
  withdrawChangeRequest,
} from "@/client/features/work-items/api/work-items-api";
import { RequestFailure } from "@/client/lib/request-failure";

const ID = "item-1";
const RUN = "run-1";
const IMAGE = "image-1";

afterEach(() => {
  mock.restore();
});

// JSON として読めない本文を表す印。
const NOT_JSON = Symbol("not json");

// 状態と本文の答え。`undefined` は本文なし、`NOT_JSON` は JSON でない本文である。
function answerOf(status: number, body?: unknown): Response {
  if (body === undefined) return new Response(null, { status });
  if (body === NOT_JSON) return new Response("<html></html>", { status });
  return Response.json(body, { status });
}

// `fetch` を、決まった答えを返すものに替える。"network" は、通信が届かなかったことを表す。
function stubFetch(answer: Response | "network") {
  const stub = Object.assign(
    async (): Promise<Response> => {
      if (answer === "network") throw new TypeError("Failed to fetch");
      return answer;
    },
    { preconnect: globalThis.fetch.preconnect },
  );
  return spyOn(globalThis, "fetch").mockImplementation(stub);
}

// 失敗した約束の理由を返す。
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (error: unknown) => error,
  );
}

type Call = () => Promise<unknown>;

// 操作の名前、状態、本文、期待する結果。
type Case = readonly [string, Call, number, unknown, unknown];

// 操作ごとに、状態と本文と期待する結果の組を、表の行にする。
function rowsOf(
  operations: readonly (readonly [string, Call])[],
  cases: readonly (readonly [number, unknown, unknown])[],
): Case[] {
  return operations.flatMap(([name, call]) =>
    cases.map(([status, body, expected]): Case => [
      name,
      call,
      status,
      body,
      expected,
    ]),
  );
}

const SERVER = { ok: false, reason: "server" };
const NOT_FOUND = { ok: false, reason: "not_found" };
const CONFLICT = { ok: false, reason: "conflict" };

describe("operations on an item that change its state", () => {
  const operations = [
    ["holdWorkItem", () => holdWorkItem(ID)],
    ["releaseWorkItem", () => releaseWorkItem(ID)],
    ["pauseWorkItem", () => pauseWorkItem(ID)],
    ["resumeWorkItem", () => resumeWorkItem(ID)],
    ["cancelWorkItem", () => cancelWorkItem(ID)],
    ["uncancelWorkItem", () => uncancelWorkItem(ID)],
    ["retryWorkItem", () => retryWorkItem(ID)],
    ["recordCloseReason", () => recordCloseReason(ID, RUN, "defect")],
  ] as const;

  test.each(
    rowsOf(operations, [
      [204, undefined, { ok: true }],
      [404, undefined, NOT_FOUND],
      [409, undefined, CONFLICT],
      [400, undefined, SERVER],
      [500, undefined, SERVER],
    ]),
  )("%s answers %d with %j", async (_name, call, status, body, expected) => {
    stubFetch(answerOf(status, body));

    expect<unknown>(await call()).toEqual(expected);
  });

  test.each(operations)(
    "%s turns a failed request into network",
    async (_name, call) => {
      stubFetch("network");

      expect<unknown>(await call()).toEqual({ ok: false, reason: "network" });
    },
  );
});

describe("operations on an item that do not return a conflict", () => {
  const operations = [
    ["deleteWorkItem", () => deleteWorkItem(ID)],
    ["restoreWorkItem", () => restoreWorkItem(ID)],
    ["removeWorkItemImage", () => removeWorkItemImage(ID, IMAGE)],
  ] as const;

  test.each(
    rowsOf(operations, [
      [204, undefined, { ok: true }],
      [404, undefined, NOT_FOUND],
      [409, undefined, SERVER],
      [500, undefined, SERVER],
    ]),
  )("%s answers %d with %j", async (_name, call, status, body, expected) => {
    stubFetch(answerOf(status, body));

    expect<unknown>(await call()).toEqual(expected);
  });

  test.each(operations)(
    "%s turns a failed request into network",
    async (_name, call) => {
      stubFetch("network");

      expect<unknown>(await call()).toEqual({ ok: false, reason: "network" });
    },
  );
});

describe("withdrawChangeRequest and acknowledgeIssueChanges", () => {
  test.each(
    rowsOf(
      [["withdrawChangeRequest", () => withdrawChangeRequest(ID)]],
      [
        [204, undefined, { ok: true }],
        [404, undefined, NOT_FOUND],
        [409, undefined, CONFLICT],
        [500, undefined, SERVER],
      ],
    ),
  )("%s answers %d with %j", async (_name, call, status, body, expected) => {
    stubFetch(answerOf(status, body));

    expect<unknown>(await call()).toEqual(expected);
  });

  test.each(
    rowsOf(
      [
        [
          "acknowledgeIssueChanges",
          () => acknowledgeIssueChanges(ID, "2026-12-17T00:00:00Z"),
        ],
      ],
      [
        [204, undefined, { ok: true }],
        [404, undefined, NOT_FOUND],
        [400, undefined, SERVER],
        [500, undefined, SERVER],
      ],
    ),
  )("%s answers %d with %j", async (_name, call, status, body, expected) => {
    stubFetch(answerOf(status, body));

    expect<unknown>(await call()).toEqual(expected);
  });
});

describe("moveWorkItem", () => {
  test.each([
    [204, { ok: true }],
    [404, CONFLICT],
    [409, CONFLICT],
    [400, SERVER],
    [500, SERVER],
  ])("answers %d with %j", async (status, expected) => {
    stubFetch(answerOf(status));

    expect<unknown>(await moveWorkItem(ID, null)).toEqual(expected);
  });

  test("turns a failed request into network", async () => {
    stubFetch("network");

    expect<unknown>(await moveWorkItem(ID, null)).toEqual({
      ok: false,
      reason: "network",
    });
  });
});

// 400 の本文が `errors` の並びを持たないとき、`invalid` ではなく `server` にする。
const MALFORMED_FIELD_ERRORS: readonly (readonly [string, unknown])[] = [
  ["null", null],
  ["an empty object", {}],
  ["an array", []],
  ["errors that is not an array", { errors: "x" }],
  ["a body that is not JSON", NOT_JSON],
];

const FIELD_ERRORS = [{ field: "title", code: "required" }] as const;

const BODY: AddWorkItemBody = {
  title: "t",
  kind: "feature",
  description: "",
  productId: null,
  repository: null,
  hold: false,
  causedBy: null,
};

describe("operations that read the field errors of a 400", () => {
  const operations = [
    ["addWorkItem", () => addWorkItem(BODY)],
    ["updateWorkItem", () => updateWorkItem(ID, { title: "x" })],
    ["requestChanges", () => requestChanges(ID, "x")],
    ["continueWorkItem", () => continueWorkItem(ID, "input-1", "")],
    [
      "redoGateDocument (requirements)",
      () => redoGateDocument("requirements", ID, RUN, "d", "n"),
    ],
    [
      "redoGateDocument (design)",
      () => redoGateDocument("design", ID, RUN, "d", "n"),
    ],
    [
      "redoMockup",
      () => redoMockup(ID, RUN, { digest: "d", note: "n", places: [] }),
    ],
  ] as const;

  test.each(
    operations.flatMap(([name, call]) =>
      MALFORMED_FIELD_ERRORS.map(
        ([shape, body]): readonly [string, Call, string, unknown] => [
          name,
          call,
          shape,
          body,
        ],
      ),
    ),
  )(
    "%s answers a 400 whose body is %s with server",
    async (_name, call, _shape, body) => {
      stubFetch(answerOf(400, body));

      expect<unknown>(await call()).toEqual(SERVER);
    },
  );

  test.each(operations)(
    "%s answers a well-formed 400 with invalid",
    async (_name, call) => {
      stubFetch(answerOf(400, { errors: FIELD_ERRORS }));

      expect<unknown>(await call()).toEqual({
        ok: false,
        reason: "invalid",
        errors: FIELD_ERRORS,
      });
    },
  );

  test.each(operations)(
    "%s turns a failed request into network",
    async (_name, call) => {
      stubFetch("network");

      expect<unknown>(await call()).toEqual({ ok: false, reason: "network" });
    },
  );

  test.each(operations)("%s answers a 500 with server", async (_name, call) => {
    stubFetch(answerOf(500));

    expect<unknown>(await call()).toEqual(SERVER);
  });
});

describe("addWorkItem", () => {
  test("returns the id of the added item", async () => {
    stubFetch(answerOf(201, { id: "new-1" }));

    expect<unknown>(await addWorkItem(BODY)).toEqual({ ok: true, id: "new-1" });
  });

  test("answers a 201 whose body is not JSON with server", async () => {
    stubFetch(answerOf(201, NOT_JSON));

    expect<unknown>(await addWorkItem(BODY)).toEqual(SERVER);
  });
});

describe("addWorkItemWithImages", () => {
  const IMAGES = [new File(["1"], "a.png"), new File(["2"], "b.png")];

  test("sends the item and the images in order, and returns the ID", async () => {
    const sent = stubFetch(answerOf(201, { id: ID }));

    expect<unknown>(await addWorkItemWithImages(BODY, IMAGES)).toEqual({
      ok: true,
      id: ID,
    });
    const [url, init] = sent.mock.calls[0] ?? [];
    expect(url).toBe("/api/work-items/with-images");
    const form = await new Response(init?.body).formData();
    expect(form.get("item")).toBe(JSON.stringify(BODY));
    const names = form
      .getAll("image")
      .map((image) => (image instanceof File ? image.name : image));
    expect(names).toEqual(["a.png", "b.png"]);
  });

  test("returns the errors of the images", async () => {
    const errors = [{ field: "images", index: 0, code: "unsupported_type" }];
    stubFetch(answerOf(400, { errors }));

    expect<unknown>(await addWorkItemWithImages(BODY, IMAGES)).toEqual({
      ok: false,
      reason: "invalid",
      errors,
    });
  });

  test.each([
    ["500", answerOf(500), SERVER],
    ["413", answerOf(413), SERVER],
    ["no answer", "network" as const, { ok: false, reason: "network" }],
  ])(
    "returns the reason when the images are not saved (%s)",
    async (_case, answer, expected) => {
      stubFetch(answer);

      expect<unknown>(await addWorkItemWithImages(BODY, IMAGES)).toEqual(
        expected,
      );
    },
  );
});

describe("updateWorkItem", () => {
  test.each([
    [204, { ok: true }],
    [404, NOT_FOUND],
  ])("answers %d with %j", async (status, expected) => {
    stubFetch(answerOf(status));

    expect<unknown>(await updateWorkItem(ID, { title: "x" })).toEqual(expected);
  });
});

// 409 の本文を、`strict` で読む操作。本文が JSON として読めなければ、`server` にする。
describe("operations that read a 409 strictly", () => {
  test("requestChanges returns the reason of the 409", async () => {
    stubFetch(answerOf(409, { reason: "change_request_full" }));

    expect<unknown>(await requestChanges(ID, "x")).toEqual({
      ok: false,
      reason: "conflict",
      conflict: "change_request_full",
    });
  });

  test("requestChanges returns an unknown reason as undefined", async () => {
    stubFetch(answerOf(409, null));

    expect<unknown>(await requestChanges(ID, "x")).toEqual({
      ok: false,
      reason: "conflict",
      conflict: undefined,
    });
  });

  test("requestChanges answers a 409 that is not JSON with server", async () => {
    stubFetch(answerOf(409, NOT_JSON));

    expect<unknown>(await requestChanges(ID, "x")).toEqual(SERVER);
  });

  test("requestConflictResolution returns the reason of the 409", async () => {
    stubFetch(answerOf(409, { reason: "not_conflicting" }));

    expect<unknown>(await requestConflictResolution(ID)).toEqual({
      ok: false,
      reason: "conflict",
      conflict: "not_conflicting",
    });
  });

  test("requestConflictResolution answers a 409 that is not JSON with server", async () => {
    stubFetch(answerOf(409, NOT_JSON));

    expect<unknown>(await requestConflictResolution(ID)).toEqual(SERVER);
  });

  test.each([
    [204, undefined, { ok: true }],
    [404, undefined, NOT_FOUND],
    [400, undefined, SERVER],
    [500, undefined, SERVER],
  ])(
    "requestConflictResolution answers %d with %j",
    async (status, body, expected) => {
      stubFetch(answerOf(status, body));

      expect<unknown>(await requestConflictResolution(ID)).toEqual(expected);
    },
  );

  test("requestConflictResolution turns a failed request into network", async () => {
    stubFetch("network");

    expect<unknown>(await requestConflictResolution(ID)).toEqual({
      ok: false,
      reason: "network",
    });
  });
});

describe("retryWorkItem", () => {
  test("tells that the item was split into children", async () => {
    stubFetch(answerOf(409, { reason: "split_not_retryable" }));

    expect(await retryWorkItem(ID)).toEqual({
      ok: false,
      reason: "split_not_retryable",
    });
  });

  test.each([
    ["another reason", { reason: "not_retryable" }],
    ["a body that is not JSON", NOT_JSON],
  ])("answers a 409 with %s with conflict", async (_, body) => {
    stubFetch(answerOf(409, body));

    expect(await retryWorkItem(ID)).toEqual({ ok: false, reason: "conflict" });
  });
});

// 409 の本文を、`tolerant` で読む操作。本文が JSON として読めなくても、`conflict` にする。
describe("operations that read a 409 tolerantly", () => {
  const operations = [
    ["confirmWorkItem", () => confirmWorkItem(ID, RUN), "run_changed"],
    ["requestReviewPost", () => requestReviewPost(ID, RUN), "head_moved"],
    ["requestRereview", () => requestRereview(ID), "label_missing"],
    [
      "continueWorkItem",
      () => continueWorkItem(ID, "input-1", ""),
      "input_request_changed",
    ],
    [
      "completeNoChange",
      () => completeNoChange(ID, "input-1", false),
      "work_changed",
    ],
    [
      "decideLeftoverIssue",
      () => decideLeftoverIssue(ID, "close"),
      "issue_in_other_repository",
    ],
    [
      "closeAndRetryWorkItem",
      () => closeAndRetryWorkItem(ID, "defect", 1),
      "pr_changed",
    ],
    [
      "closeAndCancelWorkItem",
      () => closeAndCancelWorkItem(ID, "defect", 1),
      "pr_changed",
    ],
  ] as const;

  test.each(operations)(
    "%s returns the reason of the 409",
    async (_name, call, reason) => {
      stubFetch(answerOf(409, { reason }));

      expect<unknown>(await call()).toEqual({
        ok: false,
        reason: "conflict",
        conflict: reason,
      });
    },
  );

  test.each(operations)(
    "%s answers a 409 that is not JSON with conflict",
    async (_name, call) => {
      stubFetch(answerOf(409, NOT_JSON));

      expect<unknown>(await call()).toMatchObject({
        ok: false,
        reason: "conflict",
      });
    },
  );

  test.each(operations)(
    "%s answers a 409 whose body is null with conflict",
    async (_name, call) => {
      stubFetch(answerOf(409, null));

      expect<unknown>(await call()).toMatchObject({
        ok: false,
        reason: "conflict",
      });
    },
  );

  test.each(
    rowsOf(
      operations.map(([name, call]) => [name, call] as const),
      [
        [204, undefined, { ok: true }],
        [404, undefined, NOT_FOUND],
        [400, undefined, SERVER],
        [500, undefined, SERVER],
      ],
    ),
  )("%s answers %d with %j", async (_name, call, status, body, expected) => {
    stubFetch(answerOf(status, body));

    expect<unknown>(await call()).toEqual(expected);
  });

  test.each(operations)(
    "%s turns a failed request into network",
    async (_name, call) => {
      stubFetch("network");

      expect<unknown>(await call()).toEqual({ ok: false, reason: "network" });
    },
  );
});

describe("the 503 of the operations that close a pull request", () => {
  const operations = [
    ["closeAndRetryWorkItem", () => closeAndRetryWorkItem(ID, "defect", 1)],
    ["closeAndCancelWorkItem", () => closeAndCancelWorkItem(ID, "defect", 1)],
  ] as const;

  test.each(
    rowsOf(operations, [
      [503, { code: "close_failed" }, { ok: false, reason: "close_failed" }],
      [
        503,
        { code: "close_unconfirmed" },
        { ok: false, reason: "close_unconfirmed" },
      ],
      [503, { code: "other" }, SERVER],
      [503, null, SERVER],
      [503, NOT_JSON, SERVER],
    ]),
  )(
    "%s answers a 503 with %j as %j",
    async (_name, call, status, body, expected) => {
      stubFetch(answerOf(status, body));

      expect<unknown>(await call()).toEqual(expected);
    },
  );
});

describe("requestMergedAudit", () => {
  test.each([
    [201, { id: "audit-1", number: 12 }, { ok: true }],
    [404, undefined, NOT_FOUND],
    [400, undefined, SERVER],
    [500, undefined, SERVER],
  ])("answers %d with %j", async (status, body, expected) => {
    stubFetch(answerOf(status, body));

    expect<unknown>(await requestMergedAudit(ID)).toEqual(expected);
  });

  test("returns the reason of a 409", async () => {
    stubFetch(answerOf(409, { reason: "already_audited" }));

    expect<unknown>(await requestMergedAudit(ID)).toEqual({
      ok: false,
      reason: "conflict",
      conflict: "already_audited",
    });
  });

  test("answers a 409 that is not JSON with a refusal of the state", async () => {
    stubFetch(answerOf(409, NOT_JSON));

    expect<unknown>(await requestMergedAudit(ID)).toEqual({
      ok: false,
      reason: "conflict",
      conflict: "not_auditable",
    });
  });

  test("turns a failed request into network", async () => {
    stubFetch("network");

    expect<unknown>(await requestMergedAudit(ID)).toEqual({
      ok: false,
      reason: "network",
    });
  });
});

describe("requestRereview", () => {
  test.each([
    [204, undefined, { ok: true }],
    [404, undefined, NOT_FOUND],
    [400, undefined, SERVER],
    [500, undefined, SERVER],
    [503, { code: "read_failed" }, { ok: false, reason: "read_failed" }],
    [503, { code: "other" }, SERVER],
  ])("answers %d with %j as %j", async (status, body, expected) => {
    stubFetch(answerOf(status, body));

    expect<unknown>(await requestRereview(ID)).toEqual(expected);
  });
});

describe("the 503 of requestReviewPost", () => {
  test.each([
    [{ code: "read_failed" }, { ok: false, reason: "read_failed" }],
    [{ code: "other" }, SERVER],
    [NOT_JSON, SERVER],
  ])("answers a 503 with %j as %j", async (body, expected) => {
    stubFetch(answerOf(503, body));

    expect<unknown>(await requestReviewPost(ID, RUN)).toEqual(expected);
  });
});

describe("approvePush and approveGateDocument", () => {
  const operations = [
    ["approvePush", () => approvePush(ID, RUN, "head")],
    [
      "approveGateDocument (requirements)",
      () => approveGateDocument("requirements", ID, RUN, "d"),
    ],
    [
      "approveGateDocument (design)",
      () => approveGateDocument("design", ID, RUN, "d"),
    ],
  ] as const;

  test.each(
    rowsOf(operations, [
      [200, undefined, { ok: true }],
      [404, undefined, NOT_FOUND],
      [409, undefined, { ok: false, reason: "stale" }],
      [400, undefined, SERVER],
      [500, undefined, SERVER],
    ]),
  )("%s answers %d with %j", async (_name, call, status, body, expected) => {
    stubFetch(answerOf(status, body));

    expect<unknown>(await call()).toEqual(expected);
  });

  test.each(operations)(
    "%s turns a failed request into network",
    async (_name, call) => {
      stubFetch("network");

      expect<unknown>(await call()).toEqual({ ok: false, reason: "network" });
    },
  );

  test.each<[string, DesignApproval, unknown]>([
    [
      "with the requirements shown beside the design",
      { requirementsDigest: "r", answers: [] },
      { digest: "d", requirementsDigest: "r" },
    ],
    [
      "with the answers of the person",
      { answers: [{ question: 1, answer: "MIT" }] },
      { digest: "d", answers: [{ question: 1, answer: "MIT" }] },
    ],
    ["for the design alone", { answers: [] }, { digest: "d" }],
  ])("sends the digests %s", async (_case, design, body) => {
    const fetch = stubFetch(answerOf(200, undefined));

    await approveGateDocument("design", ID, RUN, "d", design);

    const sent = fetch.mock.calls[0]?.[1]?.body;
    expect<unknown>(typeof sent === "string" ? JSON.parse(sent) : sent).toEqual(
      body,
    );
  });
});

describe.each([
  ["redoGateDocument", () => redoGateDocument("design", ID, RUN, "d", "n")],
  [
    "redoMockup",
    () => redoMockup(ID, RUN, { digest: "d", note: "n", places: [] }),
  ],
] as const)("%s", (_name, call) => {
  test.each([
    [200, undefined, { ok: true }],
    [404, undefined, NOT_FOUND],
    [
      409,
      { reason: "worktree_missing" },
      { ok: false, reason: "worktree_missing" },
    ],
    [409, null, { ok: false, reason: "stale" }],
    [409, NOT_JSON, { ok: false, reason: "stale" }],
    [500, undefined, SERVER],
  ])("answers %d with %j as %j", async (status, body, expected) => {
    stubFetch(answerOf(status, body));

    expect<unknown>(await call()).toEqual(expected);
  });
});

describe("the reads that throw", () => {
  test.each([
    ["fetchWorkItem", () => fetchWorkItem(ID), { id: ID }, { id: ID }],
    ["fetchRuns", () => fetchRuns(ID), { items: [{ id: RUN }] }, [{ id: RUN }]],
    [
      "fetchRunLog",
      () => fetchRunLog(ID, RUN),
      { entries: [] },
      { entries: [] },
    ],
    ["fetchWorkItems", () => fetchWorkItems(), { items: [] }, { items: [] }],
    [
      "fetchRepositorySetups",
      () => fetchRepositorySetups(),
      { items: [{ repository: "a/b" }] },
      [{ repository: "a/b" }],
    ],
    [
      "fetchLeftoverIssues",
      () => fetchLeftoverIssues(),
      { items: [{ id: "a" }] },
      [{ id: "a" }],
    ],
    [
      "fetchFinishedWorkItems",
      () => fetchFinishedWorkItems({ limit: 10, productId: undefined }),
      { items: [], hasMore: false },
      { items: [], hasMore: false },
    ],
    [
      "fetchFinishedWorkItems (a product)",
      () => fetchFinishedWorkItems({ limit: 10, productId: "p-1" }),
      { items: [], hasMore: false },
      { items: [], hasMore: false },
    ],
    [
      "fetchFinishedWorks",
      () => fetchFinishedWorks({ limit: 10, productId: "p-1", filter: [] }),
      { works: [], hasMore: false },
      { works: [], hasMore: false },
    ],
    [
      "fetchOpenMatches",
      () => fetchOpenMatches([]),
      { ids: ["a"] },
      new Set(["a"]),
    ],
    ["fetchCiFiles", () => fetchCiFiles(ID, RUN), { files: [] }, { files: [] }],
    [
      "fetchDesignMockup",
      () => fetchDesignMockup(ID, RUN, new AbortController().signal),
      { html: "<p>Hi</p>" },
      "<p>Hi</p>",
    ],
    [
      "fetchScreenshotMockup",
      () => fetchScreenshotMockup(ID, RUN, new AbortController().signal),
      { html: "<p>Hi</p>" },
      "<p>Hi</p>",
    ],
  ])("%s returns the body of a 200", async (_name, call, body, expected) => {
    stubFetch(answerOf(200, body));

    expect<unknown>(await call()).toEqual(expected);
  });

  test.each([
    ["fetchWorkItem", () => fetchWorkItem(ID)],
    ["fetchRuns", () => fetchRuns(ID)],
    ["fetchRunLog", () => fetchRunLog(ID, RUN)],
    ["fetchCiFiles", () => fetchCiFiles(ID, RUN)],
    [
      "fetchRecording",
      () => fetchRecording(ID, RUN, new AbortController().signal),
    ],
    [
      "fetchDesignMockup",
      () => fetchDesignMockup(ID, RUN, new AbortController().signal),
    ],
    [
      "fetchScreenshot",
      () => fetchScreenshot(ID, RUN, 1, "wide", new AbortController().signal),
    ],
    [
      "fetchScreenshotMockup",
      () => fetchScreenshotMockup(ID, RUN, new AbortController().signal),
    ],
    [
      "fetchWorkItemImage",
      () => fetchWorkItemImage(ID, IMAGE, new AbortController().signal),
    ],
  ])("%s returns undefined for a 404", async (_name, call) => {
    stubFetch(answerOf(404));

    expect<unknown>(await call()).toBeUndefined();
  });

  test("fetchWorkItemImage returns the image of a 200", async () => {
    stubFetch(new Response("image"));

    const image = await fetchWorkItemImage(
      ID,
      IMAGE,
      new AbortController().signal,
    );

    expect(await image?.text()).toBe("image");
  });

  test("fetchWorkItemImage passes the signal that stops the request", async () => {
    const sent = stubFetch(answerOf(404));
    const { signal } = new AbortController();

    await fetchWorkItemImage(ID, IMAGE, signal);

    expect(sent.mock.calls[0]?.[1]?.signal).toBe(signal);
  });

  test("fetchRecording returns the video of a 200", async () => {
    stubFetch(new Response("video"));

    const video = await fetchRecording(ID, RUN, new AbortController().signal);

    expect(await video?.text()).toBe("video");
  });

  test("fetchRecording passes the signal that stops the request", async () => {
    const sent = stubFetch(answerOf(404));
    const { signal } = new AbortController();

    await fetchRecording(ID, RUN, signal);

    expect(sent.mock.calls[0]?.[1]?.signal).toBe(signal);
  });

  test("fetchDesignMockup passes the signal that stops the request", async () => {
    const sent = stubFetch(answerOf(404));
    const { signal } = new AbortController();

    await fetchDesignMockup(ID, RUN, signal);

    expect(sent.mock.calls[0]?.[1]?.signal).toBe(signal);
  });

  test("fetchScreenshot reads the image of the screen and the width", async () => {
    const sent = stubFetch(new Response("image"));
    const { signal } = new AbortController();

    const image = await fetchScreenshot(ID, RUN, 2, "narrow", signal);

    expect(await image?.text()).toBe("image");
    expect(sent.mock.calls[0]?.[0]).toBe(
      `/api/work-items/${ID}/runs/${RUN}/screenshots/2/narrow`,
    );
    expect(sent.mock.calls[0]?.[1]?.signal).toBe(signal);
  });

  test("fetchScreenshotMockup passes the signal that stops the request", async () => {
    const sent = stubFetch(answerOf(404));
    const { signal } = new AbortController();

    await fetchScreenshotMockup(ID, RUN, signal);

    expect(sent.mock.calls[0]?.[1]?.signal).toBe(signal);
  });

  test("fetchCiFiles returns undefined for a 409", async () => {
    stubFetch(answerOf(409));

    expect<unknown>(await fetchCiFiles(ID, RUN)).toBeUndefined();
  });

  test.each([
    ["fetchWorkItem", () => fetchWorkItem(ID)],
    ["fetchRuns", () => fetchRuns(ID)],
    ["fetchRunLog", () => fetchRunLog(ID, RUN)],
    ["fetchWorkItems", () => fetchWorkItems()],
    ["fetchRepositorySetups", () => fetchRepositorySetups()],
    ["fetchLeftoverIssues", () => fetchLeftoverIssues()],
    [
      "fetchRecording",
      () => fetchRecording(ID, RUN, new AbortController().signal),
    ],
    [
      "fetchDesignMockup",
      () => fetchDesignMockup(ID, RUN, new AbortController().signal),
    ],
    [
      "fetchScreenshot",
      () => fetchScreenshot(ID, RUN, 1, "wide", new AbortController().signal),
    ],
    [
      "fetchScreenshotMockup",
      () => fetchScreenshotMockup(ID, RUN, new AbortController().signal),
    ],
    [
      "fetchWorkItemImage",
      () => fetchWorkItemImage(ID, IMAGE, new AbortController().signal),
    ],
    [
      "fetchFinishedWorkItems",
      () => fetchFinishedWorkItems({ limit: 10, productId: undefined }),
    ],
    [
      "fetchFinishedWorks",
      () => fetchFinishedWorks({ limit: 10, productId: undefined, filter: [] }),
    ],
    ["fetchOpenMatches", () => fetchOpenMatches([])],
  ])("%s throws a RequestFailure for a 500", async (_name, call) => {
    stubFetch(answerOf(500));

    expect<unknown>(await rejectionOf(call())).toBeInstanceOf(RequestFailure);
  });

  test.each([
    ["fetchWorkItem", () => fetchWorkItem(ID)],
    ["fetchWorkItems", () => fetchWorkItems()],
  ])(
    "%s throws a RequestFailure when the request does not reach the server",
    async (_name, call) => {
      stubFetch("network");

      expect<unknown>(await rejectionOf(call())).toBeInstanceOf(RequestFailure);
    },
  );

  test("fetchCiFiles throws for a 500", async () => {
    stubFetch(answerOf(500));

    expect<unknown>(await rejectionOf(fetchCiFiles(ID, RUN))).toEqual(
      new Error("Failed to load the CI files: 500"),
    );
  });
});

describe("fetchCiFileContent", () => {
  const call = () => fetchCiFileContent(ID, RUN, "a.yml", "head");

  test("returns the content of a 200", async () => {
    stubFetch(answerOf(200, { base: null, head: "x" }));

    expect<unknown>(await call()).toEqual({ base: null, head: "x" });
  });

  test.each([
    [413, { kind: "too_large" }],
    [404, { kind: "stale" }],
    [409, { kind: "stale" }],
    [400, { kind: "failed", reason: "server" }],
    [500, { kind: "failed", reason: "server" }],
  ])("answers %d with %j", async (status, expected) => {
    stubFetch(answerOf(status));

    expect<unknown>(await call()).toEqual(expected);
  });

  test("answers a 200 whose body is not JSON as a failed network", async () => {
    stubFetch(answerOf(200, NOT_JSON));

    expect<unknown>(await call()).toEqual({
      kind: "failed",
      reason: "network",
    });
  });

  test("turns a failed request into a failed network", async () => {
    stubFetch("network");

    expect<unknown>(await call()).toEqual({
      kind: "failed",
      reason: "network",
    });
  });
});

test.each([
  [
    undefined,
    [{ field: "routine", is: false }],
    { filter: '[{"field":"routine","is":false}]' },
  ],
  ["p-1", [], { filter: "[]", productId: "p-1" }],
] as const)(
  "asks for the finished works (%p, %j)",
  async (productId, filter, expected) => {
    const fetch = stubFetch(answerOf(200, { works: [], hasMore: false }));

    await fetchFinishedWorks({ limit: 10, productId, filter });

    const sent = fetch.mock.calls[0]?.[0];
    if (typeof sent !== "string") throw new Error("No URL was sent");
    expect(
      Object.fromEntries(new URL(sent, "http://localhost").searchParams),
    ).toEqual({ limit: "10", ...expected });
  },
);

test("asks for the open items that match", async () => {
  const fetch = stubFetch(answerOf(200, { ids: [] }));

  await fetchOpenMatches([{ field: "issue", is: true }]);

  const sent = fetch.mock.calls[0]?.[0];
  if (typeof sent !== "string") throw new Error("No URL was sent");
  expect(
    Object.fromEntries(new URL(sent, "http://localhost").searchParams),
  ).toEqual({ filter: '[{"field":"issue","is":true}]' });
});

describe("searching the finished items", () => {
  test("sends the words", async () => {
    const fetch = stubFetch(answerOf(200, { items: [], hasMore: false }));

    await fetchFinishedWorkItems({
      limit: 8,
      productId: undefined,
      search: "csv",
    });

    const sent = fetch.mock.calls[0]?.[0];
    if (typeof sent !== "string") throw new Error("No URL was sent");
    expect(new URL(sent, "http://localhost").search).toBe(
      "?limit=8&search=csv",
    );
  });

  test.each([
    [
      "fetchFinishedWorkItems",
      (signal: AbortSignal) =>
        fetchFinishedWorkItems({ limit: 8, productId: undefined }, signal),
    ],
    ["fetchWorkItems", (signal: AbortSignal) => fetchWorkItems(signal)],
  ])("%s hands the signal to the request", async (_name, call) => {
    const fetch = stubFetch(answerOf(200, { items: [] }));
    const { signal } = new AbortController();

    await call(signal);

    expect(fetch.mock.calls[0]?.[1]?.signal).toBe(signal);
  });
});
