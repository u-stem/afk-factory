import { describe, expect, test } from "bun:test";

import type { hc, InferResponseType } from "hono/client";

import type { Transport } from "@/cli/client";
import { TUNNEL_KINDS } from "@/cli/service/host";
import { readPhones } from "@/cli/service/phones-probe";
import type { AppType } from "@/server/presentation/api";

type PhonesRoute = ReturnType<typeof hc<AppType>>["api"]["phones"]["$get"];

// サーバーの答えの型から作る。サーバーが様子を増やすか減らすと、型が合わなくなる。
const SERVER_KINDS: Readonly<
  Record<InferResponseType<PhonesRoute, 200>["tunnel"]["kind"], true>
> = {
  missing: true,
  not_running: true,
  signed_out: true,
  no_owner: true,
  no_https: true,
  not_served: true,
  public: true,
  shared: true,
  moved: true,
  ready: true,
};

const PHONE = {
  id: "one",
  name: "iPhone",
  registeredAt: "2026-12-28T00:00:00.000Z",
  lastUsedAt: null,
};

const answering =
  (body: unknown, status = 200): Transport =>
  async () =>
    Response.json(body, { status });

const view = (tunnel: unknown, phones: readonly unknown[] = []) => ({
  phones,
  registration: null,
  tunnel,
});

describe("readPhones", () => {
  test("knows every state that the server answers", () => {
    expect(TUNNEL_KINDS.toSorted()).toEqual(
      expect.arrayContaining(Object.keys(SERVER_KINDS)),
    );
  });

  test("asks the server on the port of this Mac", async () => {
    const asked: unknown[] = [];

    await readPhones(23999, async (input) => {
      asked.push(input);
      return Response.json({});
    });

    expect(asked).toEqual(["http://127.0.0.1:23999/api/phones"]);
  });

  test("gives the state, the name of the Mac and the number of phones", async () => {
    const answer = await readPhones(
      23500,
      answering(
        view({ kind: "ready", host: "mac.example.ts.net", command: null }, [
          PHONE,
        ]),
      ),
    );

    expect(answer).toEqual({
      kind: "ready",
      host: "mac.example.ts.net",
      registered: 1,
    });
  });

  test("never hands out the command that the server wrote", async () => {
    const answer = await readPhones(
      23500,
      answering(
        view({
          kind: "missing",
          host: null,
          command: "brew install tailscale",
        }),
      ),
    );

    expect(answer).toEqual({ kind: "missing", host: null, registered: 0 });
  });

  test.each([
    [
      "a state that this version does not know",
      view({ kind: "x", host: null }),
    ],
    ["an answer of another shape", { ok: true }],
  ])("gives nothing for %s", async (_name, body) => {
    expect(await readPhones(23500, answering(body))).toBeUndefined();
  });

  test("gives nothing when the server refuses", async () => {
    const refusing = answering(view({ kind: "ready", host: "x" }), 401);

    expect(await readPhones(23500, refusing)).toBeUndefined();
  });

  test("gives nothing when nobody answers", async () => {
    expect(
      await readPhones(23500, () => Promise.reject(new Error("refused"))),
    ).toBeUndefined();
  });
});
