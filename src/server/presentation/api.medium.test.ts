import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { eq } from "drizzle-orm";
import { z } from "zod";

import { createAcceptCiExposure } from "@/server/application/accept-ci-exposure";
import { createAddProduct } from "@/server/application/add-product";
import { createAddRepository } from "@/server/application/add-repository";
import { createAddWorkItem } from "@/server/application/add-work-item";
import { createApproveDraft } from "@/server/application/approve-draft";
import { createApprovePreparation } from "@/server/application/approve-preparation";
import { createApprovePush } from "@/server/application/approve-push";
import { createCancelVerification } from "@/server/application/cancel-verification";
import { createCancelWorkItem } from "@/server/application/cancel-work-item";
import { createCheckCiExposure } from "@/server/application/check-ci-exposure";
import { createCheckRepository } from "@/server/application/check-repository";
import { createDeleteProduct } from "@/server/application/delete-product";
import { createDeleteWorkItem } from "@/server/application/delete-work-item";
import { createDismissPreparation } from "@/server/application/dismiss-preparation";
import { createGetFactory } from "@/server/application/get-factory";
import { createGetMetrics } from "@/server/application/get-metrics";
import { createGetProduct } from "@/server/application/get-product";
import { createGetWorkItem } from "@/server/application/get-work-item";
import { createHeldCiChanges } from "@/server/application/held-ci-files";
import { createHoldWorkItem } from "@/server/application/hold-work-item";
import { createListCiFiles } from "@/server/application/list-ci-files";
import { createListFinishedWorkItems } from "@/server/application/list-finished-work-items";
import { createListProducts } from "@/server/application/list-products";
import { createListRepositoryCandidates } from "@/server/application/list-repository-candidates";
import { createListRepositorySetups } from "@/server/application/list-repository-setups";
import { createListRuns } from "@/server/application/list-runs";
import { createListWorkItems } from "@/server/application/list-work-items";
import { createMoveWorkItem } from "@/server/application/move-work-item";
import { createPauseWorkItem } from "@/server/application/pause-work-item";
import type { GithubRepositories } from "@/server/application/ports/github-repositories";
import { createReadCiFile } from "@/server/application/read-ci-file";
import { createRecentFinishedRuns } from "@/server/application/recent-finished-runs";
import { createRecheckCiExposure } from "@/server/application/recheck-ci-exposure";
import { createRecheckRepository } from "@/server/application/recheck-repository";
import { createRecordCloseReason } from "@/server/application/record-close-reason";
import { createRedraftPreparation } from "@/server/application/redraft-preparation";
import { createReleaseWorkItem } from "@/server/application/release-work-item";
import { createRemoveRepository } from "@/server/application/remove-repository";
import { createRenameProduct } from "@/server/application/rename-product";
import { createRequestDraft } from "@/server/application/request-draft";
import { createRestoreProduct } from "@/server/application/restore-product";
import { createRestoreRepository } from "@/server/application/restore-repository";
import { createRestoreWorkItem } from "@/server/application/restore-work-item";
import { createResumeWorkItem } from "@/server/application/resume-work-item";
import { createRetryWorkItem } from "@/server/application/retry-work-item";
import { createRunControl } from "@/server/application/run-control";
import { createStartBlocks } from "@/server/application/start-blocks";
import { createStartState } from "@/server/application/start-state";
import { createUncancelWorkItem } from "@/server/application/uncancel-work-item";
import { createUpdateFactorySettings } from "@/server/application/update-factory-settings";
import { createUpdateWorkItem } from "@/server/application/update-work-item";
import type { CiSettings } from "@/server/domain/ci-exposure";
import type { ConfigDraft } from "@/server/domain/config-draft";
import type { GithubRepository } from "@/server/domain/repository-access";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import {
  workItems,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";
import { createSqliteCiExposureRecords } from "@/server/infrastructure/db/sqlite-ci-exposure-records";
import { createSqliteFactorySettingsRepository } from "@/server/infrastructure/db/sqlite-factory-settings-repository";
import { createSqliteMetricsSource } from "@/server/infrastructure/db/sqlite-metrics-source";
import { createSqlitePreparationRecords } from "@/server/infrastructure/db/sqlite-preparation-records";
import { createSqliteProductRepository } from "@/server/infrastructure/db/sqlite-product-repository";
import { createSqliteRepositoryCandidateCache } from "@/server/infrastructure/db/sqlite-repository-candidate-cache";
import { createSqliteRunCleanupRepository } from "@/server/infrastructure/db/sqlite-run-cleanup-repository";
import { createSqliteRunRepository } from "@/server/infrastructure/db/sqlite-run-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { systemClock } from "@/server/infrastructure/system-clock";
import { uuidV7IdGenerator } from "@/server/infrastructure/uuid-v7-id-generator";
import { createApi } from "@/server/presentation/api";

const HEADERS = { Host: "127.0.0.1:3000" };

let db: AppDatabase;
let api: ReturnType<typeof createApi>;
let preparationRecords: ReturnType<typeof createSqlitePreparationRecords>;

// GitHub へ ID で問い合わせた回数と、一覧を読んだ回数。実物の gh とネットワークには出ない。
let asked: { byId: number; lists: number };

// 偽の GitHub が答える CI の設定。テストが書き換える。
let ciSettings: CiSettings;

// 何も見つからない CI の設定。
const SAFE_CI: CiSettings = {
  actionsEnabled: true,
  repositorySecrets: [],
  organizationSecrets: [],
  environments: [],
  branchProtection: null,
  workflowPermissions: { tokenWrite: false, canApproveReviews: false },
  workflows: [],
};

// リポジトリの secret が1つある CI の設定。
const EXPOSED_CI: CiSettings = { ...SAFE_CI, repositorySecrets: ["NPM_TOKEN"] };

// 偽の GitHub が答えるリポジトリ。ID は `R_` に名前を続けたもので、どれも push できる組織のリポジトリとして答える。
function fakeRepository(fullName: string): GithubRepository {
  return {
    githubId: `R_${fullName}`,
    fullName,
    isPrivate: false,
    isArchived: false,
    permission: "ADMIN",
    owner: { kind: "organization", login: "acme", viewerIsMember: true },
  };
}

const HELD_RUN_ID = "0190d1c2-aaaa-7bbb-8ccc-000000000001";
const HELD_HEAD = "b".repeat(40);

// 止めた実行の複製の代わり。ワークフローを1つ変えた差分を返す。
const HELD_GIT = {
  treeDiff: async () => [
    {
      status: "M" as const,
      path: ".github/workflows/ci.yml",
      oldMode: "100644",
      newMode: "100644",
      oldOid: "1".repeat(40),
      newOid: "2".repeat(40),
      added: 1,
      deleted: 1,
    },
  ],
  listSymlinks: async () => [],
  readBlob: async (_fullName: string, oid: string) => ({
    kind: "text" as const,
    text: oid.startsWith("1") ? "on: push\n" : "on: pull_request\n",
  }),
  blobSizes: async (_fullName: string, oids: readonly string[]) =>
    new Map(oids.map((oid) => [oid, 10])),
  hasWorktree: async () => true,
};

// main.ts と同じ組み立てを、本物の保存先と :memory: の DB で行う。
// GitHub、claude のログイン、git の portsだけは偽物にする。
beforeEach(() => {
  db = openDatabase(":memory:");
  asked = { byId: 0, lists: 0 };
  ciSettings = SAFE_CI;
  const repository = createSqliteWorkItemRepository(db);
  const productRepository = createSqliteProductRepository(db);
  const runRepository = createSqliteRunRepository(db);
  const settingsRepository = createSqliteFactorySettingsRepository(db);
  const github: GithubRepositories = {
    listViewerRepositories: async () => {
      asked.lists += 1;
      return {
        ok: true,
        value: {
          viewerLogin: "me",
          repositories: [fakeRepository("acme/blog-web")],
          truncated: false,
        },
      };
    },
    findById: async (githubId) => {
      asked.byId += 1;
      return {
        ok: true,
        value: {
          viewerLogin: "me",
          repository: fakeRepository(githubId.slice(2)),
        },
      };
    },
    findByName: async (fullName) => ({
      ok: true,
      value: { viewerLogin: "me", repository: fakeRepository(fullName) },
    }),
  };
  const blocks = createStartBlocks();
  const control = createRunControl();
  const ports = { clock: systemClock, idGenerator: uuidV7IdGenerator };
  const ciRecords = createSqliteCiExposureRecords(db);
  preparationRecords = createSqlitePreparationRecords(db);
  const checkCiExposure = createCheckCiExposure({
    records: ciRecords,
    source: { read: async () => ({ ok: true, value: ciSettings }) },
    blocks,
    clock: systemClock,
  });
  api = createApi({
    addWorkItem: createAddWorkItem({
      repository,
      products: productRepository,
      ...ports,
    }),
    listWorkItems: createListWorkItems({
      repository,
      runs: runRepository,
      products: productRepository,
      blocks,
      preparations: preparationRecords,
      configs: { last: () => undefined },
    }),
    listFinishedWorkItems: createListFinishedWorkItems({
      repository,
      runs: runRepository,
    }),
    getWorkItem: createGetWorkItem({
      repository,
      products: productRepository,
      runs: runRepository,
      blocks,
      preparations: preparationRecords,
      configs: { last: () => undefined },
    }),
    updateWorkItem: createUpdateWorkItem({
      repository,
      products: productRepository,
      runs: runRepository,
      clock: systemClock,
    }),
    deleteWorkItem: createDeleteWorkItem({ repository, clock: systemClock }),
    restoreWorkItem: createRestoreWorkItem({ repository }),
    moveWorkItem: createMoveWorkItem({ repository }),
    addProduct: createAddProduct({ repository: productRepository, ...ports }),
    listProducts: createListProducts({ repository: productRepository }),
    listRepositorySetups: createListRepositorySetups({
      products: productRepository,
      workItems: repository,
      configs: { last: () => undefined },
    }),
    getProduct: createGetProduct({
      repository: productRepository,
      ciRecords,
      preparations: preparationRecords,
      configs: { last: () => undefined },
    }),
    renameProduct: createRenameProduct({
      repository: productRepository,
      clock: systemClock,
    }),
    deleteProduct: createDeleteProduct({
      repository: productRepository,
      clock: systemClock,
    }),
    restoreProduct: createRestoreProduct({ repository: productRepository }),
    addRepository: createAddRepository({
      repository: productRepository,
      github,
      checkCiExposure,
      ...ports,
      onMayStart: () => undefined,
    }),
    removeRepository: createRemoveRepository({ repository: productRepository }),
    restoreRepository: createRestoreRepository({
      repository: productRepository,
      github,
      checkCiExposure,
      ...ports,
      onMayStart: () => undefined,
    }),
    recheckCiExposure: createRecheckCiExposure({
      records: ciRecords,
      checkCiExposure,
      onMayStart: () => undefined,
    }),
    recheckRepository: createRecheckRepository({
      products: productRepository,
      checkRepository: createCheckRepository({
        products: productRepository,
        github,
        clock: systemClock,
      }),
      configs: {
        beginRound: () => ({ check: async () => ({ kind: "unsynced" }) }),
      },
      blocks,
      gitTurn: (task) => task(),
      onMayStart: () => undefined,
    }),
    acceptCiExposure: createAcceptCiExposure({
      records: ciRecords,
      blocks,
      clock: systemClock,
      ids: uuidV7IdGenerator,
      onMayStart: () => undefined,
    }),
    redraftPreparation: createRedraftPreparation({
      products: productRepository,
      preparations: preparationRecords,
      configs: { last: () => undefined },
      ...ports,
      ids: uuidV7IdGenerator,
      onMayStart: () => undefined,
    }),
    requestDraft: createRequestDraft({
      products: productRepository,
      preparations: preparationRecords,
      configs: {
        last: () => ({ sha: "a".repeat(40), read: { kind: "missing" } }),
      },
      ...ports,
      ids: uuidV7IdGenerator,
      onMayStart: () => undefined,
    }),
    dismissPreparation: createDismissPreparation({
      products: productRepository,
      preparations: preparationRecords,
      clock: systemClock,
    }),
    approvePreparation: createApprovePreparation({
      products: productRepository,
      preparations: preparationRecords,
      clock: systemClock,
      onMayStart: () => undefined,
    }),
    cancelVerification: createCancelVerification({
      products: productRepository,
      preparations: preparationRecords,
      clock: systemClock,
    }),
    listRepositoryCandidates: createListRepositoryCandidates({
      cache: createSqliteRepositoryCandidateCache(db),
      github,
      clock: systemClock,
      onError: () => undefined,
    }),
    getFactory: createGetFactory({
      settings: settingsRepository,
      status: {
        login: async () => ({ loggedIn: false, expiresAt: null }),
        loginCommand: () => "claude auth login",
        lastRateLimit: () => null,
      },
      runs: runRepository,
      control,
      finishedRuns: createRecentFinishedRuns({ runs: runRepository }),
      workItems: repository,
      products: productRepository,
      preparations: preparationRecords,
      configs: { last: () => undefined },
      blocks,
      state: createStartState(),
      clock: systemClock,
      loginTimeoutMs: 1000,
    }),
    getMetrics: createGetMetrics({ source: createSqliteMetricsSource(db) }),
    updateFactorySettings: createUpdateFactorySettings({
      settings: settingsRepository,
      onSaved: () => {},
      onMayStart: () => {},
    }),
    listRuns: createListRuns({ runs: runRepository, workItems: repository }),
    recordCloseReason: createRecordCloseReason({
      workItems: repository,
      runs: runRepository,
    }),
    retryWorkItem: createRetryWorkItem({
      workItems: repository,
      runs: runRepository,
      git: { removeWorktree: async () => {} },
      cleanups: createSqliteRunCleanupRepository(db),
      control,
      dirs: { runs: "/data/runs" },
      clock: systemClock,
    }),
    holdWorkItem: createHoldWorkItem({
      workItems: repository,
      clock: systemClock,
    }),
    releaseWorkItem: createReleaseWorkItem({
      workItems: repository,
      clock: systemClock,
    }),
    pauseWorkItem: createPauseWorkItem({
      workItems: repository,
      runs: runRepository,
      control,
      clock: systemClock,
    }),
    resumeWorkItem: createResumeWorkItem({
      workItems: repository,
      runs: runRepository,
      clock: systemClock,
      onMayStart: () => {},
    }),
    cancelWorkItem: createCancelWorkItem({
      workItems: repository,
      runs: runRepository,
      control,
      clock: systemClock,
    }),
    uncancelWorkItem: createUncancelWorkItem({
      workItems: repository,
      runs: runRepository,
      git: { hasWorktree: async () => true },
      dirs: { runs: "/data/runs" },
      clock: systemClock,
    }),
    listCiFiles: createListCiFiles({
      runs: runRepository,
      heldCiChanges: createHeldCiChanges(HELD_GIT),
      git: HELD_GIT,
    }),
    readCiFile: createReadCiFile({
      runs: runRepository,
      heldCiChanges: createHeldCiChanges(HELD_GIT),
      git: HELD_GIT,
    }),
    approvePush: createApprovePush({
      workItems: repository,
      runs: runRepository,
      git: HELD_GIT,
      dirs: { runs: "/data/runs" },
      clock: systemClock,
      onMayStart: () => {},
    }),
    approveDraft: createApproveDraft({
      workItems: repository,
      runs: runRepository,
      clock: systemClock,
      onMayStart: () => {},
    }),
  });
});

afterEach(() => {
  db.$client.close();
});

function post(body: unknown) {
  return api.request("/api/work-items", {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function patch(id: string, body: unknown) {
  return api.request(`/api/work-items/${id}`, {
    method: "PATCH",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function remove(id: string) {
  return api.request(`/api/work-items/${id}`, {
    method: "DELETE",
    headers: HEADERS,
  });
}

function restore(id: string) {
  return api.request(`/api/work-items/${id}/restore`, {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: "{}",
  });
}

function move(id: string, afterId: string | null) {
  return api.request(`/api/work-items/${id}/move`, {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify({ afterId }),
  });
}

async function listIds(): Promise<string[]> {
  const list = z
    .object({ items: z.array(z.object({ id: z.string() })) })
    .parse(await get("/api/work-items"));
  return list.items.map((item) => item.id);
}

async function addItem(): Promise<string> {
  const added = await post({
    title: "Add a work item",
    kind: "chore",
    description: "Why",
  });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
}

// 進行中の実行を持つ、進行中の作業項目を足す。
async function addRunningItem(): Promise<string> {
  const id = await addItem();
  createSqliteRunRepository(db).add({
    id: "run-1",
    workItemId: id,
    attempt: 1,
    repository: "acme/web",
    branch: "feature/afk-1",
    startedAt: new Date("2026-12-04T09:00:00.000Z"),
  });
  db.update(workItems)
    .set({ status: "running" })
    .where(eq(workItems.id, id))
    .run();
  return id;
}

function action(id: string, path: "pause" | "resume" | "cancel" | "uncancel") {
  return api.request(`/api/work-items/${id}/${path}`, {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: "{}",
  });
}

async function get(path: string): Promise<unknown> {
  const response = await api.request(path, { headers: HEADERS });
  return response.json();
}

describe("assembled API", () => {
  test("lists and shows an added item", async () => {
    const added = await post({
      title: "Add a work item",
      kind: "chore",
      description: "Why",
    });
    const { id } = z.object({ id: z.uuid() }).parse(await added.json());

    const pages = {
      list: await get("/api/work-items"),
      detail: await get(`/api/work-items/${id}`),
    };

    expect(pages).toEqual({
      list: {
        items: [
          {
            id,
            number: 1,
            kind: "chore",
            title: "Add a work item",
            source: "ui",
            status: "todo",
            productId: null,
            createdAt: expect.any(String),
            finishedAt: null,
            run: null,
            repository: null,
            startBlocker: "no_product",
            preparation: null,
          },
        ],
        doneCount: 0,
        doneCountByProduct: {},
      },
      detail: {
        id,
        number: 1,
        kind: "chore",
        title: "Add a work item",
        description: "Why",
        source: "ui",
        status: "todo",
        productId: null,
        repository: null,
        startBlocker: "no_product",
        preparation: null,
        configIssues: null,
        canceledMidRun: false,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    });
  });

  test("lists the latest run of an item", async () => {
    const id = await addItem();
    const runs = createSqliteRunRepository(db);
    runs.add({
      id: "run-1",
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: new Date("2026-12-04T09:00:00.000Z"),
    });
    runs.update("run-1", {
      phase: "verifying",
      fixCount: 2,
      result: "failed",
      failureKind: "checks_failed",
      prNumber: 7,
      prUrl: "https://github.com/acme/web/pull/7",
    });
    runs.add({
      id: "run-2",
      workItemId: id,
      attempt: 2,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: new Date("2026-12-04T10:00:00.000Z"),
    });

    expect(await get("/api/work-items")).toMatchObject({
      items: [
        {
          run: {
            phase: "preparing",
            fixCount: 0,
            result: "running",
            failureKind: null,
            startedAt: "2026-12-04T10:00:00.000Z",
            prNumber: null,
            prUrl: null,
          },
        },
      ],
    });
  });

  test("numbers two added items 1 and 2", async () => {
    await addItem();
    await addItem();

    const list = z
      .object({ items: z.array(z.object({ number: z.number() })) })
      .parse(await get("/api/work-items"));

    expect(list.items.map((item) => item.number)).toEqual([1, 2]);
  });

  test("rejects an item against the rules", async () => {
    const response = await post({ title: " ", kind: "feature" });

    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 400,
      body: {
        errors: [{ field: "title", code: "required" }],
      },
    });
  });

  test("shows the edited title", async () => {
    const id = await addItem();

    await patch(id, { title: "Renamed" });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      title: "Renamed",
    });
  });

  test("keeps the fields that were not sent", async () => {
    const id = await addItem();

    await patch(id, { kind: "bug" });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      title: "Add a work item",
      description: "Why",
    });
  });

  test("returns 404 for an unknown item", async () => {
    const response = await patch("0192ce07-8c4f-7d66-afec-2482b5c9b03c", {
      title: "Renamed",
    });

    expect(response.status).toBe(404);
  });

  test("leaves a deleted item out of the list", async () => {
    const id = await addItem();

    await remove(id);

    expect(await get("/api/work-items")).toEqual({
      items: [],
      doneCount: 0,
      doneCountByProduct: {},
    });
  });

  test("moves a finished item from the list to the done list", async () => {
    const id = await addItem();
    db.update(workItems)
      .set({ status: "done" })
      .where(eq(workItems.id, id))
      .run();

    const pages = {
      list: await get("/api/work-items"),
      done: await get("/api/work-items/done"),
    };

    expect(pages).toMatchObject({
      list: { items: [], doneCount: 1 },
      done: { items: [{ id, status: "done" }], hasMore: false },
    });
  });

  test("returns 404 for the detail of a deleted item", async () => {
    const id = await addItem();
    await remove(id);

    const response = await api.request(`/api/work-items/${id}`, {
      headers: HEADERS,
    });

    expect(response.status).toBe(404);
  });

  test("lists no runs for an item that has none", async () => {
    const id = await addItem();

    expect(await get(`/api/work-items/${id}/runs`)).toEqual({ items: [] });
  });

  test("returns 404 for the runs of a deleted item", async () => {
    const id = await addItem();
    await remove(id);

    const response = await api.request(`/api/work-items/${id}/runs`, {
      headers: HEADERS,
    });

    expect(response.status).toBe(404);
  });

  test("does not edit a deleted item", async () => {
    const id = await addItem();
    await remove(id);

    const response = await patch(id, { title: "Renamed" });

    expect(response.status).toBe(404);
  });

  test("returns 404 when deleting an item twice", async () => {
    const id = await addItem();
    await remove(id);

    const response = await remove(id);

    expect(response.status).toBe(404);
  });

  test("shows a restored item again", async () => {
    const id = await addItem();
    await remove(id);

    await restore(id);

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      title: "Add a work item",
    });
  });

  test("moves an item in the list", async () => {
    const a = await addItem();
    const b = await addItem();
    const c = await addItem();

    await move(c, a);

    expect(await listIds()).toEqual([a, c, b]);
  });

  test("returns 409 when the anchor is deleted", async () => {
    const a = await addItem();
    const b = await addItem();
    await remove(a);

    const response = await move(b, a);

    expect(response.status).toBe(409);
  });

  test("returns 404 when the moved item is deleted", async () => {
    const a = await addItem();
    const b = await addItem();
    await remove(b);

    const response = await move(b, a);

    expect(response.status).toBe(404);
  });
});

