import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type Mock,
  spyOn,
  test,
} from "bun:test";

import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import type { ListedRun } from "@/server/application/list-runs";
import type { Run } from "@/server/application/ports/run-repository";
import type { CiExposureView } from "@/server/domain/ci-exposure";
import type { ConfigDraft } from "@/server/domain/config-draft";
import {
  EXTENSION_RECORD_KINDS,
  EXTENSION_STAGES,
} from "@/server/domain/extension";
import {
  DEFAULT_FACTORY_SETTINGS,
  validateFactorySettingsChanges,
} from "@/server/domain/factory-settings";
import type { Metrics, MetricsPeriod } from "@/server/domain/metrics";
import type { FieldError } from "@/server/domain/validation";
import { type ApiUseCases, createApi } from "@/server/presentation/api";

const ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";
const LOGIN_COMMAND = "CLAUDE_CONFIG_DIR=/data/login claude auth login";
const CREATED_AT = new Date("2026-12-01T09:00:00.123Z");
const UPDATED_AT = new Date("2026-12-01T10:30:00.456Z");
const HOST = { Host: "127.0.0.1:3000" };
const ANCHOR = "0192ce07-8c4f-7d66-afec-2482b5c9b03d";
const REPOSITORY_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03e";

// 判断が要る CI の状態と、その応答の形。
const CI_VIEW: CiExposureView = {
  state: "needs_decision",
  findings: [{ kind: "repository_secret", name: "NPM_TOKEN" }],
  findingsKey: "key-a",
  checkedAt: new Date("2026-12-01T09:00:00.123Z"),
  acceptedAt: null,
};
const CI_RESPONSE = {
  state: "needs_decision",
  findings: [{ kind: "repository_secret", name: "NPM_TOKEN" }],
  findingsKey: "key-a",
  checkedAt: "2026-12-01T09:00:00.123Z",
  acceptedAt: null,
};

// まだ調べていない CI の状態と、その応答の形。
const UNCHECKED_VIEW: CiExposureView = {
  state: "unchecked",
  findings: [],
  findingsKey: "[]",
  checkedAt: null,
  acceptedAt: null,
};
const UNCHECKED_RESPONSE = {
  state: "unchecked",
  findings: [],
  findingsKey: "[]",
  checkedAt: null,
  acceptedAt: null,
};

const RUN_ID = "0192ce07-8c4f-7d66-afec-2482b5c9b040";
const STARTED_AT = new Date("2026-12-04T09:00:00.000Z");
const FINISHED_AT = new Date("2026-12-04T09:40:00.000Z");
const SHA = "a".repeat(40);

// 進行中の実行。終わりの時刻と拡張の記録は、まだない。
const RUNNING_RUN: Run = {
  id: RUN_ID,
  workItemId: ID,
  attempt: 1,
  repository: "acme/blog",
  branch: "feature/afk-12",
  startedAt: STARTED_AT,
  startSha: null,
  phase: "preparing",
  fixCount: 0,
  result: "running",
  failureKind: null,
  failureDetail: null,
  failedCheck: null,
  finishedAt: null,
  activeMs: 0,
  costUsd: 0,
  sessionId: null,
  prNumber: null,
  prUrl: null,
  extensions: null,
  pauseReason: null,
  pausedAt: null,
  resumeAt: null,
  resumeRequestedAt: null,
  pausedMs: 0,
  defaultBranch: null,
  heldSha: null,
  heldAt: null,
  pushAllowedSha: null,
  pushAllowedAt: null,
  closeReason: null,
  humanCommitCount: null,
  setupDraft: null,
  setupVersion: 0,
  setupApproval: null,
  setupNotice: null,
  setupVerification: null,
};

// 実行のタブに並べる形の、進行中の実行。PR はまだない。
const LISTED_RUN: ListedRun = { ...RUNNING_RUN, prClosed: false };

const EXTENSION_RECORD = [
  {
    kind: "instructions",
    name: "instructions.md",
    stage: "factory",
    sha: null,
  },
  { kind: "skill", name: "lint", stage: "repository", sha: SHA },
];

const HELD_HEAD = "b".repeat(40);
const CI_FILE_LIST = {
  head: HELD_HEAD,
  files: [
    {
      path: ".github/workflows/ci.yml",
      change: "modified",
      kind: "file",
      modeChange: null,
      added: 1,
      deleted: 1,
      binary: false,
      large: false,
      link: null,
      submodule: null,
    },
  ],
  omitted: 0,
} as const;

type AddInput = Parameters<ApiUseCases["addWorkItem"]>[0];
type AddEntry = Parameters<ApiUseCases["addWorkItem"]>[1];
type UpdateCall = Parameters<ApiUseCases["updateWorkItem"]>;

const METRICS: Metrics = {
  pullRequestCount: 2,
  mergedCount: 1,
  closedCount: 1,
  closeReasonCounts: {
    intent: 0,
    approach: 1,
    defect: 0,
    too_big: 0,
    other: 0,
    unset: 0,
  },
  mergedWithoutHumanCommits: { numerator: 0, denominator: 2 },
  humanCommitTotal: 1,
  uncountedMergeCount: 0,
  averageFixCount: 0,
  stoppedRuns: { numerator: 1, denominator: 4 },
  retryCount: 1,
  medianMsToPullRequest: 60_000,
  costUsdPerMerge: null,
  activeMsPerMerge: null,
};

function fakeUseCases(overrides: Partial<ApiUseCases> = {}): ApiUseCases {
  return {
    addWorkItem: () => ({ ok: true, value: { id: ID } }),
    listWorkItems: () => ({
      items: [],
      doneCount: 0,
      doneCountByProduct: new Map(),
    }),
    listFinishedWorkItems: () => ({ items: [], hasMore: false }),
    getWorkItem: () => undefined,
    updateWorkItem: () => ({ ok: true }),
    deleteWorkItem: () => ({ ok: true }),
    restoreWorkItem: () => ({ ok: true }),
    moveWorkItem: () => ({ ok: true }),
    addProduct: () => ({ ok: true, value: { id: ID } }),
    listProducts: () => [],
    listRepositorySetups: () => [],
    getProduct: () => undefined,
    renameProduct: () => ({ ok: true }),
    deleteProduct: () => ({ ok: true }),
    restoreProduct: () => ({ ok: true }),
    addRepository: async () => ({ ok: true, value: { id: REPOSITORY_ID } }),
    removeRepository: () => ({ ok: true }),
    restoreRepository: async () => ({ ok: true }),
    recheckCiExposure: async () => ({ ok: true, value: CI_VIEW }),
    recheckRepository: async () => ({ ok: true }),
    acceptCiExposure: () => ({ ok: true, value: CI_VIEW }),
    redraftPreparation: () => ({ ok: true }),
    requestDraft: () => ({ ok: true }),
    dismissPreparation: () => ({ ok: true }),
    approvePreparation: () => ({ ok: true }),
    cancelVerification: () => ({ ok: true }),
    listRepositoryCandidates: async () => ({
      ok: true,
      value: { fetchedAt: CREATED_AT, candidates: [] },
    }),
    getFactory: async () => ({
      settings: DEFAULT_FACTORY_SETTINGS,
      login: { loggedIn: false, expiresAt: null, command: LOGIN_COMMAND },
      usage: null,
      running: false,
      preparing: null,
      idleReason: null,
      inReviewCount: 0,
      preparationsInReview: 0,
      pausedCount: 0,
      configsUnread: false,
      usageLimitEndsAtMs: null,
      fixLimit: 2,
      blocked: [],
      attention: [],
    }),
    updateFactorySettings: () => ({
      ok: true,
      value: DEFAULT_FACTORY_SETTINGS,
    }),
    listRuns: () => [],
    retryWorkItem: async () => ({ ok: true }),
    pauseWorkItem: () => ({ ok: true }),
    holdWorkItem: () => ({ ok: true }),
    releaseWorkItem: () => ({ ok: true }),
    resumeWorkItem: () => ({ ok: true }),
    cancelWorkItem: () => ({ ok: true }),
    uncancelWorkItem: async () => ({ ok: true }),
    listCiFiles: async () => ({ ok: true, value: CI_FILE_LIST }),
    readCiFile: async () => ({
      ok: true,
      value: {
        kind: "text",
        before: "on: push\n",
        after: "on: pull_request\n",
      },
    }),
    approvePush: async () => ({ ok: true }),
    approveDraft: () => ({ ok: true }),
    recordCloseReason: () => ({ ok: true }),
    getMetrics: () => METRICS,
    ...overrides,
  };
}

type Init = {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
};

// 状態と本文を1つの値にまとめ、1つのアサーションで確かめる。
async function send(
  useCases: ApiUseCases,
  path: string,
  init: Init = {},
): Promise<{ status: number; body: unknown }> {
  const response = await createApi(useCases).request(path, {
    ...init,
    headers: { ...HOST, ...init.headers },
  });
  return { status: response.status, body: await response.json() };
}

function post(body: string): Init {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  };
}

function patch(body: string, contentType = "application/json"): Init {
  return {
    method: "PATCH",
    headers: { "Content-Type": contentType },
    body,
  };
}

function remove(headers: Readonly<Record<string, string>> = {}): Init {
  return { method: "DELETE", headers };
}

function restore(body = "{}", contentType = "application/json"): Init {
  return {
    method: "POST",
    headers: { "Content-Type": contentType },
    body,
  };
}

function move(body: string, contentType = "application/json"): Init {
  return {
    method: "POST",
    headers: { "Content-Type": contentType },
    body,
  };
}

// 204 は本文を持たないので、状態だけを返す。
async function statusOf(
  useCases: ApiUseCases,
  path: string,
  init: Init,
): Promise<number> {
  const response = await createApi(useCases).request(path, {
    ...init,
    headers: { ...HOST, ...init.headers },
  });
  return response.status;
}

const VALID_BODY = {
  title: "Add a work item",
  kind: "feature",
  description: "",
};

describe("GET /api/work-items", () => {
  test("returns the summaries in order", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [
          {
            id: ID,
            source: "mcp",
            number: 12,
            title: "Add a work item",
            kind: "feature",
            status: "todo",
            position: 0,
            createdAt: CREATED_AT,
            effectiveProductId: null,
            finishedAt: null,
            repository: null,
            run: null,
            startBlocker: null,
            effectiveRepository: null,
            preparation: null,
          },
        ],
        doneCount: 0,
        doneCountByProduct: new Map(),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: ID,
            number: 12,
            kind: "feature",
            title: "Add a work item",
            source: "mcp",
            status: "todo",
            productId: null,
            createdAt: "2026-12-01T09:00:00.123Z",
            finishedAt: null,
            run: null,
            startBlocker: null,
            repository: null,
            preparation: null,
          },
        ],
        doneCount: 0,
        doneCountByProduct: {},
      },
    });
  });

  test("returns only the summary of the latest run", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [
          {
            id: ID,
            source: "ui",
            number: 12,
            title: "Add a work item",
            kind: "feature",
            status: "failed",
            position: 0,
            createdAt: CREATED_AT,
            effectiveProductId: null,
            finishedAt: null,
            repository: "acme/blog",
            run: {
              ...RUNNING_RUN,
              phase: "fixing",
              fixCount: 1,
              result: "failed",
              failureKind: "checks_failed",
              failureDetail: "detail",
              finishedAt: FINISHED_AT,
              activeMs: 480_000,
              prNumber: 7,
              prUrl: "https://github.com/acme/blog/pull/7",
              pauseReason: null,
              resumeRequested: false,
              pausedMs: 0,
            },
            startBlocker: null,
            effectiveRepository: "acme/blog",
            preparation: null,
          },
        ],
        doneCount: 0,
        doneCountByProduct: new Map(),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: ID,
            number: 12,
            kind: "feature",
            title: "Add a work item",
            source: "ui",
            status: "failed",
            productId: null,
            createdAt: "2026-12-01T09:00:00.123Z",
            finishedAt: null,
            run: {
              phase: "fixing",
              fixCount: 1,
              result: "failed",
              failureKind: "checks_failed",
              startedAt: "2026-12-04T09:00:00.000Z",
              prNumber: 7,
              prUrl: "https://github.com/acme/blog/pull/7",
              pauseReason: null,
              resumeRequested: false,
              activeMs: 480_000,
              pausedMs: 0,
              resumesAt: null,
            },
            startBlocker: null,
            repository: "acme/blog",
            preparation: null,
          },
        ],
        doneCount: 0,
        doneCountByProduct: {},
      },
    });
  });

  test("returns the start blocker of a waiting item", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [
          {
            id: ID,
            source: "ui",
            number: 12,
            title: "Add a work item",
            kind: "feature",
            status: "todo",
            position: 0,
            createdAt: CREATED_AT,
            effectiveProductId: null,
            finishedAt: null,
            repository: null,
            run: null,
            startBlocker: "no_product",
            effectiveRepository: null,
            preparation: null,
          },
        ],
        doneCount: 0,
        doneCountByProduct: new Map(),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toMatchObject({
      body: { items: [{ startBlocker: "no_product" }] },
    });
  });
});

