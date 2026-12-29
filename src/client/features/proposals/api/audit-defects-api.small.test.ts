import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import {
  fetchDefect,
  fetchDefects,
  updateDefectTreatment,
} from "@/client/features/proposals/api/audit-defects-api";
import { RequestFailure } from "@/client/lib/request-failure";

afterEach(() => {
  mock.restore();
});

// 状態と本文の答え。`undefined` は本文なし、文字列は JSON でない本文である。
function answerOf(status: number, body?: unknown): Response {
  if (body === undefined) return new Response(null, { status });
  if (typeof body === "string") return new Response(body, { status });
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

describe("fetchDefects", () => {
  test("returns the defects of a 200", async () => {
    stubFetch(answerOf(200, { defects: [] }));

    expect(await fetchDefects()).toEqual([]);
  });

  test("throws a request failure for a status other than 200", async () => {
    stubFetch(answerOf(500));

    expect(await rejectionOf(fetchDefects())).toBeInstanceOf(RequestFailure);
  });
});

describe("fetchDefect", () => {
  test("asks for the number", async () => {
    const fetched = stubFetch(answerOf(200, { number: 5 }));

    await fetchDefect(5);

    expect(fetched.mock.calls[0]?.[0]).toBe("/api/audit-defects/5");
  });

  test("returns undefined for a defect that does not exist", async () => {
    stubFetch(answerOf(404, { error: "Not Found" }));

    expect(await fetchDefect(9)).toBeUndefined();
  });

  test("throws a request failure for another status", async () => {
    stubFetch(answerOf(500));

    expect(await rejectionOf(fetchDefect(5))).toBeInstanceOf(RequestFailure);
  });
});

describe("updateDefectTreatment", () => {
  test("sends the treatment", async () => {
    const fetched = stubFetch(answerOf(204));

    await updateDefectTreatment(5, "dismissed");

    expect(fetched.mock.calls[0]?.[1]).toMatchObject({
      method: "PATCH",
      body: JSON.stringify({ treatment: "dismissed" }),
    });
  });

  test.each<
    [
      string,
      Response | "network",
      Awaited<ReturnType<typeof updateDefectTreatment>>,
    ]
  >([
    [
      "the added task",
      answerOf(200, { workItem: { id: "item-94", number: 94 } }),
      { ok: true, workItem: { id: "item-94", number: 94 } },
    ],
    ["no task", answerOf(204), { ok: true, workItem: undefined }],
    ["a broken rule", answerOf(400, {}), { ok: false, reason: "server" }],
    ["no defect", answerOf(404, {}), { ok: false, reason: "not_found" }],
    ["a failure of the network", "network", { ok: false, reason: "network" }],
    ["another failure", answerOf(500), { ok: false, reason: "server" }],
  ])("answers with %s", async (_case, answer, expected) => {
    stubFetch(answer);

    expect(await updateDefectTreatment(5, "accepted")).toEqual(expected);
  });
});