// JSON の本文を送る。
function send(method: string, path: string, body: unknown) {
  return api.request(path, {
    method,
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function addProduct(name: string): Promise<string> {
  const added = await send("POST", "/api/products", { name });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
}

async function addRepository(
  productId: string,
  fullName: string,
): Promise<string> {
  const added = await send("POST", `/api/products/${productId}/repositories`, {
    githubId: `R_${fullName}`,
  });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
}

// リポジトリの準備の操作が 204 を返したことを確かめる。違えば例外で止め、準備の失敗を確認の失敗と取り違えないようにする。
function expectNoContent(response: Response): void {
  z.literal(204).parse(response.status);
}

// プロダクトを作ってリポジトリを登録し、外してから元に戻す。プロダクトの ID を返す。
async function removeAndRestore(fullName: string): Promise<string> {
  const id = await addProduct("ブログ");
  const repositoryId = await addRepository(id, fullName);
  expectNoContent(
    await api.request(`/api/products/${id}/repositories/${repositoryId}`, {
      method: "DELETE",
      headers: HEADERS,
    }),
  );
  expectNoContent(
    await send("POST", `/api/products/${id}/repositories/restore`, {
      githubId: `R_${fullName}`,
    }),
  );
  return id;
}

async function addItemOf(productId: string): Promise<string> {
  const added = await post({ title: "T", kind: "feature", productId });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
}

async function deleteProduct(id: string): Promise<void> {
  expectNoContent(
    await api.request(`/api/products/${id}`, {
      method: "DELETE",
      headers: HEADERS,
    }),
  );
}

type DeletedProduct = { readonly id: string; readonly repositoryId: string };

// プロダクトを作ってリポジトリを登録し、プロダクトを消す。
// リポジトリの行は、掃除までは残る。外す操作が、行がないから 404 になるのではないことを確かめるため。
async function addDeletedProduct(): Promise<DeletedProduct> {
  const id = await addProduct("ブログ");
  const repositoryId = await addRepository(id, "acme/blog-web");
  await deleteProduct(id);
  return { id, repositoryId };
}

async function fullNamesOf(id: string): Promise<string[]> {
  return z
    .object({ repositories: z.array(z.object({ fullName: z.string() })) })
    .parse(await get(`/api/products/${id}`))
    .repositories.map((repository) => repository.fullName);
}

describe("assembled product API", () => {
  test("rejects a second alive product with the same name", async () => {
    await addProduct("ブログ");

    const response = await send("POST", "/api/products", { name: "ブログ" });

    expect(response.status).toBe(409);
  });

  test("leaves a deleted product out of the list", async () => {
    const id = await addProduct("ブログ");

    await api.request(`/api/products/${id}`, {
      method: "DELETE",
      headers: HEADERS,
    });

    expect(await get("/api/products")).toEqual({ items: [] });
  });

  test("registers a removed repository again", async () => {
    const id = await removeAndRestore("acme/blog-web");

    expect(await fullNamesOf(id)).toEqual(["acme/blog-web"]);
  });

  test.each<[string, string, (product: DeletedProduct) => string, unknown]>([
    ["show", "GET", ({ id }) => `/api/products/${id}`, undefined],
    ["rename", "PATCH", ({ id }) => `/api/products/${id}`, { name: "日記" }],
    [
      "add a repository",
      "POST",
      ({ id }) => `/api/products/${id}/repositories`,
      { githubId: "R_acme/blog-api" },
    ],
    [
      "remove a repository",
      "DELETE",
      ({ id, repositoryId }) =>
        `/api/products/${id}/repositories/${repositoryId}`,
      undefined,
    ],
    [
      "restore a repository",
      "POST",
      ({ id }) => `/api/products/${id}/repositories/restore`,
      { githubId: "R_acme/blog-api" },
    ],
  ])(
    "returns 404 under a deleted product (%s)",
    async (_case, method, pathOf, body) => {
      const product = await addDeletedProduct();

      const response =
        body === undefined
          ? await api.request(pathOf(product), { method, headers: HEADERS })
          : await send(method, pathOf(product), body);

      expect({ status: response.status, body: await response.json() }).toEqual({
        status: 404,
        body: { error: "Not Found" },
      });
    },
  );

  test("asks to confirm removing a repository that a waiting item uses", async () => {
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");
    await addItemOf(id);

    const response = await send(
      "DELETE",
      `/api/products/${id}/repositories/${repositoryId}`,
      {},
    );

    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 409,
      body: { code: "confirm_required", workItemCount: 1 },
    });
  });

  test("checks GitHub again when restoring a repository", async () => {
    await removeAndRestore("acme/blog-web");

    expect(asked.byId).toBe(2);
  });

  test("lists the candidates with the time they were read", async () => {
    expect(await get("/api/github/repositories")).toMatchObject({
      items: [
        {
          githubId: "R_acme/blog-web",
          fullName: "acme/blog-web",
          isPrivate: false,
        },
      ],
      fetchedAt: expect.any(String),
    });
  });

  test("reads the candidates from the database within ten minutes", async () => {
    await get("/api/github/repositories");

    await get("/api/github/repositories");

    expect(asked.lists).toBe(1);
  });

  test("reads the candidates again on refresh", async () => {
    await get("/api/github/repositories");

    await get("/api/github/repositories?refresh=1");

    expect(asked.lists).toBe(2);
  });
});

describe("assembled CI API", () => {
  const ciSchema = z.object({
    repositories: z.array(
      z.object({
        ci: z.object({
          state: z.string(),
          findingsKey: z.string(),
        }),
      }),
    ),
  });

  // プロダクトの最初のリポジトリの CI の状態を読む。
  async function ciOf(productId: string) {
    const [repository] = ciSchema.parse(
      await get(`/api/products/${productId}`),
    ).repositories;
    if (repository === undefined) throw new Error("No repository");
    return repository.ci;
  }

  test("shows the CI state found at registration", async () => {
    ciSettings = EXPOSED_CI;
    const id = await addProduct("ブログ");
    await addRepository(id, "acme/blog-web");

    expect((await ciOf(id)).state).toBe("needs_decision");
  });

  test("accepts the findings the screen showed", async () => {
    ciSettings = EXPOSED_CI;
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");
    const shown = await ciOf(id);
    await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/ci-acceptance`,
      { findingsKey: shown.findingsKey, choice: "accept" },
    );

    expect((await ciOf(id)).state).toBe("accepted");
  });

  test("refuses to accept findings the screen did not show", async () => {
    ciSettings = EXPOSED_CI;
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");

    const response = await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/ci-acceptance`,
      { findingsKey: "[]", choice: "accept" },
    );

    expect(response.status).toBe(409);
  });

  test("checks the CI again on request", async () => {
    ciSettings = EXPOSED_CI;
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");
    ciSettings = SAFE_CI;

    await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/ci-check`,
      {},
    );

    expect((await ciOf(id)).state).toBe("safe");
  });

  test("checks the repository again on request", async () => {
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");

    const response = await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/repository-check`,
      {},
    );

    expect(response.status).toBe(204);
  });

  test("does not check the repository of another product", async () => {
    const id = await addProduct("ブログ");
    const otherId = await addProduct("メモ");
    const repositoryId = await addRepository(otherId, "acme/blog-web");

    const response = await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/repository-check`,
      {},
    );

    expect(response.status).toBe(404);
  });

  test("does not check a repository of another product", async () => {
    const id = await addProduct("ブログ");
    const otherId = await addProduct("メモ");
    const repositoryId = await addRepository(otherId, "acme/blog-web");

    const response = await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/ci-check`,
      {},
    );

    expect(response.status).toBe(404);
  });

  test("does not accept for a repository of another product", async () => {
    ciSettings = EXPOSED_CI;
    const id = await addProduct("ブログ");
    const otherId = await addProduct("メモ");
    const repositoryId = await addRepository(otherId, "acme/blog-web");
    const shown = await ciOf(otherId);

    const response = await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/ci-acceptance`,
      { findingsKey: shown.findingsKey, choice: "accept" },
    );

    expect(response.status).toBe(404);
  });
});

describe("assembled preparation API", () => {
  const preparationSchema = z.object({
    repositories: z.array(
      z.object({
        preparation: z
          .object({ kind: z.string(), id: z.string().optional() })
          .nullable(),
      }),
    ),
  });

  async function preparationOf(productId: string) {
    const [repository] = preparationSchema.parse(
      await get(`/api/products/${productId}`),
    ).repositories;
    if (repository === undefined) throw new Error("No repository");
    return repository.preparation;
  }

  // 登録したリポジトリに、承認待ちの試みを足す。
  function addAwaitingApproval(): Preparation {
    const awaiting: Preparation = {
      ...newAttempt({
        id: "0192ce07-8c4f-7d66-afec-2482b5c9b100",
        repository: { fullName: "acme/blog-web", githubId: "R_acme/blog-web" },
        trigger: "auto",
        baseSha: "a".repeat(40),
        now: new Date(),
      }),
      state: "awaiting_approval",
      version: 1,
      draft: {
        setup: [],
        checks: [],
        prTemplate: null,
        protectedPaths: [],
        excluded: [],
        removedChecks: [],
        reviewPoints: [],
        claudeMd: null,
      },
    };
    preparationRecords.add(awaiting);
    return awaiting;
  }

  test("dismisses the shown draft", async () => {
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");
    const awaiting = addAwaitingApproval();

    await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/preparation/dismiss`,
      { preparationId: awaiting.id, version: awaiting.version },
    );

    expect((await preparationOf(id))?.kind).toBe("dismissed");
  });

  test("queues a draft for a repository without an attempt", async () => {
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");

    const response = await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/preparation/draft`,
      {},
    );

    expect([response.status, (await preparationOf(id))?.kind]).toEqual([
      204,
      "drafting",
    ]);
  });

  test("queues a redraft of the shown draft", async () => {
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");
    const awaiting = addAwaitingApproval();

    await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/preparation/redraft`,
      { preparationId: awaiting.id, version: awaiting.version },
    );

    expect((await preparationOf(id))?.kind).toBe("drafting");
  });

  test("approves the shown draft and queues its verification", async () => {
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");
    const awaiting = addAwaitingApproval();

    const response = await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/preparation/approve`,
      {
        preparationId: awaiting.id,
        version: awaiting.version,
        config: {
          setup: [],
          checks: [{ name: "test", run: "bun test" }],
          prTemplate: null,
          protectedPaths: [],
        },
        claudeMd: false,
      },
    );

    expect([response.status, (await preparationOf(id))?.kind]).toEqual([
      204,
      "verify_queued",
    ]);
  });

  test("cancels the queued verification of the shown draft", async () => {
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");
    const awaiting = addAwaitingApproval();
    preparationRecords.update(awaiting.id, "awaiting_approval", {
      state: "verify_queued",
      updatedAt: new Date(),
    });

    const response = await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/preparation/cancel`,
      { preparationId: awaiting.id, version: awaiting.version },
    );

    expect([response.status, (await preparationOf(id))?.kind]).toEqual([
      204,
      "awaiting_approval",
    ]);
  });

  test("refuses a draft the screen did not show", async () => {
    const id = await addProduct("ブログ");
    const repositoryId = await addRepository(id, "acme/blog-web");
    const awaiting = addAwaitingApproval();

    const response = await send(
      "POST",
      `/api/products/${id}/repositories/${repositoryId}/preparation/dismiss`,
      { preparationId: awaiting.id, version: awaiting.version + 1 },
    );

    expect(response.status).toBe(409);
  });
});