describe("GET /api/work-items counts", () => {
  test("returns the number of finished items in all and per product", async () => {
    const useCases = fakeUseCases({
      listWorkItems: () => ({
        items: [],
        doneCount: 5,
        doneCountByProduct: new Map([[ID, 3]]),
      }),
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toEqual({
      status: 200,
      body: { items: [], doneCount: 5, doneCountByProduct: { [ID]: 3 } },
    });
  });
});

describe("GET /api/work-items/done", () => {
  // 受けた問い合わせを記録し、1件の終わった項目を返す。
  function setUp() {
    const queries: Parameters<ApiUseCases["listFinishedWorkItems"]>[0][] = [];
    const useCases = fakeUseCases({
      listFinishedWorkItems: (query) => {
        queries.push(query);
        return {
          items: [
            {
              id: ID,
              source: "mcp",
              number: 12,
              title: "Add a work item",
              kind: "feature",
              status: "done",
              position: 0,
              createdAt: CREATED_AT,
              effectiveProductId: null,
              finishedAt: FINISHED_AT,
              repository: null,
              run: null,
              startBlocker: null,

              preparation: null,
            },
          ],
          hasMore: true,
        };
      },
    });
    return { useCases, queries };
  }

  test("returns the finished items and whether more follow", async () => {
    const { useCases } = setUp();

    const result = await send(useCases, "/api/work-items/done");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: ID,
            number: 12,
            kind: "feature",
            title: "Add a work item",
            source: "mcp",
            status: "done",
            productId: null,
            createdAt: "2026-12-01T09:00:00.123Z",
            finishedAt: "2026-12-04T09:40:00.000Z",
            run: null,
            startBlocker: null,
            preparation: null,
          },
        ],
        hasMore: true,
      },
    });
  });

  test("reads 50 items of every product by default", async () => {
    const { useCases, queries } = setUp();

    await send(useCases, "/api/work-items/done");

    expect(queries).toEqual([{ limit: 50, productId: undefined }]);
  });

  test("passes the limit and the product", async () => {
    const { useCases, queries } = setUp();

    await send(useCases, `/api/work-items/done?limit=100&productId=${ANCHOR}`);

    expect(queries).toEqual([{ limit: 100, productId: ANCHOR }]);
  });

  test.each([
    ["zero", "limit=0", "limit"],
    ["negative", "limit=-1", "limit"],
    ["fraction", "limit=1.5", "limit"],
    ["not a number", "limit=many", "limit"],
    ["over the maximum", "limit=1001", "limit"],
    ["product not an id", "productId=store", "productId"],
  ])("rejects a malformed query (%s)", async (_case, query, field) => {
    const { useCases } = setUp();

    const result = await send(useCases, `/api/work-items/done?${query}`);

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field, code: "invalid_type" }] },
    });
  });

  test("accepts the maximum limit", async () => {
    const { useCases, queries } = setUp();

    await send(useCases, "/api/work-items/done?limit=1000");

    expect(queries).toEqual([{ limit: 1000, productId: undefined }]);
  });
});

describe("GET /api/work-items/:id", () => {
  test("returns the whole item", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "mcp",
        number: 12,
        title: "Add a work item",
        kind: "bug",
        description: "Line 1\nLine 2",
        productId: null,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: "no_product",
        preparation: null,
        configIssues: null,
        canceledMidRun: true,
        status: "todo",
        position: 4,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toEqual({
      status: 200,
      body: {
        id: ID,
        number: 12,
        kind: "bug",
        title: "Add a work item",
        description: "Line 1\nLine 2",
        source: "mcp",
        status: "todo",
        productId: null,
        repository: null,
        startBlocker: "no_product",
        preparation: null,
        configIssues: null,
        canceledMidRun: true,
        createdAt: "2026-12-01T09:00:00.123Z",
        updatedAt: "2026-12-01T10:30:00.456Z",
      },
    });
  });

  test("returns the effective product, not the raw one", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "todo",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: ID,
        effectiveProductId: null,
        repository: null,
        effectiveRepository: null,
        startBlocker: null,
        preparation: null,
        configIssues: null,
        canceledMidRun: false,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toMatchObject({ status: 200, body: { productId: null } });
  });

  test("returns the repository to use, not the chosen one", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "todo",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: ANCHOR,
        effectiveProductId: ANCHOR,
        repository: "acme/gone",
        effectiveRepository: "acme/web",
        startBlocker: null,
        preparation: null,
        configIssues: null,
        canceledMidRun: false,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toMatchObject({
      status: 200,
      body: { repository: "acme/web" },
    });
  });

  test("returns where the repository config is malformed", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        source: "ui",
        number: 1,
        title: "Add a work item",
        kind: "bug",
        description: "",
        status: "todo",
        position: 0,
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        productId: ANCHOR,
        effectiveProductId: ANCHOR,
        repository: null,
        effectiveRepository: "acme/web",
        startBlocker: "invalid_config",
        preparation: null,
        configIssues: {
          items: [
            { kind: "json" },
            { kind: "shape", path: "checks", problem: "empty" },
          ],
          omitted: 2,
        },
        canceledMidRun: false,
      }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`);

    expect(result).toMatchObject({
      status: 200,
      body: {
        configIssues: {
          items: [
            { kind: "json" },
            { kind: "shape", path: "checks", problem: "empty" },
          ],
          omitted: 2,
        },
      },
    });
  });

  test.each([
    ["unknown id", ID],
    ["id that is not a UUID", "not-a-uuid"],
  ])("returns 404 (%s)", async (_case, id) => {
    const result = await send(fakeUseCases(), `/api/work-items/${id}`);

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("does not look up an id that is not a UUID", async () => {
    const requested: string[] = [];
    const useCases = fakeUseCases({
      getWorkItem: (id) => {
        requested.push(id);
        return undefined;
      },
    });

    await send(useCases, "/api/work-items/not-a-uuid");

    expect(requested).toEqual([]);
  });
});

describe("POST /api/work-items", () => {
  test("returns 201 and the id", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items",
      post(JSON.stringify(VALID_BODY)),
    );

    expect(result).toEqual({ status: 201, body: { id: ID } });
  });

  test("passes the body to the use case with an empty description by default", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });
    const { description: _description, ...withoutDescription } = VALID_BODY;

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify(withoutDescription)),
    );

    expect(received).toEqual([
      { ...VALID_BODY, description: "", productId: null, repository: null },
    ]);
  });

  test("adds the item as one from the screen", async () => {
    const entries: AddEntry[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (_input, entry) => {
        entries.push(entry);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(useCases, "/api/work-items", post(JSON.stringify(VALID_BODY)));

    expect(entries).toEqual([{ source: "ui" }]);
  });

  test("adds the item as one from the CLI when the body says so", async () => {
    const entries: AddEntry[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (_input, entry) => {
        entries.push(entry);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, source: "cli" })),
    );

    expect(entries).toEqual([{ source: "cli" }]);
  });

  test("adds the item on hold when the body asks for it", async () => {
    const entries: AddEntry[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (_input, entry) => {
        entries.push(entry);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, hold: true })),
    );

    expect(entries).toEqual([{ source: "ui", status: "on_hold" }]);
  });

  test("does not pass the hold flag to the use case as input", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, source: "cli", hold: true })),
    );

    expect(received).toEqual([
      { ...VALID_BODY, productId: null, repository: null },
    ]);
  });

  test("ignores the status sent in the body", async () => {
    const entries: AddEntry[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (_input, entry) => {
        entries.push(entry);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, status: "on_hold" })),
    );

    expect(entries).toEqual([{ source: "ui" }]);
  });

  test.each([
    ["the MCP entry", "mcp"],
    ["the screen", "ui"],
    ["an unknown entry", "api"],
  ])(
    "returns 400 when the body names %s as the source",
    async (_case, source) => {
      const result = await send(
        fakeUseCases(),
        "/api/work-items",
        post(JSON.stringify({ ...VALID_BODY, source })),
      );

      expect(result).toEqual({
        status: 400,
        body: { errors: [{ field: "source", code: "invalid_type" }] },
      });
    },
  );

  test("returns 400 when hold is not a boolean", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, hold: "yes" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "hold", code: "invalid_type" }] },
    });
  });

  test("passes the sent repository to the use case", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(
        JSON.stringify({
          ...VALID_BODY,
          productId: ANCHOR,
          repository: "acme/web",
        }),
      ),
    );

    expect(received.map((input) => input.repository)).toEqual(["acme/web"]);
  });

  test("passes the sent product to the use case", async () => {
    const received: AddInput[] = [];
    const useCases = fakeUseCases({
      addWorkItem: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, productId: ANCHOR })),
    );

    expect(received.map((input) => input.productId)).toEqual([ANCHOR]);
  });

  test("returns 400 for a product that is not a UUID", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items",
      post(JSON.stringify({ ...VALID_BODY, productId: "product-a" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "productId", code: "invalid_type" }] },
    });
  });

  test("returns 400 with the errors from the rules", async () => {
    const useCases = fakeUseCases({
      addWorkItem: () => ({
        ok: false,
        errors: [
          { field: "title", code: "too_long", max: 200 },
          { field: "kind", code: "invalid_value" },
        ],
      }),
    });

    const result = await send(
      useCases,
      "/api/work-items",
      post(JSON.stringify(VALID_BODY)),
    );

    expect(result).toEqual({
      status: 400,
      body: {
        errors: [
          { field: "title", code: "too_long", max: 200 },
          { field: "kind", code: "invalid_value" },
        ],
      },
    });
  });

  test.each([
    ["title is a number", { ...VALID_BODY, title: 1 }, ["title"]],
    ["body is an array", [], [""]],
    ["body is null", null, [""]],
    [
      "description is a number",
      { ...VALID_BODY, description: 1 },
      ["description"],
    ],
    [
      "repository is a number",
      { ...VALID_BODY, repository: 1 },
      ["repository"],
    ],
  ])(
    "returns 400 for a body of the wrong shape (%s)",
    async (_case, body, fields) => {
      const result = await send(
        fakeUseCases(),
        "/api/work-items",
        post(JSON.stringify(body)),
      );

      expect(result).toEqual({
        status: 400,
        body: {
          errors: fields.map((field) => ({ field, code: "invalid_type" })),
        },
      });
    },
  );

  test("returns 400 for a body that is not JSON", async () => {
    const result = await send(fakeUseCases(), "/api/work-items", post("{"));

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "", code: "invalid_type" }] },
    });
  });
});

describe("PATCH /api/work-items/:id", () => {
  test("returns 204 after a change", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ title: "New" })),
    );

    expect(status).toBe(204);
  });

  test.each([
    ["product", ANCHOR],
    ["undecided", null],
  ])("passes a body with only the product (%s)", async (_case, productId) => {
    const calls: UpdateCall[] = [];
    const useCases = fakeUseCases({
      updateWorkItem: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ productId })),
    );

    expect(calls).toEqual([[ID, { productId }]]);
  });

  test.each([
    ["repository", "acme/web"],
    ["no repository", null],
  ])(
    "passes a body with only the repository (%s)",
    async (_case, repository) => {
      const calls: UpdateCall[] = [];
      const useCases = fakeUseCases({
        updateWorkItem: (...call) => {
          calls.push(call);
          return { ok: true };
        },
      });

      await statusOf(
        useCases,
        `/api/work-items/${ID}`,
        patch(JSON.stringify({ repository })),
      );

      expect(calls).toEqual([[ID, { repository }]]);
    },
  );

  test("passes the id and only the sent fields to the use case", async () => {
    const calls: UpdateCall[] = [];
    const useCases = fakeUseCases({
      updateWorkItem: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ kind: "bug", extra: 1 })),
    );

    expect(calls).toEqual([[ID, { kind: "bug" }]]);
  });

  test("returns 400 with the errors from the rules", async () => {
    const useCases = fakeUseCases({
      updateWorkItem: () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "title", code: "required" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ title: "" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "title", code: "required" }] },
    });
  });

  test.each([
    ["no fields", "{}", [{ field: "", code: "invalid_type" }]],
    ["wrong type", '{"title":1}', [{ field: "title", code: "invalid_type" }]],
    ["not JSON", "{", [{ field: "", code: "invalid_type" }]],
  ])("returns 400 for a malformed body (%s)", async (_case, body, errors) => {
    const result = await send(
      fakeUseCases(),
      `/api/work-items/${ID}`,
      patch(body),
    );

    expect(result).toEqual({ status: 400, body: { errors } });
  });

  test("returns 404 when the item is missing", async () => {
    const useCases = fakeUseCases({
      updateWorkItem: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ title: "New" })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 404 for an id that is not a UUID before reading the body", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items/not-a-uuid",
      patch("{"),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("does not call the use case for an id that is not a UUID", async () => {
    const calls: UpdateCall[] = [];
    const useCases = fakeUseCases({
      updateWorkItem: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await send(
      useCases,
      "/api/work-items/not-a-uuid",
      patch(JSON.stringify({ title: "New" })),
    );

    expect(calls).toEqual([]);
  });

  test("rejects a body that is not JSON by its content type", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}`,
      patch(JSON.stringify({ title: "New" }), "text/plain"),
    );

    expect(status).toBe(415);
  });
});

