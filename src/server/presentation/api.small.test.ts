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
const CRITERION_ID = "0192ce07-8c4f-7d67-805f-0f71581b5622";
const CREATED_AT = new Date("2026-12-01T09:00:00.123Z");
const HOST = { Host: "127.0.0.1:3000" };

type AddInput = Parameters<ApiUseCases["addWorkItem"]>[0];

function fakeUseCases(overrides: Partial<ApiUseCases> = {}): ApiUseCases {
  return {
    addWorkItem: () => ({ ok: true, value: { id: ID } }),
    listWorkItems: () => [],
    getWorkItem: () => undefined,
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

const VALID_BODY = {
  title: "Add a work item",
  kind: "feature",
  description: "",
  acceptanceCriteria: ["It is listed"],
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
          acceptanceCriterionCount: 2,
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
            acceptanceCriterionCount: 2,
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
        acceptanceCriteria: [
          { id: CRITERION_ID, text: "It is listed", position: 0 },
        ],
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
        acceptanceCriteria: [{ id: CRITERION_ID, text: "It is listed" }],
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
          { field: "acceptanceCriteria", code: "too_few", min: 1 },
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
          { field: "acceptanceCriteria", code: "too_few", min: 1 },
        ],
      },
    });
  });

  test.each([
    ["title is a number", { ...VALID_BODY, title: 1 }, ["title"]],
    ["criteria missing", { title: "t", kind: "bug" }, ["acceptanceCriteria"]],
    [
      "criterion is not a string",
      { ...VALID_BODY, acceptanceCriteria: ["A", null] },
      ["acceptanceCriteria.1"],
    ],
    ["body is an array", [], [""]],
    ["body is null", null, [""]],
    [
      "description is a number",
      { ...VALID_BODY, description: 1 },
      ["description"],
    ],
    [
      "criteria is not an array",
      { ...VALID_BODY, acceptanceCriteria: "It is listed" },
      ["acceptanceCriteria"],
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