describe("assembled work item product API", () => {
  test("rejects an item for a deleted product", async () => {
    const productId = await addProduct("ブログ");
    await deleteProduct(productId);

    const response = await post({ title: "T", kind: "feature", productId });

    expect(await response.json()).toEqual({
      errors: [{ field: "productId", code: "invalid_value" }],
    });
  });

  test("shows the product of an added item", async () => {
    const productId = await addProduct("ブログ");
    const itemId = await addItemOf(productId);

    expect(await get(`/api/work-items/${itemId}`)).toMatchObject({ productId });
  });

  test("shows an item of a deleted product as undecided", async () => {
    const productId = await addProduct("ブログ");
    const itemId = await addItemOf(productId);
    await deleteProduct(productId);

    expect(await get(`/api/work-items/${itemId}`)).toMatchObject({
      productId: null,
    });
  });

  test("keeps an item undecided after the product is restored once it was set undecided", async () => {
    const productId = await addProduct("ブログ");
    const itemId = await addItemOf(productId);
    await deleteProduct(productId);
    expectNoContent(await patch(itemId, { productId: null }));
    expectNoContent(
      await send("POST", `/api/products/${productId}/restore`, {}),
    );

    expect(await get(`/api/work-items/${itemId}`)).toMatchObject({
      productId: null,
    });
  });

  test("shows the product again after the product is restored", async () => {
    const productId = await addProduct("ブログ");
    const itemId = await addItemOf(productId);
    await deleteProduct(productId);
    expectNoContent(
      await send("POST", `/api/products/${productId}/restore`, {}),
    );

    expect(await get(`/api/work-items/${itemId}`)).toMatchObject({ productId });
  });
});