describe("DELETE /api/work-items/:id", () => {
  test("returns 204 after deleting", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}`,
      remove(),
    );

    expect(status).toBe(204);
  });

  test("passes the id to the use case", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      deleteWorkItem: (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await statusOf(useCases, `/api/work-items/${ID}`, remove());

    expect(ids).toEqual([ID]);
  });

  test("returns 404 when the item is missing", async () => {
    const useCases = fakeUseCases({
      deleteWorkItem: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(useCases, `/api/work-items/${ID}`, remove());

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("does not call the use case for an id that is not a UUID", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      deleteWorkItem: (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await send(useCases, "/api/work-items/not-a-uuid", remove());

    expect(ids).toEqual([]);
  });

  test("rejects a delete from another site", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/work-items/${ID}`,
      remove({ Origin: "http://example.com" }),
    );

    expect(result).toEqual({ status: 403, body: { error: "Forbidden" } });
  });
});

describe("POST /api/work-items/:id/restore", () => {
  test("returns 204 after restoring", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}/restore`,
      restore(),
    );

    expect(status).toBe(204);
  });

  test("passes the id to the use case", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      restoreWorkItem: (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await statusOf(useCases, `/api/work-items/${ID}/restore`, restore());

    expect(ids).toEqual([ID]);
  });

  test("returns 404 when the item is gone", async () => {
    const useCases = fakeUseCases({
      restoreWorkItem: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/work-items/${ID}/restore`,
      restore(),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("does not call the use case for an id that is not a UUID", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      restoreWorkItem: (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await send(useCases, "/api/work-items/not-a-uuid/restore", restore());

    expect(ids).toEqual([]);
  });

  test("rejects a restore without a JSON content type", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}/restore`,
      restore("{}", "text/plain"),
    );

    expect(status).toBe(415);
  });

  test("returns 400 for a body that is not an object", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/work-items/${ID}/restore`,
      restore("1"),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "", code: "invalid_type" }] },
    });
  });
});

describe("POST /api/work-items/:id/move", () => {
  const path = `/api/work-items/${ID}/move`;

  test("returns 204 after moving", async () => {
    const status = await statusOf(
      fakeUseCases(),
      path,
      move(JSON.stringify({ afterId: ANCHOR })),
    );

    expect(status).toBe(204);
  });

  test.each([[ANCHOR], [null]])(
    "passes the id and the anchor %p to the use case",
    async (afterId) => {
      const calls: [string, string | null][] = [];
      const useCases = fakeUseCases({
        moveWorkItem: (id, anchor) => {
          calls.push([id, anchor]);
          return { ok: true };
        },
      });

      await statusOf(useCases, path, move(JSON.stringify({ afterId })));

      expect(calls).toEqual([[ID, afterId]]);
    },
  );

  test("returns 404 when the item is gone", async () => {
    const useCases = fakeUseCases({
      moveWorkItem: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      path,
      move(JSON.stringify({ afterId: ANCHOR })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 409 when the anchor is gone", async () => {
    const useCases = fakeUseCases({
      moveWorkItem: () => ({ ok: false, reason: "anchor_not_found" }),
    });

    const result = await send(
      useCases,
      path,
      move(JSON.stringify({ afterId: ANCHOR })),
    );

    expect(result).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "anchor_not_found" },
    });
  });

  test("does not call the use case for an id that is not a UUID", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      moveWorkItem: (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await send(
      useCases,
      "/api/work-items/not-a-uuid/move",
      move(JSON.stringify({ afterId: ANCHOR })),
    );

    expect(ids).toEqual([]);
  });

  test("returns 404 for an id that is not a UUID before reading the body", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items/not-a-uuid/move",
      move("1"),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("rejects a move without a JSON content type", async () => {
    const status = await statusOf(
      fakeUseCases(),
      path,
      move(JSON.stringify({ afterId: ANCHOR }), "text/plain"),
    );

    expect(status).toBe(415);
  });

  test.each([
    ["a body that is not an object", "1", ""],
    ["a body without afterId", "{}", "afterId"],
    [
      "an afterId that is not a UUID",
      JSON.stringify({ afterId: "not-a-uuid" }),
      "afterId",
    ],
    [
      "an afterId that is the item itself",
      JSON.stringify({ afterId: ID }),
      "afterId",
    ],
  ])("returns 400 for %s", async (_name, body, field) => {
    const result = await send(fakeUseCases(), path, move(body));

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field, code: "invalid_type" }] },
    });
  });
});

describe("GET /api/products", () => {
  test("returns the products in order", async () => {
    const useCases = fakeUseCases({
      listProducts: () => [
        { id: ID, name: "afk-factory", repositories: ["acme/api", "acme/web"] },
        { id: ANCHOR, name: "ブログ", repositories: [] },
      ],
    });

    const result = await send(useCases, "/api/products");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: ID,
            name: "afk-factory",
            repositories: ["acme/api", "acme/web"],
          },
          { id: ANCHOR, name: "ブログ", repositories: [] },
        ],
      },
    });
  });
});

describe("GET /api/repository-setups", () => {
  test("returns what the add dialog needs per repository", async () => {
    const useCases = fakeUseCases({
      listRepositorySetups: () => [
        {
          productId: ID,
          repository: "acme/docs",
          config: "missing",
          setupInProgress: false,
        },
        {
          productId: ID,
          repository: "acme/web",
          config: "unknown",
          setupInProgress: true,
        },
      ],
    });

    const result = await send(useCases, "/api/repository-setups");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            productId: ID,
            repository: "acme/docs",
            config: "missing",
            setupInProgress: false,
          },
          {
            productId: ID,
            repository: "acme/web",
            config: "unknown",
            setupInProgress: true,
          },
        ],
      },
    });
  });
});

describe("POST /api/products", () => {
  test("returns 201 and the id", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/products",
      post(JSON.stringify({ name: "ブログ" })),
    );

    expect(result).toEqual({ status: 201, body: { id: ID } });
  });

  test("passes the name to the use case", async () => {
    const received: { name: string }[] = [];
    const useCases = fakeUseCases({
      addProduct: (input) => {
        received.push(input);
        return { ok: true, value: { id: ID } };
      },
    });

    await send(
      useCases,
      "/api/products",
      post(JSON.stringify({ name: "ブログ", extra: 1 })),
    );

    expect(received).toEqual([{ name: "ブログ" }]);
  });

  test("returns 400 with the errors from the rules", async () => {
    const useCases = fakeUseCases({
      addProduct: () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", code: "too_long", max: 100 }],
      }),
    });

    const result = await send(
      useCases,
      "/api/products",
      post(JSON.stringify({ name: "ブログ" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "name", code: "too_long", max: 100 }] },
    });
  });

  test("returns 409 for a name taken by an alive product", async () => {
    const useCases = fakeUseCases({
      addProduct: () => ({
        ok: false,
        reason: "conflict",
        errors: [{ field: "name", code: "name_taken" }],
      }),
    });

    const result = await send(
      useCases,
      "/api/products",
      post(JSON.stringify({ name: "ブログ" })),
    );

    expect(result).toEqual({
      status: 409,
      body: { errors: [{ field: "name", code: "name_taken" }] },
    });
  });
});

