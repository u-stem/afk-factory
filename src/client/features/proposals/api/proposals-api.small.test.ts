import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";

import {
  fetchOpenProposalCount,
  fetchProposalDraft,
  fetchProposals,
  updateAuditTreatment,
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

describe("fetchOpenProposalCount", () => {
  test("returns the number of the open proposals", async () => {
    stubFetch(answerOf(200, { open: 4 }));

    expect(await fetchOpenProposalCount()).toBe(4);
  });

  test("throws a request failure for a status other than 200", async () => {
    stubFetch(answerOf(500));

    expect(await rejectionOf(fetchOpenProposalCount())).toBeInstanceOf(
      RequestFailure,
    );
  });

  test("throws a request failure when the request does not reach the server", async () => {
    stubFetch("network");

    expect(await rejectionOf(fetchOpenProposalCount())).toBeInstanceOf(
      RequestFailure,
    );
  });
});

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

describe("updateAuditTreatment", () => {
  test.each<[number, unknown]>([
    [204, { ok: true, workItem: undefined }],
    [400, { ok: false, reason: "server" }],
    [404, { ok: false, reason: "not_found" }],
    [500, { ok: false, reason: "server" }],
  ])("answers %d with %j", async (status, expected) => {
    stubFetch(answerOf(status));

    expect<unknown>(await updateAuditTreatment(3, "accepted")).toEqual(
      expected,
    );
  });

  test("returns the made work item of a 200", async () => {
    stubFetch(answerOf(200, { workItem: { id: "item-94", number: 94 } }));

    expect<unknown>(await updateAuditTreatment(3, "accepted")).toEqual({
      ok: true,
      workItem: { id: "item-94", number: 94 },
    });
  });

  test("turns a failed request into network", async () => {
    stubFetch("network");

    expect<unknown>(await updateAuditTreatment(3, "accepted")).toEqual({
      ok: false,
      reason: "network",
    });
  });
});

describe("fetchProposalDraft", () => {
  test("returns the title and the description of a 200", async () => {
    stubFetch(answerOf(200, { title: "題", description: "本文" }));

    expect<unknown>(await fetchProposalDraft(3)).toEqual({
      ok: true,
      title: "題",
      description: "本文",
    });
  });

  test("asks for the draft of the proposal", async () => {
    const urls: string[] = [];
    spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async (input: Request | string | URL): Promise<Response> => {
          urls.push(input instanceof Request ? input.url : String(input));
          return answerOf(404);
        },
        { preconnect: globalThis.fetch.preconnect },
      ),
    );

    await fetchProposalDraft(3);

    expect(
      urls.map((url) => new URL(url, "http://localhost").pathname),
    ).toEqual(["/api/audit-proposals/3/draft"]);
  });

  test("answers not_found for a 404", async () => {
    stubFetch(answerOf(404));

    expect<unknown>(await fetchProposalDraft(3)).toEqual({
      ok: false,
      reason: "not_found",
    });
  });

  test("answers server for another status", async () => {
    stubFetch(answerOf(500));

    expect<unknown>(await fetchProposalDraft(3)).toEqual({
      ok: false,
      reason: "server",
    });
  });

  test("answers server for a body that is not JSON", async () => {
    stubFetch(answerOf(200, "<html></html>"));

    expect<unknown>(await fetchProposalDraft(3)).toEqual({
      ok: false,
      reason: "server",
    });
  });

  test("turns a failed request into network", async () => {
    stubFetch("network");

    expect<unknown>(await fetchProposalDraft(3)).toEqual({
      ok: false,
      reason: "network",
    });
  });
});