// リポジトリを3つ持つプロダクトを作る。
// 1つを外しても2つ残り、選んでいないときに実際に使うリポジトリが決まらないようにするため。
async function addProductWithRepositories(
  name: string,
): Promise<{ readonly id: string; readonly webId: string }> {
  const id = await addProduct(name);
  await addRepository(id, "acme/api");
  await addRepository(id, "acme/docs");
  const webId = await addRepository(id, "acme/web");
  return { id, webId };
}

async function addItemWith(
  productId: string,
  repository: string,
): Promise<string> {
  const added = await post({
    title: "T",
    kind: "feature",
    productId,
    repository,
  });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
}

async function removeRepositoryOf(
  productId: string,
  repositoryId: string,
): Promise<void> {
  expectNoContent(
    await send(
      "DELETE",
      `/api/products/${productId}/repositories/${repositoryId}`,
      { confirmed: true },
    ),
  );
}

async function repositoryOf(itemId: string): Promise<string | null> {
  return z
    .object({ repository: z.string().nullable() })
    .parse(await get(`/api/work-items/${itemId}`)).repository;
}

describe("assembled work item repository API", () => {
  test("shows the chosen repository of an added item", async () => {
    const product = await addProductWithRepositories("ブログ");
    const itemId = await addItemWith(product.id, "acme/web");

    expect(await repositoryOf(itemId)).toBe("acme/web");
  });

  test("shows no repository once the chosen one is removed from the product", async () => {
    const product = await addProductWithRepositories("ブログ");
    const itemId = await addItemWith(product.id, "acme/web");
    await removeRepositoryOf(product.id, product.webId);

    expect(await repositoryOf(itemId)).toBeNull();
  });

  test("shows the chosen repository again once it is restored", async () => {
    const product = await addProductWithRepositories("ブログ");
    const itemId = await addItemWith(product.id, "acme/web");
    await removeRepositoryOf(product.id, product.webId);
    expectNoContent(
      await send("POST", `/api/products/${product.id}/repositories/restore`, {
        githubId: "R_acme/web",
      }),
    );

    expect(await repositoryOf(itemId)).toBe("acme/web");
  });

  test("drops the repository when the product changes", async () => {
    const blog = await addProductWithRepositories("ブログ");
    const notes = await addProductWithRepositories("メモ");
    const itemId = await addItemWith(blog.id, "acme/web");
    expectNoContent(await patch(itemId, { productId: notes.id }));

    expect(await repositoryOf(itemId)).toBeNull();
  });

  test("lists the products with their repositories", async () => {
    const id = await addProduct("ブログ");
    await addRepository(id, "acme/web");
    await addRepository(id, "acme/api");

    expect(await get("/api/products")).toEqual({
      items: [{ id, name: "ブログ", repositories: ["acme/api", "acme/web"] }],
    });
  });
});

