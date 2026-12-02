import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { z } from "zod";

import { createAddWorkItem } from "@/server/application/add-work-item";
import { createDeleteWorkItem } from "@/server/application/delete-work-item";
import { createGetWorkItem } from "@/server/application/get-work-item";
import { createListWorkItems } from "@/server/application/list-work-items";
import { createMoveWorkItem } from "@/server/application/move-work-item";
import { createRestoreWorkItem } from "@/server/application/restore-work-item";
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
    deleteWorkItem: createDeleteWorkItem({ repository, clock: systemClock }),
    restoreWorkItem: createRestoreWorkItem({ repository }),
    moveWorkItem: createMoveWorkItem({ repository }),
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

  test("leaves a deleted item out of the list", async () => {
    const id = await addItem();

    await remove(id);

    expect(await get("/api/work-items")).toEqual({ items: [] });
  });

  test("returns 404 for the detail of a deleted item", async () => {
    const id = await addItem();
    await remove(id);

    const response = await api.request(`/api/work-items/${id}`, {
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
