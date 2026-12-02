import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { z } from "zod";
import { createAddWorkItem } from "@/server/application/add-work-item";
import { createGetWorkItem } from "@/server/application/get-work-item";
import { createListWorkItems } from "@/server/application/list-work-items";
import { createUpdateWorkItem } from "@/server/application/update-work-item";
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
    updateWorkItem: createUpdateWorkItem({ repository, clock: systemClock }),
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

async function addItem(): Promise<string> {
  const added = await post({
    title: "Add a work item",
    kind: "chore",
    description: "Why",
  });
  return z.object({ id: z.uuid() }).parse(await added.json()).id;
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
            kind: "chore",
            title: "Add a work item",
            status: "todo",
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
        updatedAt: expect.any(String),
      },
    });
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
});