describe("assembled factory API", () => {
  test("shows a settings change in the factory state", async () => {
    await api.request("/api/factory/settings", {
      method: "PATCH",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({
        autoRun: true,
        keepAwake: false,
        reviewBacklogLimit: 5,
      }),
    });

    const factory = await get("/api/factory");

    expect(factory).toMatchObject({
      settings: { autoRun: true, keepAwake: false, reviewBacklogLimit: 5 },
    });
  });

  test("pauses a running work item", async () => {
    const id = await addRunningItem();

    await action(id, "pause");

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "paused",
    });
  });

  test("counts the paused work items in the factory state", async () => {
    await action(await addRunningItem(), "pause");

    expect(await get("/api/factory")).toMatchObject({ pausedCount: 1 });
  });

  test("records the resume request on the paused run", async () => {
    const id = await addRunningItem();
    await action(id, "pause");

    await action(id, "resume");

    expect(
      createSqliteRunRepository(db).findById("run-1")?.resumeRequestedAt,
    ).toBeInstanceOf(Date);
  });

  test("refuses to resume a work item that is not paused", async () => {
    const id = await addRunningItem();

    const response = await action(id, "resume");

    expect(response.status).toBe(409);
  });

  test("cancels a running work item", async () => {
    const id = await addRunningItem();

    await action(id, "cancel");

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "canceled",
    });
  });

  test("schedules the cleanup of a canceled run", async () => {
    await action(await addRunningItem(), "cancel");

    expect(createSqliteRunCleanupRepository(db).take("run-1")).toMatchObject({
      runId: "run-1",
      removeRunFolder: false,
    });
  });

  test("refuses to cancel a work item in review", async () => {
    const id = await addRunningItem();
    db.update(workItems)
      .set({ status: "in_review" })
      .where(eq(workItems.id, id))
      .run();

    const response = await action(id, "cancel");

    expect(response.status).toBe(409);
  });

  test("returns a canceled work item to paused on undo", async () => {
    const id = await addRunningItem();
    await action(id, "cancel");

    await action(id, "uncancel");

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "paused",
    });
  });

  test("tells that a work item was canceled mid run", async () => {
    const id = await addRunningItem();

    await action(id, "cancel");

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      canceledMidRun: true,
    });
  });

  test("refuses to undo a cancel whose cleanup was taken", async () => {
    const id = await addRunningItem();
    await action(id, "cancel");
    createSqliteRunCleanupRepository(db).take("run-1");

    const response = await action(id, "uncancel");

    expect(response.status).toBe(409);
  });

  test("returns a failed work item to todo on retry", async () => {
    const id = await addItem();
    db.update(workItems)
      .set({ status: "failed" })
      .where(eq(workItems.id, id))
      .run();

    await api.request(`/api/work-items/${id}/retry`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: "{}",
    });

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      status: "todo",
    });
  });
});

