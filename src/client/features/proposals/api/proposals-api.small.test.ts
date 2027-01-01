import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import {
  fetchProposal,
  fetchProposals,
} from "@/client/features/proposals/api/proposals-api";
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

describe("fetchProposals", () => {
  test("returns the body of a 200", async () => {
    const body = {
      audits: { total: 1, clean: 0, found: 1, unreadable: 0 },
      proposals: [],
    };
    stubFetch(answerOf(200, body));

    expect(await fetchProposals()).toEqual(body);
  });

  test("throws a request failure for a status other than 200", async () => {
    stubFetch(answerOf(500));

    expect(await rejectionOf(fetchProposals())).toBeInstanceOf(RequestFailure);
  });
});

describe("fetchProposal", () => {
  test("returns the body of a 200", async () => {
    stubFetch(answerOf(200, { number: 3, title: "題" }));

    expect<unknown>(await fetchProposal(3)).toEqual({ number: 3, title: "題" });
  });

  test("answers nothing for a 404", async () => {
    stubFetch(answerOf(404, { error: "Not Found" }));

    expect(await fetchProposal(9)).toBeUndefined();
  });

  test("throws a request failure for another status", async () => {
    stubFetch(answerOf(500));

    expect(await rejectionOf(fetchProposal(3))).toBeInstanceOf(RequestFailure);
  });
});
