import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { z } from "zod";
import { createAddWorkItem } from "@/server/application/add-work-item";
import { createGetWorkItem } from "@/server/application/get-work-item";
import { createListWorkItems } from "@/server/application/list-work-items";
import {
  type AppDatabase,
  openDatabase,
} from "@/server/infrastructure/db/open-database";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { systemClock } from "@/server/infrastructure/system-clock";
import { uuidV7IdGenerator } from "@/server/infrastructure/uuid-v7-id-generator";
import { createApi } from "@/server/presentation/api";

const HEADERS = { Host: "127.0.0.1:3000" };

let db: AppDatabase;
let api: ReturnType<typeof createApi>;

// main.ts と同じ組み立てを、本物のリポジトリと :memory: の DB で行う。
beforeEach(() => {
  db = openDatabase(":memory:");
  const repository = createSqliteWorkItemRepository(db);
  api = createApi({
    addWorkItem: createAddWorkItem({
      repository,
      clock: systemClock,
      idGenerator: uuidV7IdGenerator,
    }),
    listWorkItems: createListWorkItems({ repository }),
    getWorkItem: createGetWorkItem({ repository }),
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
      acceptanceCriteria: ["A", "B"],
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
            kind: "chore",
            title: "Add a work item",
            status: "todo",
            acceptanceCriterionCount: 2,
            createdAt: expect.any(String),
          },
        ],
      },
      detail: {
        id,
        kind: "chore",
        title: "Add a work item",
        description: "Why",
        status: "todo",
        createdAt: expect.any(String),
        acceptanceCriteria: [
          { id: expect.any(String), text: "A" },
          { id: expect.any(String), text: "B" },
        ],
      },
    });
  });

  test("rejects an item against the rules", async () => {
    const response = await post({
      title: " ",
      kind: "feature",
      acceptanceCriteria: [],
    });

    expect({ status: response.status, body: await response.json() }).toEqual({
      status: 400,
      body: {
        errors: [
          { field: "title", code: "required" },
          { field: "acceptanceCriteria", code: "too_few", min: 1 },
        ],
      },
    });
  });
});