describe("assembled CI files API", () => {
  // 作業項目を足し、CI のファイルの変更で止めた実行を持つ一時停止にする。
  async function addHeldItem(): Promise<string> {
    const id = await addItem();
    const at = new Date("2026-12-06T09:00:00.000Z");
    createSqliteRunRepository(db).add({
      id: HELD_RUN_ID,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "feature/afk-1",
      startedAt: at,
    });
    createSqliteRunRepository(db).update(HELD_RUN_ID, {
      startSha: "a".repeat(40),
      phase: "publishing",
      result: "paused",
      pauseReason: "ci_files_changed",
      pausedAt: at,
      heldSha: HELD_HEAD,
      heldAt: at,
    });
    db.update(workItems)
      .set({ status: "paused" })
      .where(eq(workItems.id, id))
      .run();
    return id;
  }

  function approve(id: string, head: string) {
    return api.request(
      `/api/work-items/${id}/runs/${HELD_RUN_ID}/push-approval`,
      {
        method: "POST",
        headers: { ...HEADERS, "Content-Type": "application/json" },
        body: JSON.stringify({ head }),
      },
    );
  }

  test("lists the CI files of the held run", async () => {
    const id = await addHeldItem();

    expect(
      await get(`/api/work-items/${id}/runs/${HELD_RUN_ID}/ci-files`),
    ).toMatchObject({
      head: HELD_HEAD,
      files: [{ path: ".github/workflows/ci.yml", change: "modified" }],
      omitted: 0,
    });
  });

  test("returns the content of a held file", async () => {
    const id = await addHeldItem();

    expect(
      await get(
        `/api/work-items/${id}/runs/${HELD_RUN_ID}/ci-files/content?path=.github%2Fworkflows%2Fci.yml&head=${HELD_HEAD}`,
      ),
    ).toEqual({
      kind: "text",
      before: "on: push\n",
      after: "on: pull_request\n",
    });
  });

  test("records the approved commit", async () => {
    const id = await addHeldItem();

    await approve(id, HELD_HEAD);

    expect(
      createSqliteRunRepository(db).findById(HELD_RUN_ID)?.pushAllowedSha,
    ).toBe(HELD_HEAD);
  });

  test("returns 409 for a commit the screen did not show", async () => {
    const id = await addHeldItem();

    expect((await approve(id, "c".repeat(40))).status).toBe(409);
  });
});