describe("GET /api/products/:id", () => {
  test("returns the product with its repositories", async () => {
    const useCases = fakeUseCases({
      getProduct: (id) => ({
        id,
        name: "ブログ",
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        repositories: [
          {
            id: REPOSITORY_ID,
            fullName: "acme/blog-web",
            githubId: null,
            ci: CI_VIEW,
            preparation: null,
            blocker: {
              kind: "access",
              reason: "no_push",
              checkedAt: CREATED_AT,
            },
          },
        ],
        workItemCount: 3,
      }),
    });

    const result = await send(useCases, `/api/products/${ID}`);

    expect(result).toEqual({
      status: 200,
      body: {
        id: ID,
        name: "ブログ",
        createdAt: "2026-12-01T09:00:00.123Z",
        updatedAt: "2026-12-01T10:30:00.456Z",
        repositories: [
          {
            id: REPOSITORY_ID,
            fullName: "acme/blog-web",
            githubId: null,
            ci: CI_RESPONSE,
            preparation: null,
            blocker: {
              kind: "access",
              reason: "no_push",
              checkedAt: "2026-12-01T09:00:00.123Z",
            },
          },
        ],
        workItemCount: 3,
      },
    });
  });

  test("returns a repository that was never checked with null times", async () => {
    const useCases = fakeUseCases({
      getProduct: (id) => ({
        id,
        name: "ブログ",
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        repositories: [
          {
            id: REPOSITORY_ID,
            fullName: "acme/blog-web",
            githubId: null,
            ci: UNCHECKED_VIEW,
            preparation: null,
            blocker: null,
          },
        ],
        workItemCount: 0,
      }),
    });

    const result = await send(useCases, `/api/products/${ID}`);

    expect(result.body).toMatchObject({
      repositories: [{ ci: UNCHECKED_RESPONSE }],
    });
  });

  test("returns the preparation of a repository", async () => {
    const preparation = {
      kind: "dismissed",
      id: ANCHOR,
      version: 2,
    } as const;
    const useCases = fakeUseCases({
      getProduct: (id) => ({
        id,
        name: "ブログ",
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
        repositories: [
          {
            id: REPOSITORY_ID,
            fullName: "acme/blog-web",
            githubId: null,
            ci: UNCHECKED_VIEW,
            preparation,
            blocker: null,
          },
        ],
        workItemCount: 0,
      }),
    });

    const result = await send(useCases, `/api/products/${ID}`);

    expect(result.body).toMatchObject({ repositories: [{ preparation }] });
  });

  test.each([
    ["unknown id", ID],
    ["id that is not a UUID", "not-a-uuid"],
  ])("returns 404 (%s)", async (_case, id) => {
    const result = await send(fakeUseCases(), `/api/products/${id}`);

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("does not look up an id that is not a UUID", async () => {
    const requested: string[] = [];
    const useCases = fakeUseCases({
      getProduct: (id) => {
        requested.push(id);
        return undefined;
      },
    });

    await send(useCases, "/api/products/not-a-uuid");

    expect(requested).toEqual([]);
  });
});

describe("PATCH /api/products/:id", () => {
  test("returns 204 after renaming", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/products/${ID}`,
      patch(JSON.stringify({ name: "日記" })),
    );

    expect(status).toBe(204);
  });

  test("passes the id and the name to the use case", async () => {
    const calls: Parameters<ApiUseCases["renameProduct"]>[] = [];
    const useCases = fakeUseCases({
      renameProduct: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/products/${ID}`,
      patch(JSON.stringify({ name: "日記" })),
    );

    expect(calls).toEqual([[ID, { name: "日記" }]]);
  });

  test("returns 400 with the errors from the rules", async () => {
    const useCases = fakeUseCases({
      renameProduct: () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "name", code: "required" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}`,
      patch(JSON.stringify({ name: "" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "name", code: "required" }] },
    });
  });

  test("returns 409 for a name taken by another product", async () => {
    const useCases = fakeUseCases({
      renameProduct: () => ({
        ok: false,
        reason: "conflict",
        errors: [{ field: "name", code: "name_taken" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}`,
      patch(JSON.stringify({ name: "日記" })),
    );

    expect(result).toEqual({
      status: 409,
      body: { errors: [{ field: "name", code: "name_taken" }] },
    });
  });

  test("returns 404 when the product is missing", async () => {
    const useCases = fakeUseCases({
      renameProduct: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}`,
      patch(JSON.stringify({ name: "日記" })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("DELETE /api/products/:id", () => {
  test("returns 204 after deleting", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/products/${ID}`,
      remove(),
    );

    expect(status).toBe(204);
  });

  test("returns 404 when the product is missing", async () => {
    const useCases = fakeUseCases({
      deleteProduct: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(useCases, `/api/products/${ID}`, remove());

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("POST /api/products/:id/restore", () => {
  test("returns 204 after restoring", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/products/${ID}/restore`,
      restore(),
    );

    expect(status).toBe(204);
  });

  test("returns 404 when the product is gone", async () => {
    const useCases = fakeUseCases({
      restoreProduct: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/restore`,
      restore(),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 409 when an alive product has the name", async () => {
    const useCases = fakeUseCases({
      restoreProduct: () => ({
        ok: false,
        reason: "conflict",
        errors: [{ field: "name", code: "name_taken" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/restore`,
      restore(),
    );

    expect(result).toEqual({
      status: 409,
      body: { errors: [{ field: "name", code: "name_taken" }] },
    });
  });
});

describe("POST /api/products/:id/repositories", () => {
  test("returns 201 and the id", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/products/${ID}/repositories`,
      post(JSON.stringify({ githubId: "R_kgDOabc" })),
    );

    expect(result).toEqual({ status: 201, body: { id: REPOSITORY_ID } });
  });

  test("passes the product and the id to the use case", async () => {
    const calls: Parameters<ApiUseCases["addRepository"]>[] = [];
    const useCases = fakeUseCases({
      addRepository: async (...call) => {
        calls.push(call);
        return { ok: true, value: { id: REPOSITORY_ID } };
      },
    });

    await send(
      useCases,
      `/api/products/${ID}/repositories`,
      post(JSON.stringify({ githubId: "R_kgDOabc" })),
    );

    expect(calls).toEqual([[ID, { githubId: "R_kgDOabc" }]]);
  });

  test.each([
    ["missing id", {}],
    ["id with a space", { githubId: "R 1" }],
    ["old body", { repository: "acme/blog-web" }],
  ])(
    "returns 400 on the repository field for a bad body (%s)",
    async (_case, body) => {
      const result = await send(
        fakeUseCases(),
        `/api/products/${ID}/repositories`,
        post(JSON.stringify(body)),
      );

      expect(result).toEqual({
        status: 400,
        body: { errors: [{ field: "repository", code: "invalid_type" }] },
      });
    },
  );

  test("returns 400 for a repository it may not use", async () => {
    const useCases = fakeUseCases({
      addRepository: async () => ({
        ok: false,
        reason: "invalid",
        errors: [{ field: "repository", code: "no_push" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories`,
      post(JSON.stringify({ githubId: "R_1" })),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "repository", code: "no_push" }] },
    });
  });

  test("returns 503 when gh cannot be used", async () => {
    const useCases = fakeUseCases({
      addRepository: async () => ({
        ok: false,
        reason: "unavailable",
        errors: [{ field: "repository", code: "gh_network" }],
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories`,
      post(JSON.stringify({ githubId: "R_1" })),
    );

    expect(result).toEqual({
      status: 503,
      body: { errors: [{ field: "repository", code: "gh_network" }] },
    });
  });

  test("returns 404 when the product is gone", async () => {
    const useCases = fakeUseCases({
      addRepository: async () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories`,
      post(JSON.stringify({ githubId: "R_1" })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("DELETE /api/products/:id/repositories/:repositoryId", () => {
  test("returns 204 after removing", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      remove(),
    );

    expect(status).toBe(204);
  });

  test("passes the product and the repository to the use case", async () => {
    const calls: Parameters<ApiUseCases["removeRepository"]>[] = [];
    const useCases = fakeUseCases({
      removeRepository: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      remove(),
    );

    expect(calls).toEqual([[ID, REPOSITORY_ID, { confirmed: false }]]);
  });

  test("returns 404 when the repository is missing", async () => {
    const useCases = fakeUseCases({
      removeRepository: () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      remove(),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 404 for a repository id that is not a UUID", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/products/${ID}/repositories/not-a-uuid`,
      remove(),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("passes the confirmation in the body", async () => {
    const calls: Parameters<ApiUseCases["removeRepository"]>[] = [];
    const useCases = fakeUseCases({
      removeRepository: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: true }),
      },
    );

    expect(calls).toEqual([[ID, REPOSITORY_ID, { confirmed: true }]]);
  });

  test("returns 409 with in_use when an item holds work on it", async () => {
    const useCases = fakeUseCases({
      removeRepository: () => ({ ok: false, reason: "in_use" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      remove(),
    );

    expect(result).toEqual({ status: 409, body: { code: "in_use" } });
  });

  test("returns 409 with the count when it needs a confirmation", async () => {
    const useCases = fakeUseCases({
      removeRepository: () => ({
        ok: false,
        reason: "confirm_required",
        workItemCount: 3,
      }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      remove(),
    );

    expect(result).toEqual({
      status: 409,
      body: { code: "confirm_required", workItemCount: 3 },
    });
  });

  test("returns 400 for a confirmation that is not a boolean", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/products/${ID}/repositories/${REPOSITORY_ID}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmed: "yes" }),
      },
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "confirmed", code: "invalid_type" }] },
    });
  });
});

describe("POST /api/products/:id/repositories/restore", () => {
  test("returns 204 after registering it again", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/products/${ID}/repositories/restore`,
      post(JSON.stringify({ githubId: "R_1" })),
    );

    expect(status).toBe(204);
  });

  test.each([
    ["by id", { githubId: "R_1" }],
    ["by name for a row without an id", { fullName: "acme/blog-web" }],
  ])(
    "passes the product and the reference to the use case (%s)",
    async (_case, body) => {
      const calls: Parameters<ApiUseCases["restoreRepository"]>[] = [];
      const useCases = fakeUseCases({
        restoreRepository: async (...call) => {
          calls.push(call);
          return { ok: true };
        },
      });

      await statusOf(
        useCases,
        `/api/products/${ID}/repositories/restore`,
        post(JSON.stringify(body)),
      );

      expect(calls).toEqual([[ID, body]]);
    },
  );

  test.each([
    ["name that is not owner/name", { fullName: "acme" }],
    ["name with a parent segment", { fullName: "acme/.." }],
    ["both id and name", { githubId: "R_1", fullName: "acme/blog-web" }],
  ])(
    "returns 400 on the repository field for a bad body (%s)",
    async (_case, body) => {
      const result = await send(
        fakeUseCases(),
        `/api/products/${ID}/repositories/restore`,
        post(JSON.stringify(body)),
      );

      expect(result).toEqual({
        status: 400,
        body: { errors: [{ field: "repository", code: "invalid_type" }] },
      });
    },
  );

  test.each([
    ["invalid", "invalid", "archived", 400],
    ["unavailable", "unavailable", "gh_timeout", 503],
  ] as const)(
    "returns the errors of a refusal (%s)",
    async (_case, reason, code, status) => {
      const useCases = fakeUseCases({
        restoreRepository: async () => ({
          ok: false,
          reason,
          errors: [{ field: "repository", code }],
        }),
      });

      const result = await send(
        useCases,
        `/api/products/${ID}/repositories/restore`,
        post(JSON.stringify({ githubId: "R_1" })),
      );

      expect(result).toEqual({
        status,
        body: { errors: [{ field: "repository", code }] },
      });
    },
  );

  test("returns 404 when the product is gone", async () => {
    const useCases = fakeUseCases({
      restoreRepository: async () => ({ ok: false, reason: "not_found" }),
    });

    const result = await send(
      useCases,
      `/api/products/${ID}/repositories/restore`,
      post(JSON.stringify({ githubId: "R_1" })),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("POST /api/products/:id/repositories/:repositoryId/ci-check", () => {
  const PATH = `/api/products/${ID}/repositories/${REPOSITORY_ID}/ci-check`;

  test("returns the CI state after checking again", async () => {
    expect(await send(fakeUseCases(), PATH, post("{}"))).toEqual({
      status: 200,
      body: CI_RESPONSE,
    });
  });

  test("passes the product and the repository to the use case", async () => {
    const calls: Parameters<ApiUseCases["recheckCiExposure"]>[] = [];
    const useCases = fakeUseCases({
      recheckCiExposure: async (...call) => {
        calls.push(call);
        return { ok: true, value: CI_VIEW };
      },
    });

    await send(useCases, PATH, post("{}"));

    expect(calls).toEqual([[ID, REPOSITORY_ID]]);
  });

  test("returns 404 for an unknown repository", async () => {
    const useCases = fakeUseCases({
      recheckCiExposure: async () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post("{}"))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test("returns 503 with the kind of gh failure", async () => {
    const useCases = fakeUseCases({
      recheckCiExposure: async () => ({
        ok: false,
        reason: "unavailable",
        failure: "gh_timeout",
      }),
    });

    expect(await send(useCases, PATH, post("{}"))).toEqual({
      status: 503,
      body: { code: "gh_timeout" },
    });
  });

  test("does not check a repository id that is not a UUID", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      recheckCiExposure: async (...call) => {
        calls.push(call);
        return { ok: true, value: CI_VIEW };
      },
    });

    await send(
      useCases,
      `/api/products/${ID}/repositories/not-a-uuid/ci-check`,
      post("{}"),
    );

    expect(calls).toEqual([]);
  });
});

describe("POST /api/products/:id/repositories/:repositoryId/ci-acceptance", () => {
  const PATH = `/api/products/${ID}/repositories/${REPOSITORY_ID}/ci-acceptance`;
  const BODY = JSON.stringify({
    findingsKey: "key-a",
    choice: "hold_ci_files",
  });

  test("returns the CI state after accepting", async () => {
    expect(await send(fakeUseCases(), PATH, post(BODY))).toEqual({
      status: 200,
      body: CI_RESPONSE,
    });
  });

  test("passes the key of the findings and the choice", async () => {
    const calls: Parameters<ApiUseCases["acceptCiExposure"]>[] = [];
    const useCases = fakeUseCases({
      acceptCiExposure: (...call) => {
        calls.push(call);
        return { ok: true, value: CI_VIEW };
      },
    });

    await send(useCases, PATH, post(BODY));

    expect(calls).toEqual([
      [ID, REPOSITORY_ID, { findingsKey: "key-a", choice: "hold_ci_files" }],
    ]);
  });

  test("returns 409 when the findings changed since the screen showed them", async () => {
    const useCases = fakeUseCases({
      acceptCiExposure: () => ({ ok: false, reason: "stale" }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "stale" },
    });
  });

  test("returns 404 for an unknown repository", async () => {
    const useCases = fakeUseCases({
      acceptCiExposure: () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test.each([
    ["no key", '{"choice":"accept"}'],
    ["a key that is not a string", '{"findingsKey":1,"choice":"accept"}'],
    ["no choice", '{"findingsKey":"key-a"}'],
    ["an unknown choice", '{"findingsKey":"key-a","choice":"maybe"}'],
    [
      "an extra field",
      '{"findingsKey":"key-a","choice":"accept","checkedAt":"x"}',
    ],
  ])(
    "returns 400 for a body without the key and the choice (%s)",
    async (_case, body) => {
      expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
    },
  );
});

describe("POST /api/products/:id/repositories/:repositoryId/preparation/redraft", () => {
  const PATH = `/api/products/${ID}/repositories/${REPOSITORY_ID}/preparation/redraft`;
  const BODY = JSON.stringify({ preparationId: ANCHOR, version: 1 });

  test("returns 204 on success", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(BODY))).toBe(204);
  });

  test("passes the shown attempt", async () => {
    const calls: Parameters<ApiUseCases["redraftPreparation"]>[] = [];
    const useCases = fakeUseCases({
      redraftPreparation: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([
      [ID, REPOSITORY_ID, { preparationId: ANCHOR, version: 1 }],
    ]);
  });

  test("returns 409 when the shown attempt is no longer current", async () => {
    const useCases = fakeUseCases({
      redraftPreparation: () => ({ ok: false, reason: "stale" }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "stale" },
    });
  });

  test("returns 404 for an unknown repository", async () => {
    const useCases = fakeUseCases({
      redraftPreparation: () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test.each([
    ["no version", `{"preparationId":"${ANCHOR}"}`],
    ["a negative version", `{"preparationId":"${ANCHOR}","version":-1}`],
    ["a fractional version", `{"preparationId":"${ANCHOR}","version":0.5}`],
    ["no id", '{"version":1}'],
    ["an extra field", `{"preparationId":"${ANCHOR}","version":1,"x":1}`],
  ])("returns 400 for a malformed body (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });
});

describe("POST /api/products/:id/repositories/:repositoryId/repository-check", () => {
  const PATH = `/api/products/${ID}/repositories/${REPOSITORY_ID}/repository-check`;

  test("returns 204 after checking again", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post("{}"))).toBe(204);
  });

  test("passes the product and the repository to the use case", async () => {
    const calls: Parameters<ApiUseCases["recheckRepository"]>[] = [];
    const useCases = fakeUseCases({
      recheckRepository: async (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post("{}"));

    expect(calls).toEqual([[ID, REPOSITORY_ID]]);
  });

  test("returns 404 for an unknown repository", async () => {
    const useCases = fakeUseCases({
      recheckRepository: async () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post("{}"))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test("returns 503 with the kind of gh failure", async () => {
    const useCases = fakeUseCases({
      recheckRepository: async () => ({
        ok: false,
        reason: "unavailable",
        failure: "gh_timeout",
      }),
    });

    expect(await send(useCases, PATH, post("{}"))).toEqual({
      status: 503,
      body: { code: "gh_timeout" },
    });
  });
});

describe("POST /api/products/:id/repositories/:repositoryId/preparation/draft", () => {
  const PATH = `/api/products/${ID}/repositories/${REPOSITORY_ID}/preparation/draft`;

  test("returns 204 on success", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post("{}"))).toBe(204);
  });

  test("passes the product and the repository row", async () => {
    const calls: Parameters<ApiUseCases["requestDraft"]>[] = [];
    const useCases = fakeUseCases({
      requestDraft: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post("{}"));

    expect(calls).toEqual([[ID, REPOSITORY_ID]]);
  });

  test("returns 409 when the repository has an attempt or the config file may exist", async () => {
    const useCases = fakeUseCases({
      requestDraft: () => ({ ok: false, reason: "stale" }),
    });

    expect(await send(useCases, PATH, post("{}"))).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "stale" },
    });
  });

  test("returns 404 for an unknown repository", async () => {
    const useCases = fakeUseCases({
      requestDraft: () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post("{}"))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });
});

describe("POST /api/products/:id/repositories/:repositoryId/preparation/dismiss", () => {
  const PATH = `/api/products/${ID}/repositories/${REPOSITORY_ID}/preparation/dismiss`;
  const BODY = JSON.stringify({ preparationId: ANCHOR, version: 1 });

  test("returns 204 on success", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(BODY))).toBe(204);
  });

  test("passes the shown attempt", async () => {
    const calls: Parameters<ApiUseCases["dismissPreparation"]>[] = [];
    const useCases = fakeUseCases({
      dismissPreparation: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([
      [ID, REPOSITORY_ID, { preparationId: ANCHOR, version: 1 }],
    ]);
  });

  test("returns 409 when the shown attempt is no longer current", async () => {
    const useCases = fakeUseCases({
      dismissPreparation: () => ({ ok: false, reason: "stale" }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 409,
      body: { error: "Conflict", reason: "stale" },
    });
  });

  test("returns 404 for an unknown repository", async () => {
    const useCases = fakeUseCases({
      dismissPreparation: () => ({ ok: false, reason: "not_found" }),
    });

    expect(await send(useCases, PATH, post(BODY))).toEqual({
      status: 404,
      body: { error: "Not Found" },
    });
  });

  test.each([
    ["no version", `{"preparationId":"${ANCHOR}"}`],
    ["a negative version", `{"preparationId":"${ANCHOR}","version":-1}`],
    ["a fractional version", `{"preparationId":"${ANCHOR}","version":0.5}`],
    ["no id", '{"version":1}'],
    ["an extra field", `{"preparationId":"${ANCHOR}","version":1,"x":1}`],
  ])("returns 400 for a malformed body (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });
});

describe("POST /api/products/:id/repositories/:repositoryId/preparation/cancel", () => {
  const PATH = `/api/products/${ID}/repositories/${REPOSITORY_ID}/preparation/cancel`;
  const BODY = JSON.stringify({ preparationId: ANCHOR, version: 1 });

  test("returns 204 on success", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(BODY))).toBe(204);
  });

  test("passes the shown attempt", async () => {
    const calls: Parameters<ApiUseCases["cancelVerification"]>[] = [];
    const useCases = fakeUseCases({
      cancelVerification: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(BODY));

    expect(calls).toEqual([
      [ID, REPOSITORY_ID, { preparationId: ANCHOR, version: 1 }],
    ]);
  });

  test("returns 409 when the shown attempt is no longer current", async () => {
    const useCases = fakeUseCases({
      cancelVerification: () => ({ ok: false, reason: "stale" }),
    });

    expect(await statusOf(useCases, PATH, post(BODY))).toBe(409);
  });

  test("returns 404 for an unknown repository", async () => {
    const useCases = fakeUseCases({
      cancelVerification: () => ({ ok: false, reason: "not_found" }),
    });

    expect(await statusOf(useCases, PATH, post(BODY))).toBe(404);
  });

  test("returns 400 for a malformed body", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post('{"version":1}'))).toBe(
      400,
    );
  });
});

describe("POST /api/products/:id/repositories/:repositoryId/preparation/approve", () => {
  const PATH = `/api/products/${ID}/repositories/${REPOSITORY_ID}/preparation/approve`;
  const CONFIG = {
    setup: ["bun install"],
    checks: [{ name: "test", run: "bun test" }],
    prTemplate: null,
    protectedPaths: [".github/**"],
  };
  const bodyOf = (config: unknown, claudeMd: unknown = false) =>
    JSON.stringify({ preparationId: ANCHOR, version: 1, config, claudeMd });

  test("returns 204 on success", async () => {
    expect(await statusOf(fakeUseCases(), PATH, post(bodyOf(CONFIG)))).toBe(
      204,
    );
  });

  test("passes the shown attempt, the config and the CLAUDE.md choice", async () => {
    const calls: Parameters<ApiUseCases["approvePreparation"]>[] = [];
    const useCases = fakeUseCases({
      approvePreparation: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await statusOf(useCases, PATH, post(bodyOf(CONFIG, true)));

    expect(calls).toEqual([
      [ID, REPOSITORY_ID, { preparationId: ANCHOR, version: 1 }, CONFIG, true],
    ]);
  });

  test("returns a field error when the draft has no CLAUDE.md to add", async () => {
    const useCases = fakeUseCases({
      approvePreparation: () => ({ ok: false, reason: "no_claude_md" }),
    });

    expect(await send(useCases, PATH, post(bodyOf(CONFIG, true)))).toEqual({
      status: 400,
      body: { errors: [{ field: "claudeMd", code: "not_in_draft" }] },
    });
  });

  test("returns a field error when the CLAUDE.md choice is not a boolean", async () => {
    expect(
      await send(fakeUseCases(), PATH, post(bodyOf(CONFIG, "yes"))),
    ).toEqual({
      status: 400,
      body: { errors: [{ field: "claudeMd", code: "invalid_type" }] },
    });
  });

  test("returns a field error when the CLAUDE.md choice is missing", async () => {
    const body = JSON.stringify({
      preparationId: ANCHOR,
      version: 1,
      config: CONFIG,
    });

    expect(await send(fakeUseCases(), PATH, post(body))).toEqual({
      status: 400,
      body: { errors: [{ field: "claudeMd", code: "invalid_type" }] },
    });
  });

  test("accepts shell symbols in a command", async () => {
    const config = {
      ...CONFIG,
      checks: [{ name: "test", run: "bun test && bun lint" }],
    };

    expect(await statusOf(fakeUseCases(), PATH, post(bodyOf(config)))).toBe(
      204,
    );
  });

  test("accepts a template path", async () => {
    const config = {
      ...CONFIG,
      prTemplate: ".github/pull_request_template.md",
    };

    expect(await statusOf(fakeUseCases(), PATH, post(bodyOf(config)))).toBe(
      204,
    );
  });

  test("returns 409 when the shown attempt is no longer current", async () => {
    const useCases = fakeUseCases({
      approvePreparation: () => ({ ok: false, reason: "stale" }),
    });

    expect(await statusOf(useCases, PATH, post(bodyOf(CONFIG)))).toBe(409);
  });

  test("returns 404 for an unknown repository", async () => {
    const useCases = fakeUseCases({
      approvePreparation: () => ({ ok: false, reason: "not_found" }),
    });

    expect(await statusOf(useCases, PATH, post(bodyOf(CONFIG)))).toBe(404);
  });

  test.each([
    [
      "no checks",
      { ...CONFIG, checks: [] },
      { field: "config.checks", code: "too_few", min: 1 },
    ],
    [
      "too many setup commands",
      { ...CONFIG, setup: Array.from({ length: 11 }, () => "x") },
      { field: "config.setup", code: "too_many", max: 10 },
    ],
    [
      "too many checks",
      {
        ...CONFIG,
        checks: Array.from({ length: 21 }, (_, index) => ({
          name: `c${index}`,
          run: "x",
        })),
      },
      { field: "config.checks", code: "too_many", max: 20 },
    ],
    [
      "too many protected paths",
      { ...CONFIG, protectedPaths: Array.from({ length: 21 }, () => "x") },
      { field: "config.protectedPaths", code: "too_many", max: 20 },
    ],
    [
      "a long command",
      { ...CONFIG, checks: [{ name: "test", run: "x".repeat(201) }] },
      { field: "config.checks.0.run", code: "too_long", max: 200 },
    ],
    [
      "a newline in a command",
      { ...CONFIG, setup: ["a\nb"] },
      { field: "config.setup.0", code: "invalid_command" },
    ],
    [
      "a newline in a check command",
      { ...CONFIG, checks: [{ name: "test", run: "a\nb" }] },
      { field: "config.checks.0.run", code: "invalid_command" },
    ],
    [
      "a blank command",
      { ...CONFIG, setup: ["  "] },
      { field: "config.setup.0", code: "required" },
    ],
    [
      "a bad check name",
      { ...CONFIG, checks: [{ name: "a b", run: "bun test" }] },
      { field: "config.checks.0.name", code: "invalid_name" },
    ],
    [
      "a long check name",
      { ...CONFIG, checks: [{ name: "t".repeat(41), run: "bun test" }] },
      { field: "config.checks.0.name", code: "too_long", max: 40 },
    ],
    [
      "an empty check name",
      { ...CONFIG, checks: [{ name: "", run: "bun test" }] },
      { field: "config.checks.0.name", code: "required" },
    ],
    [
      "a control character in a path",
      { ...CONFIG, protectedPaths: ["a\tb"] },
      { field: "config.protectedPaths.0", code: "invalid_path" },
    ],
    [
      "an empty template path",
      { ...CONFIG, prTemplate: "" },
      { field: "config.prTemplate", code: "required" },
    ],
    [
      "a long path",
      { ...CONFIG, protectedPaths: ["x".repeat(201)] },
      { field: "config.protectedPaths.0", code: "too_long", max: 200 },
    ],
    [
      "a long template path",
      { ...CONFIG, prTemplate: "x".repeat(201) },
      { field: "config.prTemplate", code: "too_long", max: 200 },
    ],
    [
      "a control character in the template path",
      { ...CONFIG, prTemplate: "a\nb" },
      { field: "config.prTemplate", code: "invalid_path" },
    ],
    [
      "an extra field",
      { ...CONFIG, extra: 1 },
      { field: "config", code: "invalid_type" },
    ],
    [
      "an extra field in a check",
      { ...CONFIG, checks: [{ name: "t", run: "x", extra: 1 }] },
      { field: "config.checks.0", code: "invalid_type" },
    ],
  ])("returns a field error for %s", async (_case, config, error) => {
    expect(await send(fakeUseCases(), PATH, post(bodyOf(config)))).toEqual({
      status: 400,
      body: { errors: [error] },
    });
  });

  test("returns a field error on the duplicate check name", async () => {
    const config = {
      ...CONFIG,
      checks: [
        { name: "test", run: "bun test" },
        { name: "lint", run: "bun lint" },
        { name: "test", run: "bun test:all" },
      ],
    };

    expect(await send(fakeUseCases(), PATH, post(bodyOf(config)))).toEqual({
      status: 400,
      body: {
        errors: [{ field: "config.checks.2.name", code: "duplicate_name" }],
      },
    });
  });

  test("returns 400 without a config", async () => {
    expect(
      await statusOf(
        fakeUseCases(),
        PATH,
        post(JSON.stringify({ preparationId: ANCHOR, version: 1 })),
      ),
    ).toBe(400);
  });
});

describe("GET /api/github/repositories", () => {
  test("returns the candidates and the time they were read", async () => {
    const useCases = fakeUseCases({
      listRepositoryCandidates: async () => ({
        ok: true,
        value: {
          fetchedAt: CREATED_AT,
          candidates: [
            { githubId: "R_1", fullName: "acme/web", isPrivate: true },
          ],
        },
      }),
    });

    const result = await send(useCases, "/api/github/repositories");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [{ githubId: "R_1", fullName: "acme/web", isPrivate: true }],
        fetchedAt: CREATED_AT.toISOString(),
      },
    });
  });

  test.each([
    ["no query", "/api/github/repositories", false],
    ["refresh", "/api/github/repositories?refresh=1", true],
  ])(
    "asks to read again only on refresh (%s)",
    async (_case, path, refresh) => {
      const calls: Parameters<ApiUseCases["listRepositoryCandidates"]>[] = [];
      const useCases = fakeUseCases({
        listRepositoryCandidates: async (...call) => {
          calls.push(call);
          return { ok: true, value: { fetchedAt: CREATED_AT, candidates: [] } };
        },
      });

      await send(useCases, path);

      expect(calls).toEqual([[{ refresh }]]);
    },
  );

  test("returns 400 for another refresh value", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/github/repositories?refresh=yes",
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "refresh", code: "invalid_type" }] },
    });
  });

  test("returns 503 with the kind of gh failure", async () => {
    const useCases = fakeUseCases({
      listRepositoryCandidates: async () => ({
        ok: false,
        failure: "gh_unauthenticated",
      }),
    });

    const result = await send(useCases, "/api/github/repositories");

    expect(result).toEqual({
      status: 503,
      body: { code: "gh_unauthenticated" },
    });
  });
});

describe("product routes", () => {
  test.each([
    ["add a product", "POST", "/api/products", '{"name":1}', "name"],
    ["rename a product", "PATCH", `/api/products/${ID}`, '{"name":1}', "name"],
    ["restore a product", "POST", `/api/products/${ID}/restore`, "[]", ""],
    [
      "add a repository",
      "POST",
      `/api/products/${ID}/repositories`,
      '{"repository":1}',
      "repository",
    ],
    [
      "restore a repository",
      "POST",
      `/api/products/${ID}/repositories/restore`,
      '{"fullName":1}',
      "repository",
    ],
  ])(
    "return 400 for a body of the wrong shape (%s)",
    async (_case, method, path, body, field) => {
      const result = await send(fakeUseCases(), path, {
        method,
        headers: { "Content-Type": "application/json" },
        body,
      });

      expect(result).toEqual({
        status: 400,
        body: { errors: [{ field, code: "invalid_type" }] },
      });
    },
  );

  test("return 404 for a product id that is not a UUID before reading the body", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/products/not-a-uuid",
      patch("{"),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });
});

describe("GET /api/factory", () => {
  test("returns the factory state with ISO times", async () => {
    const useCases = fakeUseCases({
      getFactory: async () => ({
        settings: { ...DEFAULT_FACTORY_SETTINGS, autoRun: true },
        login: {
          loggedIn: true,
          expiresAt: FINISHED_AT,
          command: LOGIN_COMMAND,
        },
        usage: {
          status: "allowed_warning",
          resetsAt: STARTED_AT,
          fiveHourUtilization: 0.85,
          fiveHourResetsAt: FINISHED_AT,
        },
        running: true,
        preparing: null,
        idleReason: "busy",
        inReviewCount: 3,
        preparationsInReview: 2,
        pausedCount: 1,
        configsUnread: false,
        usageLimitEndsAtMs: 1_800_000_000_000,
        fixLimit: 2,
        blocked: [{ workItemId: ANCHOR, reason: "missing_config" }],
        attention: [
          {
            key: "idle:gh_missing",
            kind: "start_blocked",
            reason: "gh_missing",
          },
        ],
      }),
    });

    const result = await send(useCases, "/api/factory");

    expect(result).toEqual({
      status: 200,
      body: {
        settings: {
          autoRun: true,
          keepAwake: true,
          timeLimitMinutes: 60,
          budgetUsd: 10,
          readOnlyTimeLimitMinutes: 10,
          readOnlyBudgetUsd: 2,
          usageThresholdPercent: 80,
          reviewBacklogLimit: 3,
        },
        login: {
          loggedIn: true,
          expiresAt: "2026-12-04T09:40:00.000Z",
          command: LOGIN_COMMAND,
        },
        usage: {
          status: "allowed_warning",
          resetsAt: "2026-12-04T09:00:00.000Z",
          fiveHourUtilization: 0.85,
          fiveHourResetsAt: "2026-12-04T09:40:00.000Z",
        },
        running: true,
        preparing: null,
        idleReason: "busy",
        inReviewCount: 3,
        preparationsInReview: 2,
        pausedCount: 1,
        configsUnread: false,
        usageLimitEndsAt: "2027-01-15T08:00:00.000Z",
        fixLimit: 2,
        blocked: [{ workItemId: ANCHOR, reason: "missing_config" }],
        attention: [
          {
            key: "idle:gh_missing",
            kind: "start_blocked",
            reason: "gh_missing",
          },
        ],
      },
    });
  });

  test("keeps the unknown times as null", async () => {
    const useCases = fakeUseCases({
      getFactory: async () => ({
        settings: DEFAULT_FACTORY_SETTINGS,
        login: { loggedIn: true, expiresAt: null, command: LOGIN_COMMAND },
        usage: {
          status: "rejected",
          resetsAt: null,
          fiveHourUtilization: null,
          fiveHourResetsAt: null,
        },
        running: false,
        preparing: null,
        idleReason: null,
        inReviewCount: 0,
        preparationsInReview: 0,
        pausedCount: 0,
        configsUnread: false,
        usageLimitEndsAtMs: null,
        fixLimit: 2,
        blocked: [],
        attention: [],
      }),
    });

    const result = await send(useCases, "/api/factory");

    expect(result.body).toMatchObject({
      login: { expiresAt: null },
      usage: { resetsAt: null, fiveHourResetsAt: null },
      usageLimitEndsAt: null,
    });
  });

  test("returns null usage before the agent reported any", async () => {
    const result = await send(fakeUseCases(), "/api/factory");

    expect(result.body).toMatchObject({ usage: null });
  });
});

describe("PATCH /api/factory/settings", () => {
  type SettingsInput = Parameters<ApiUseCases["updateFactorySettings"]>[0];

  test("returns 204 after a change", async () => {
    const status = await statusOf(
      fakeUseCases(),
      "/api/factory/settings",
      patch(JSON.stringify({ autoRun: true })),
    );

    expect(status).toBe(204);
  });

  test("passes only the sent fields to the use case", async () => {
    const inputs: SettingsInput[] = [];
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        inputs.push(input);
        return { ok: true, value: DEFAULT_FACTORY_SETTINGS };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/settings",
      patch(JSON.stringify({ reviewBacklogLimit: 5, extra: 1 })),
    );

    expect(inputs).toEqual([{ reviewBacklogLimit: 5 }]);
  });

  test("passes the read-only limits to the use case", async () => {
    const inputs: SettingsInput[] = [];
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        inputs.push(input);
        return { ok: true, value: DEFAULT_FACTORY_SETTINGS };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/settings",
      patch(
        JSON.stringify({ readOnlyTimeLimitMinutes: 15, readOnlyBudgetUsd: 3 }),
      ),
    );

    expect(inputs).toEqual([
      { readOnlyTimeLimitMinutes: 15, readOnlyBudgetUsd: 3 },
    ]);
  });

  test("passes the keep-awake field to the use case", async () => {
    const inputs: SettingsInput[] = [];
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        inputs.push(input);
        return { ok: true, value: DEFAULT_FACTORY_SETTINGS };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/settings",
      patch(JSON.stringify({ keepAwake: false })),
    );

    expect(inputs).toEqual([{ keepAwake: false }]);
  });

  test.each<[string, object, FieldError]>([
    [
      "an invalid value",
      { budgetUsd: 1000 },
      { field: "budgetUsd", code: "invalid_value" },
    ],
    [
      "an out of range value",
      { timeLimitMinutes: 4 },
      {
        field: "timeLimitMinutes",
        code: "out_of_range",
        min: 5,
        max: 480,
        integer: true,
      },
    ],
    [
      "an out of range read-only budget",
      { readOnlyBudgetUsd: 25 },
      {
        field: "readOnlyBudgetUsd",
        code: "out_of_range",
        min: 0.5,
        max: 20,
        integer: false,
      },
    ],
  ])(
    "returns 400 with the errors from the rules (%s)",
    async (_case, body, error) => {
      const useCases = fakeUseCases({
        updateFactorySettings: () => ({ ok: false, errors: [error] }),
      });

      const result = await send(
        useCases,
        "/api/factory/settings",
        patch(JSON.stringify(body)),
      );

      expect(result).toEqual({ status: 400, body: { errors: [error] } });
    },
  );

  test("passes a value that is not a number to the use case as sent", async () => {
    const inputs: SettingsInput[] = [];
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        inputs.push(input);
        return { ok: true, value: DEFAULT_FACTORY_SETTINGS };
      },
    });

    await statusOf(
      useCases,
      "/api/factory/settings",
      patch(JSON.stringify({ budgetUsd: "abc", timeLimitMinutes: null })),
    );

    expect(inputs).toEqual([{ budgetUsd: "abc", timeLimitMinutes: null }]);
  });

  test("returns the errors of every field at once", async () => {
    const useCases = fakeUseCases({
      updateFactorySettings: (input) => {
        const changes = validateFactorySettingsChanges(input);
        return changes.ok
          ? { ok: true, value: DEFAULT_FACTORY_SETTINGS }
          : changes;
      },
    });

    const result = await send(
      useCases,
      "/api/factory/settings",
      patch(JSON.stringify({ timeLimitMinutes: 3, budgetUsd: "abc" })),
    );

    expect(result).toEqual({
      status: 400,
      body: {
        errors: [
          {
            field: "timeLimitMinutes",
            code: "out_of_range",
            min: 5,
            max: 480,
            integer: true,
          },
          { field: "budgetUsd", code: "invalid_value" },
        ],
      },
    });
  });

  test.each([
    ["no fields", "{}", [{ field: "", code: "invalid_type" }]],
    [
      "only unknown fields",
      '{"extra":1}',
      [{ field: "", code: "invalid_type" }],
    ],
    [
      "wrong type",
      '{"autoRun":"yes"}',
      [{ field: "autoRun", code: "invalid_type" }],
    ],
    [
      "wrong type for keepAwake",
      '{"keepAwake":"yes"}',
      [{ field: "keepAwake", code: "invalid_type" }],
    ],
    ["not JSON", "{", [{ field: "", code: "invalid_type" }]],
  ])("returns 400 for a malformed body (%s)", async (_case, body, errors) => {
    const result = await send(
      fakeUseCases(),
      "/api/factory/settings",
      patch(body),
    );

    expect(result).toEqual({ status: 400, body: { errors } });
  });

  test("rejects a body that is not JSON by its content type", async () => {
    const status = await statusOf(
      fakeUseCases(),
      "/api/factory/settings",
      patch(JSON.stringify({ autoRun: true }), "text/plain"),
    );

    expect(status).toBe(415);
  });
});

describe("GET /api/work-items/:id/runs", () => {
  test("returns the runs with ISO times and the extensions as JSON", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          startSha: SHA,
          phase: "publishing",
          fixCount: 1,
          result: "failed",
          failureKind: "publish_failed",
          failureDetail: "rejected",
          finishedAt: FINISHED_AT,
          activeMs: 1_200_000,
          costUsd: 1.25,
          sessionId: "session-1",
          prNumber: 7,
          prUrl: "https://github.com/acme/blog/pull/7",
          extensions: JSON.stringify(EXTENSION_RECORD),
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: RUN_ID,
            attempt: 1,
            repository: "acme/blog",
            branch: "feature/afk-12",
            startSha: SHA,
            phase: "publishing",
            fixCount: 1,
            result: "failed",
            failureKind: "publish_failed",
            failureDetail: "rejected",
            failedCheck: null,
            startedAt: "2026-12-04T09:00:00.000Z",
            finishedAt: "2026-12-04T09:40:00.000Z",
            activeMs: 1_200_000,
            costUsd: 1.25,
            sessionId: "session-1",
            prNumber: 7,
            prUrl: "https://github.com/acme/blog/pull/7",
            pauseReason: null,
            resumeRequested: false,
            pausedMs: 0,
            resumesAt: null,
            extensions: EXTENSION_RECORD,
            closeReason: null,
            prClosed: false,
            setup: null,
          },
        ],
      },
    });
  });

  describe("the setup of a run", () => {
    const DRAFT: ConfigDraft = {
      setup: [{ run: "bun install", source: null, reason: "lockfile" }],
      checks: [
        {
          name: "test",
          run: "bun test",
          source: { path: "package.json", key: "scripts.test" },
          reason: "unit tests",
        },
      ],
      prTemplate: null,
      protectedPaths: [],
      excluded: [],
      removedChecks: [],
      reviewPoints: ["Is bun the package manager?"],
      claudeMd: "# web\n",
    };
    const APPROVED = {
      setup: ["bun install --frozen-lockfile"],
      checks: [{ name: "test", run: "bun test" }],
      prTemplate: null,
      protectedPaths: [],
    };

    async function setupOf(run: Partial<ListedRun>): Promise<unknown> {
      const useCases = fakeUseCases({
        listRuns: () => [{ ...LISTED_RUN, ...run }],
      });
      const result = await send(useCases, `/api/work-items/${ID}/runs`);
      return z
        .object({ items: z.array(z.object({ setup: z.unknown() })) })
        .parse(result.body).items[0]?.setup;
    }

    test("is null for a run without a draft", async () => {
      expect(await setupOf({})).toBeNull();
    });

    test("shows the draft as it was written before an approval", async () => {
      const setup = await setupOf({ setupDraft: DRAFT, setupVersion: 1 });

      expect(setup).toEqual({
        version: 1,
        approved: false,
        draft: {
          ...DRAFT,
          setup: [{ ...DRAFT.setup[0], edited: false }],
          checks: [{ ...DRAFT.checks[0], edited: false }],
          claudeMd: { text: "# web\n", included: true },
        },
        notice: null,
      });
    });

    test("overlays an approval and marks the commands that a person edited", async () => {
      const setup = await setupOf({
        setupDraft: DRAFT,
        setupVersion: 1,
        setupApproval: { version: 1, config: APPROVED, claudeMd: false },
      });

      expect(setup).toMatchObject({
        approved: true,
        draft: {
          setup: [{ run: "bun install --frozen-lockfile", edited: true }],
          checks: [{ name: "test", run: "bun test", edited: false }],
          claudeMd: { text: "# web\n", included: false },
        },
      });
    });

    test("keeps showing an approval of an earlier version, but does not call it approved", async () => {
      const setup = await setupOf({
        setupDraft: DRAFT,
        setupVersion: 2,
        setupApproval: { version: 1, config: APPROVED, claudeMd: true },
        setupNotice: {
          kind: "check_failed",
          phase: "checks",
          name: "test",
          run: "bun test",
          outputTail: "1 fail",
        },
      });

      expect(setup).toMatchObject({
        version: 2,
        approved: false,
        draft: { setup: [{ run: "bun install --frozen-lockfile" }] },
        notice: { kind: "check_failed", outputTail: "1 fail" },
      });
    });
  });

  test("returns the close reason and whether the pull request was closed", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        { ...LISTED_RUN, closeReason: "defect", prClosed: true },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [{ closeReason: "defect", prClosed: true }],
    });
  });

  test("says whether a resume was requested", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          result: "paused",
          pauseReason: "user",
          pausedAt: STARTED_AT,
          resumeRequestedAt: STARTED_AT,
          pausedMs: 1000,
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [{ pauseReason: "user", resumeRequested: true, pausedMs: 1000 }],
    });
  });

  test.each([
    [
      "a known reset",
      new Date("2026-12-04T10:00:00.000Z"),
      "2026-12-04T10:00:00.000Z",
    ],
    ["an unknown reset", null, "2026-12-04T09:30:00.000Z"],
  ] as const)(
    "returns when a usage-limit pause resumes (%s)",
    async (_case, resumeAt, expected) => {
      const useCases = fakeUseCases({
        listRuns: () => [
          {
            ...LISTED_RUN,
            result: "paused",
            pauseReason: "usage_limit",
            pausedAt: STARTED_AT,
            resumeAt,
          },
        ],
      });

      const result = await send(useCases, `/api/work-items/${ID}/runs`);

      expect(result.body).toMatchObject({ items: [{ resumesAt: expected }] });
    },
  );

  test("returns no resume time for a pause by the user", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          result: "paused",
          pauseReason: "user",
          pausedAt: STARTED_AT,
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({ items: [{ resumesAt: null }] });
  });

  test("returns the name of the failed check", async () => {
    const useCases = fakeUseCases({
      listRuns: () => [
        {
          ...LISTED_RUN,
          result: "failed",
          failureKind: "checks_failed",
          failedCheck: "lint",
        },
      ],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({ items: [{ failedCheck: "lint" }] });
  });

  test("keeps the finish time and the extensions null until they are recorded", async () => {
    const useCases = fakeUseCases({ listRuns: () => [LISTED_RUN] });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({
      items: [{ finishedAt: null, extensions: null }],
    });
  });

  test("accepts every kind and stage of the extension record", async () => {
    const record = EXTENSION_STAGES.flatMap((stage) =>
      EXTENSION_RECORD_KINDS.map((kind) => ({
        kind,
        name: `${kind} of ${stage}`,
        stage,
        sha: null,
      })),
    );
    const useCases = fakeUseCases({
      listRuns: () => [{ ...LISTED_RUN, extensions: JSON.stringify(record) }],
    });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result.body).toMatchObject({ items: [{ extensions: record }] });
  });

  test("passes the id to the use case", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      listRuns: (id) => {
        ids.push(id);
        return [];
      },
    });

    await send(useCases, `/api/work-items/${ID}/runs`);

    expect(ids).toEqual([ID]);
  });

  test("returns 404 for a work item that does not exist", async () => {
    const useCases = fakeUseCases({ listRuns: () => undefined });

    const result = await send(useCases, `/api/work-items/${ID}/runs`);

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 404 for an id that is not a UUID", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items/not-a-uuid/runs",
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  describe("when the recorded extensions are broken", () => {
    let errorLog: Mock<typeof console.error>;

    beforeEach(() => {
      errorLog = spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
      errorLog.mockRestore();
    });

    test("returns 500 instead of passing them on", async () => {
      const useCases = fakeUseCases({
        listRuns: () => [{ ...LISTED_RUN, extensions: '[{"kind":"x"}]' }],
      });

      const result = await send(useCases, `/api/work-items/${ID}/runs`);

      expect(result.status).toBe(500);
    });
  });
});

describe("POST /api/work-items/:id/retry", () => {
  type RetryResult = Awaited<ReturnType<ApiUseCases["retryWorkItem"]>>;

  test("returns 204 after retrying", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}/retry`,
      restore(),
    );

    expect(status).toBe(204);
  });

  test("passes the id to the use case", async () => {
    const ids: string[] = [];
    const useCases = fakeUseCases({
      retryWorkItem: async (id) => {
        ids.push(id);
        return { ok: true };
      },
    });

    await statusOf(useCases, `/api/work-items/${ID}/retry`, restore());

    expect(ids).toEqual([ID]);
  });

  test.each<[string, RetryResult, number, unknown]>([
    [
      "not found",
      { ok: false, reason: "not_found" },
      404,
      { error: "Not Found" },
    ],
    [
      "not retryable",
      { ok: false, reason: "not_retryable" },
      409,
      { error: "Conflict", reason: "not_retryable" },
    ],
  ])(
    "returns the status for the reason (%s)",
    async (_case, outcome, status, body) => {
      const useCases = fakeUseCases({ retryWorkItem: async () => outcome });

      const result = await send(
        useCases,
        `/api/work-items/${ID}/retry`,
        restore(),
      );

      expect(result).toEqual({ status, body });
    },
  );

  test("returns 404 for an id that is not a UUID", async () => {
    const result = await send(
      fakeUseCases(),
      "/api/work-items/not-a-uuid/retry",
      restore(),
    );

    expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
  });

  test("returns 400 for a body that is not an object", async () => {
    const result = await send(
      fakeUseCases(),
      `/api/work-items/${ID}/retry`,
      restore("[]"),
    );

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field: "", code: "invalid_type" }] },
    });
  });
});

// 状態を変える操作の経路。断られたときと、項目がないときの、ユースケースの差し替え。4つ目は、断られたときに本文へ載る理由。
const ACTION_ROUTES: readonly [
  string,
  Partial<ApiUseCases>,
  Partial<ApiUseCases>,
  string,
][] = [
  [
    "pause",
    { pauseWorkItem: () => ({ ok: false, reason: "not_pausable" }) },
    { pauseWorkItem: () => ({ ok: false, reason: "not_found" }) },
    "not_pausable",
  ],
  [
    "hold",
    { holdWorkItem: () => ({ ok: false, reason: "not_holdable" }) },
    { holdWorkItem: () => ({ ok: false, reason: "not_found" }) },
    "not_holdable",
  ],
  [
    "release",
    { releaseWorkItem: () => ({ ok: false, reason: "not_releasable" }) },
    { releaseWorkItem: () => ({ ok: false, reason: "not_found" }) },
    "not_releasable",
  ],
  [
    "resume",
    { resumeWorkItem: () => ({ ok: false, reason: "not_resumable" }) },
    { resumeWorkItem: () => ({ ok: false, reason: "not_found" }) },
    "not_resumable",
  ],
  [
    "cancel",
    { cancelWorkItem: () => ({ ok: false, reason: "not_cancelable" }) },
    { cancelWorkItem: () => ({ ok: false, reason: "not_found" }) },
    "not_cancelable",
  ],
  [
    "uncancel",
    { uncancelWorkItem: async () => ({ ok: false, reason: "not_undoable" }) },
    { uncancelWorkItem: async () => ({ ok: false, reason: "not_found" }) },
    "not_undoable",
  ],
];

describe.each(ACTION_ROUTES)(
  "POST /api/work-items/:id/%s",
  (path, refused, missing, reason) => {
    test("returns 204 after the action", async () => {
      expect(
        await statusOf(
          fakeUseCases(),
          `/api/work-items/${ID}/${path}`,
          restore(),
        ),
      ).toBe(204);
    });

    test("returns 409 when the use case refuses", async () => {
      expect(
        await send(
          fakeUseCases(refused),
          `/api/work-items/${ID}/${path}`,
          restore(),
        ),
      ).toEqual({ status: 409, body: { error: "Conflict", reason } });
    });

    test("returns 404 when the item is missing", async () => {
      expect(
        await send(
          fakeUseCases(missing),
          `/api/work-items/${ID}/${path}`,
          restore(),
        ),
      ).toEqual({ status: 404, body: { error: "Not Found" } });
    });

    test("returns 404 for an id that is not a UUID", async () => {
      expect(
        await send(
          fakeUseCases(),
          `/api/work-items/not-a-uuid/${path}`,
          restore(),
        ),
      ).toEqual({ status: 404, body: { error: "Not Found" } });
    });

    test("returns 400 for a body that is not an object", async () => {
      expect(
        await send(
          fakeUseCases(),
          `/api/work-items/${ID}/${path}`,
          restore("[]"),
        ),
      ).toEqual({
        status: 400,
        body: { errors: [{ field: "", code: "invalid_type" }] },
      });
    });
  },
);

test("passes the id to the pause use case", async () => {
  const ids: string[] = [];
  const useCases = fakeUseCases({
    pauseWorkItem: (id) => {
      ids.push(id);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/pause`, restore());

  expect(ids).toEqual([ID]);
});

test("passes the id to the hold use case", async () => {
  const ids: string[] = [];
  const useCases = fakeUseCases({
    holdWorkItem: (id) => {
      ids.push(id);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/hold`, restore());

  expect(ids).toEqual([ID]);
});

test("passes the id to the release use case", async () => {
  const ids: string[] = [];
  const useCases = fakeUseCases({
    releaseWorkItem: (id) => {
      ids.push(id);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/release`, restore());

  expect(ids).toEqual([ID]);
});

test("passes the id to the resume use case", async () => {
  const ids: string[] = [];
  const useCases = fakeUseCases({
    resumeWorkItem: (id) => {
      ids.push(id);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/resume`, restore());

  expect(ids).toEqual([ID]);
});

test("passes the id to the cancel use case", async () => {
  const ids: string[] = [];
  const useCases = fakeUseCases({
    cancelWorkItem: (id) => {
      ids.push(id);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/cancel`, restore());

  expect(ids).toEqual([ID]);
});

test("passes the id to the uncancel use case", async () => {
  const ids: string[] = [];
  const useCases = fakeUseCases({
    uncancelWorkItem: async (id) => {
      ids.push(id);
      return { ok: true };
    },
  });

  await statusOf(useCases, `/api/work-items/${ID}/uncancel`, restore());

  expect(ids).toEqual([ID]);
});

describe("createApi", () => {
  test.each(["/api", "/api/unknown"])(
    "returns a JSON 404 for an unknown path (%s)",
    async (path) => {
      const result = await send(fakeUseCases(), path);

      expect(result).toEqual({ status: 404, body: { error: "Not Found" } });
    },
  );

  describe("when a use case throws", () => {
    // サーバーはスタックトレースを console.error に出す。テスト出力に混ぜないよう黙らせる。
    let errorLog: Mock<typeof console.error>;

    beforeEach(() => {
      errorLog = spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
      errorLog.mockRestore();
    });

    const throwing = fakeUseCases({
      listWorkItems: () => {
        throw new Error("SELECT secret FROM work_items");
      },
    });

    test("hides the details of an unexpected error", async () => {
      const result = await send(throwing, "/api/work-items");

      expect(result).toEqual({
        status: 500,
        body: { error: "Internal Server Error" },
      });
    });

    test("logs an unexpected error once", async () => {
      await send(throwing, "/api/work-items");

      expect(errorLog).toHaveBeenCalledTimes(1);
    });
  });

  describe("when a use case throws an HTTP exception", () => {
    function throwingStatus(status: 409 | 306) {
      return fakeUseCases({
        listWorkItems: () => {
          throw new HTTPException(status, { message: "SELECT secret" });
        },
      });
    }

    // 306 は、hono が受け付ける状態のうち、node:http の STATUS_CODES に文言がない唯一の値。
    // 固定の文言（Request Failed）に落ちる経路を通すために使う。
    test.each<[409 | 306, string]>([
      [409, "Conflict"],
      [306, "Request Failed"],
    ])("keeps the status and a fixed message (%d)", async (status, message) => {
      const result = await send(throwingStatus(status), "/api/work-items");

      expect(result).toEqual({ status, body: { error: message } });
    });
  });

  test.each(["/api/work-items", "/api/unknown"])(
    "checks the request before routing (%s)",
    async (path) => {
      const result = await send(fakeUseCases(), path, {
        headers: { Host: "evil.test" },
      });

      expect(result).toEqual({ status: 403, body: { error: "Forbidden" } });
    },
  );
});

describe("GET /api/work-items/:id/runs/:runId/ci-files", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/ci-files`;

  test("returns the CI files of the held run", async () => {
    expect(await send(fakeUseCases(), PATH)).toEqual({
      status: 200,
      body: CI_FILE_LIST,
    });
  });

  test.each([
    ["not_found", 404],
    ["conflict", 409],
  ] as const)(
    "returns the status of a refusal (%s)",
    async (reason, status) => {
      const useCases = fakeUseCases({
        listCiFiles: async () => ({ ok: false, reason }),
      });

      expect((await send(useCases, PATH)).status).toBe(status);
    },
  );

  test("returns 404 for a run ID that is not a UUID", async () => {
    expect(
      (await send(fakeUseCases(), `/api/work-items/${ID}/runs/run-1/ci-files`))
        .status,
    ).toBe(404);
  });
});

describe("GET /api/work-items/:id/runs/:runId/ci-files/content", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/ci-files/content?path=.github%2Fworkflows%2Fci.yml&head=${HELD_HEAD}`;

  test("returns the content before and after", async () => {
    expect(await send(fakeUseCases(), PATH)).toEqual({
      status: 200,
      body: { kind: "text", before: "on: push\n", after: "on: pull_request\n" },
    });
  });

  test("passes the path and the head the screen showed", async () => {
    const calls: Parameters<ApiUseCases["readCiFile"]>[] = [];
    const useCases = fakeUseCases({
      readCiFile: async (...call) => {
        calls.push(call);
        return { ok: true, value: { kind: "binary" } };
      },
    });

    await send(useCases, PATH);

    expect(calls).toEqual([
      [ID, RUN_ID, { path: ".github/workflows/ci.yml", head: HELD_HEAD }],
    ]);
  });

  test.each([
    ["not_found", 404],
    ["conflict", 409],
    ["not_listed", 400],
    ["too_large", 413],
  ] as const)(
    "returns the status of a refusal (%s)",
    async (reason, status) => {
      const useCases = fakeUseCases({
        readCiFile: async () => ({ ok: false, reason }),
      });

      expect((await send(useCases, PATH)).status).toBe(status);
    },
  );

  test.each([
    ["no path", `?head=${HELD_HEAD}`],
    ["no head", "?path=a.yml"],
    ["a head that is not a commit", "?path=a.yml&head=main"],
  ])("returns 400 for a query of another shape (%s)", async (_case, query) => {
    expect(
      (
        await send(
          fakeUseCases(),
          `/api/work-items/${ID}/runs/${RUN_ID}/ci-files/content${query}`,
        )
      ).status,
    ).toBe(400);
  });
});

describe("POST /api/work-items/:id/runs/:runId/push-approval", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/push-approval`;
  const BODY = JSON.stringify({ head: HELD_HEAD });

  test("approves the push", async () => {
    expect(await send(fakeUseCases(), PATH, post(BODY))).toEqual({
      status: 200,
      body: {},
    });
  });

  test("passes the head the screen showed", async () => {
    const calls: Parameters<ApiUseCases["approvePush"]>[] = [];
    const useCases = fakeUseCases({
      approvePush: async (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await send(useCases, PATH, post(BODY));

    expect(calls).toEqual([[ID, RUN_ID, { head: HELD_HEAD }]]);
  });

  test.each([
    ["not_found", 404],
    ["conflict", 409],
  ] as const)(
    "returns the status of a refusal (%s)",
    async (reason, status) => {
      const useCases = fakeUseCases({
        approvePush: async () => ({ ok: false, reason }),
      });

      expect((await send(useCases, PATH, post(BODY))).status).toBe(status);
    },
  );

  test.each([
    ["no head", "{}"],
    ["an extra field", JSON.stringify({ head: HELD_HEAD, force: true })],
    ["an empty head", JSON.stringify({ head: "" })],
    ["a head that is not a commit", JSON.stringify({ head: "main" })],
  ])("returns 400 for a body of another shape (%s)", async (_case, body) => {
    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });
});

describe("POST /api/work-items/:id/runs/:runId/draft-approval", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}/draft-approval`;
  const APPROVAL = {
    version: 2,
    setup: ["bun install"],
    checks: [{ name: "test", run: "bun test" }],
    claudeMd: false,
  };
  const bodyOf = (changes: Record<string, unknown> = {}) =>
    JSON.stringify({ ...APPROVAL, ...changes });

  test("returns 200 on success", async () => {
    expect(await send(fakeUseCases(), PATH, post(bodyOf()))).toEqual({
      status: 200,
      body: {},
    });
  });

  test("passes the ids and the approval to the use case", async () => {
    const calls: Parameters<ApiUseCases["approveDraft"]>[] = [];
    const useCases = fakeUseCases({
      approveDraft: (...call) => {
        calls.push(call);
        return { ok: true };
      },
    });

    await send(useCases, PATH, post(bodyOf({ claudeMd: true })));

    expect(calls).toEqual([[ID, RUN_ID, { ...APPROVAL, claudeMd: true }]]);
  });

  test("accepts shell symbols in a command", async () => {
    const body = bodyOf({
      checks: [{ name: "test", run: "bun test && bun lint" }],
    });

    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(200);
  });

  test.each([
    ["not_found", 404],
    ["stale", 409],
  ] as const)(
    "returns the status of a refusal (%s)",
    async (reason, status) => {
      const useCases = fakeUseCases({
        approveDraft: () => ({ ok: false, reason }),
      });

      expect(await statusOf(useCases, PATH, post(bodyOf()))).toBe(status);
    },
  );

  test("returns the reason of a stale refusal", async () => {
    const useCases = fakeUseCases({
      approveDraft: () => ({ ok: false, reason: "stale" }),
    });

    expect((await send(useCases, PATH, post(bodyOf()))).body).toEqual({
      error: "Conflict",
      reason: "stale",
    });
  });

  test("returns a field error when the draft has no CLAUDE.md to add", async () => {
    const useCases = fakeUseCases({
      approveDraft: () => ({ ok: false, reason: "no_claude_md" }),
    });

    expect(
      await send(useCases, PATH, post(bodyOf({ claudeMd: true }))),
    ).toEqual({
      status: 400,
      body: { errors: [{ field: "claudeMd", code: "not_in_draft" }] },
    });
  });

  test.each([
    ["no checks", { checks: [] }, { field: "checks", code: "too_few", min: 1 }],
    [
      "too many setup commands",
      { setup: Array.from({ length: 11 }, () => "x") },
      { field: "setup", code: "too_many", max: 10 },
    ],
    [
      "a long command",
      { checks: [{ name: "test", run: "x".repeat(201) }] },
      { field: "checks.0.run", code: "too_long", max: 200 },
    ],
    [
      "a newline in a setup command",
      { setup: ["a\nb"] },
      { field: "setup.0", code: "invalid_command" },
    ],
    [
      "a newline in a check command",
      { checks: [{ name: "test", run: "a\nb" }] },
      { field: "checks.0.run", code: "invalid_command" },
    ],
    [
      "a blank command",
      { setup: ["  "] },
      { field: "setup.0", code: "required" },
    ],
    [
      "a bad check name",
      { checks: [{ name: "a b", run: "bun test" }] },
      { field: "checks.0.name", code: "invalid_name" },
    ],
    [
      "a long check name",
      { checks: [{ name: "t".repeat(41), run: "bun test" }] },
      { field: "checks.0.name", code: "too_long", max: 40 },
    ],
    [
      "an extra field",
      { prTemplate: null },
      { field: "", code: "invalid_type" },
    ],
    [
      "a CLAUDE.md choice that is not a boolean",
      { claudeMd: "yes" },
      { field: "claudeMd", code: "invalid_type" },
    ],
    [
      "a version that is not an integer",
      { version: 1.5 },
      { field: "version", code: "invalid_type" },
    ],
  ])("returns a field error for %s", async (_case, changes, error) => {
    expect(await send(fakeUseCases(), PATH, post(bodyOf(changes)))).toEqual({
      status: 400,
      body: { errors: [error] },
    });
  });

  test("returns a field error on the duplicate check name", async () => {
    const body = bodyOf({
      checks: [
        { name: "test", run: "bun test" },
        { name: "test", run: "bun test:all" },
      ],
    });

    expect(await send(fakeUseCases(), PATH, post(body))).toEqual({
      status: 400,
      body: {
        errors: [{ field: "checks.1.name", code: "duplicate_name" }],
      },
    });
  });

  test("returns 400 without a version", async () => {
    const body = JSON.stringify({ ...APPROVAL, version: undefined });

    expect(await statusOf(fakeUseCases(), PATH, post(body))).toBe(400);
  });
});

describe("PATCH /api/work-items/:id/runs/:runId", () => {
  const PATH = `/api/work-items/${ID}/runs/${RUN_ID}`;

  test("returns 204 after recording", async () => {
    const status = await statusOf(
      fakeUseCases(),
      PATH,
      patch(JSON.stringify({ closeReason: "approach" })),
    );

    expect(status).toBe(204);
  });

  test("passes the ids and the reason to the use case", async () => {
    const calls: unknown[] = [];
    const useCases = fakeUseCases({
      recordCloseReason: (id, runId, input) => {
        calls.push([id, runId, input]);
        return { ok: true };
      },
    });

    await statusOf(
      useCases,
      PATH,
      patch(JSON.stringify({ closeReason: "too_big" })),
    );

    expect(calls).toEqual([[ID, RUN_ID, { closeReason: "too_big" }]]);
  });

  test.each([
    ["not_found", 404, { error: "Not Found" }],
    ["conflict", 409, { error: "Conflict", reason: "conflict" }],
  ] as const)(
    "answers a refusal of the use case (%s)",
    async (reason, status, body) => {
      const useCases = fakeUseCases({
        recordCloseReason: () => ({ ok: false, reason }),
      });

      const result = await send(
        useCases,
        PATH,
        patch(JSON.stringify({ closeReason: "approach" })),
      );

      expect(result).toEqual({ status, body });
    },
  );

  test.each([
    ["an unknown reason", { closeReason: "nope" }],
    ["no reason", {}],
    ["the old key", { reason: "approach" }],
    ["an extra key", { closeReason: "approach", note: "x" }],
  ])("rejects a body of the wrong shape (%s)", async (_case, body) => {
    const status = await statusOf(
      fakeUseCases(),
      PATH,
      patch(JSON.stringify(body)),
    );

    expect(status).toBe(400);
  });

  test("returns 404 for a run id that is not a UUID", async () => {
    const status = await statusOf(
      fakeUseCases(),
      `/api/work-items/${ID}/runs/not-a-uuid`,
      patch(JSON.stringify({ closeReason: "approach" })),
    );

    expect(status).toBe(404);
  });
});

describe("GET /api/metrics", () => {
  test("returns the numbers of the period", async () => {
    const result = await send(fakeUseCases(), "/api/metrics");

    expect(result).toEqual({ status: 200, body: METRICS });
  });

  test.each([
    ["no dates", "", { since: null, until: null }],
    [
      "both dates",
      "?since=2026-12-01&until=2026-12-06",
      {
        since: new Date("2026-11-30T15:00:00.000Z"),
        until: new Date("2026-12-06T15:00:00.000Z"),
      },
    ],
    [
      "a single day",
      "?since=2026-12-06&until=2026-12-06",
      {
        since: new Date("2026-12-05T15:00:00.000Z"),
        until: new Date("2026-12-06T15:00:00.000Z"),
      },
    ],
  ])("reads the dates in JST (%s)", async (_case, query, expected) => {
    const periods: MetricsPeriod[] = [];
    const useCases = fakeUseCases({
      getMetrics: (period) => {
        periods.push(period);
        return METRICS;
      },
    });

    await send(useCases, `/api/metrics${query}`);

    expect(periods).toEqual([expected]);
  });

  test.each([
    ["a date of the wrong shape", "?since=2026/12/01", "since"],
    ["a day that does not exist", "?until=2026-02-30", "until"],
    ["a start after the end", "?since=2026-12-07&until=2026-12-06", "until"],
  ])("rejects a bad period (%s)", async (_case, query, field) => {
    const result = await send(fakeUseCases(), `/api/metrics${query}`);

    expect(result).toEqual({
      status: 400,
      body: { errors: [{ field, code: "invalid_type" }] },
    });
  });
});
