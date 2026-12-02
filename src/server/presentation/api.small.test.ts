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

import { type ApiUseCases, createApi } from "@/server/presentation/api";

const ID = "0192ce07-8c4f-7d66-afec-2482b5c9b03c";
const CREATED_AT = new Date("2026-12-01T09:00:00.123Z");
const UPDATED_AT = new Date("2026-12-01T10:30:00.456Z");
const HOST = { Host: "127.0.0.1:3000" };
const ANCHOR = "0192ce07-8c4f-7d66-afec-2482b5c9b03d";

type AddInput = Parameters<ApiUseCases["addWorkItem"]>[0];
type UpdateCall = Parameters<ApiUseCases["updateWorkItem"]>;

function fakeUseCases(overrides: Partial<ApiUseCases> = {}): ApiUseCases {
  return {
    addWorkItem: () => ({ ok: true, value: { id: ID } }),
    listWorkItems: () => [],
    getWorkItem: () => undefined,
    updateWorkItem: () => ({ ok: true }),
    deleteWorkItem: () => ({ ok: true }),
    restoreWorkItem: () => ({ ok: true }),
    moveWorkItem: () => ({ ok: true }),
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
      listWorkItems: () => [
        {
          id: ID,
          title: "Add a work item",
          kind: "feature",
          status: "todo",
          position: 0,
          createdAt: CREATED_AT,
        },
      ],
    });

    const result = await send(useCases, "/api/work-items");

    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            id: ID,
            kind: "feature",
            title: "Add a work item",
            status: "todo",
            createdAt: "2026-12-01T09:00:00.123Z",
          },
        ],
      },
    });
  });
});

describe("GET /api/work-items/:id", () => {
  test("returns the whole item", async () => {
    const useCases = fakeUseCases({
      getWorkItem: (id) => ({
        id,
        title: "Add a work item",
        kind: "bug",
        description: "Line 1\nLine 2",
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
        kind: "bug",
        title: "Add a work item",
        description: "Line 1\nLine 2",
        status: "todo",
        createdAt: "2026-12-01T09:00:00.123Z",
        updatedAt: "2026-12-01T10:30:00.456Z",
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

    expect(received).toEqual([{ ...VALID_BODY, description: "" }]);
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

    expect(result).toEqual({ status: 409, body: { error: "Conflict" } });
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