describe("assembled setup API", () => {
  const RUN_ID = "0192ce07-9999-7000-8000-000000000001";
  const DRAFT: ConfigDraft = {
    setup: [{ run: "bun install", source: null, reason: "lockfile" }],
    checks: [{ name: "test", run: "bun test", source: null, reason: "tests" }],
    prTemplate: null,
    protectedPaths: [],
    excluded: [],
    removedChecks: [],
    reviewPoints: [],
    claudeMd: null,
  };
  const APPROVAL_BODY = {
    version: 1,
    setup: ["bun install --frozen-lockfile"],
    checks: [{ name: "test", run: "bun test" }],
    claudeMd: false,
  };

  // 初期設定の項目を足し、設定の案の承認を待つ一時停止にする。
  async function addPausedSetup(): Promise<string> {
    const added = await post({
      title: "acme/web の初期設定",
      kind: "setup",
      description: "",
    });
    const id = z.object({ id: z.uuid() }).parse(await added.json()).id;
    const at = new Date("2026-12-08T09:00:00.000Z");
    createSqliteRunRepository(db).add({
      id: RUN_ID,
      workItemId: id,
      attempt: 1,
      repository: "acme/web",
      branch: "chore/afk-1",
      startedAt: at,
    });
    createSqliteRunRepository(db).update(RUN_ID, {
      startSha: "a".repeat(40),
      phase: "drafting",
      result: "paused",
      pauseReason: "draft_approval",
      pausedAt: at,
      setupDraft: DRAFT,
      setupVersion: 1,
    });
    db.update(workItems)
      .set({ status: "paused" })
      .where(eq(workItems.id, id))
      .run();
    return id;
  }

  function approve(id: string, body: unknown) {
    return api.request(`/api/work-items/${id}/runs/${RUN_ID}/draft-approval`, {
      method: "POST",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  test("adds a work item of the setup kind", async () => {
    const id = await addPausedSetup();

    expect(await get(`/api/work-items/${id}`)).toMatchObject({
      kind: "setup",
    });
  });

  test("shows the draft of the run on the screen", async () => {
    const id = await addPausedSetup();

    expect(await get(`/api/work-items/${id}/runs`)).toMatchObject({
      items: [
        {
          pauseReason: "draft_approval",
          setup: {
            version: 1,
            approved: false,
            draft: { checks: [{ name: "test", edited: false }] },
          },
        },
      ],
    });
  });

  test("stores the approval and asks for the resume", async () => {
    const id = await addPausedSetup();

    await approve(id, APPROVAL_BODY);

    const run = createSqliteRunRepository(db).findById(RUN_ID);
    expect({
      approval: run?.setupApproval,
      resumeAsked: run?.resumeRequestedAt !== null,
    }).toEqual({
      approval: {
        version: 1,
        config: {
          setup: ["bun install --frozen-lockfile"],
          checks: [{ name: "test", run: "bun test" }],
          prTemplate: null,
          protectedPaths: [],
        },
        claudeMd: false,
      },
      resumeAsked: true,
    });
  });

  test("shows the approved commands, marked as edited, after the approval", async () => {
    const id = await addPausedSetup();
    await approve(id, APPROVAL_BODY);

    expect(await get(`/api/work-items/${id}/runs`)).toMatchObject({
      items: [
        {
          resumeRequested: true,
          setup: {
            approved: true,
            draft: {
              setup: [{ run: "bun install --frozen-lockfile", edited: true }],
            },
          },
        },
      ],
    });
  });

  test("leaves the approval in the history", async () => {
    const id = await addPausedSetup();

    await approve(id, APPROVAL_BODY);

    const [change] = db
      .select({
        reason: workItemStatusChanges.reason,
        actor: workItemStatusChanges.actor,
      })
      .from(workItemStatusChanges)
      .where(eq(workItemStatusChanges.workItemId, id))
      .all();
    expect(change).toEqual({ reason: "draft_approved", actor: "human" });
  });

  test("answers 409 to an approval of an old version", async () => {
    const id = await addPausedSetup();

    expect((await approve(id, { ...APPROVAL_BODY, version: 0 })).status).toBe(
      409,
    );
  });

  test("answers 400 to a command that is not printable ASCII", async () => {
    const id = await addPausedSetup();

    expect(
      (await approve(id, { ...APPROVAL_BODY, setup: ["bun\ninstall"] })).status,
    ).toBe(400);
  });

  test.each([
    ["to the setup kind", "chore", "setup"],
    ["from the setup kind", "setup", "chore"],
  ])("refuses to change the kind %s", async (_case, from, to) => {
    const added = await post({ title: "Item", kind: from, description: "" });
    const { id } = z.object({ id: z.uuid() }).parse(await added.json());

    const response = await api.request(`/api/work-items/${id}`, {
      method: "PATCH",
      headers: { ...HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify({ kind: to }),
    });

    expect({
      status: response.status,
      body: await response.json(),
    }).toEqual({
      status: 400,
      body: { errors: [{ field: "kind", code: "locked" }] },
    });
  });
});
