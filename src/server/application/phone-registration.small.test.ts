import { describe, expect, test } from "bun:test";

import { createPhoneRegistration } from "@/server/application/phone-registration";
import type { NewPhone } from "@/server/application/ports/phone-store";
import {
  PHONE_COLLECT_MS,
  PHONE_REGISTRATION_WINDOW_MS,
} from "@/server/domain/phone";

// 呼ぶたびに `id-1`、`token-1` と返す値と、並べた番号と、手で進める時計を持つ登録。
function setup(numbers: readonly string[] = ["4821", "0937", "5510", "7702"]) {
  let now = 1_000_000;
  let ids = 0;
  let tokens = 0;
  let drawn = 0;
  const added: NewPhone[] = [];
  const registration = createPhoneRegistration({
    clock: { now: () => new Date(now) },
    nextId: () => `id-${(ids += 1)}`,
    nextToken: () => `token-${(tokens += 1)}`,
    nextNumber: () => numbers[drawn++ % numbers.length] ?? "0000",
    hash: (token) => `hash(${token})`,
    matches: (given, expected) => given === expected,
    phones: {
      add: (phone) => {
        added.push(phone);
      },
    },
  });
  return {
    registration,
    added,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

// 登録を始め、1台が求めた所まで進める。
function asked() {
  const all = setup();
  all.registration.start();
  const request = all.registration.ask("iPhone");
  if (request.kind !== "waiting") throw new Error("expected a request");
  return { ...all, request };
}

describe("ask", () => {
  test("is refused before the registration was started on the Mac", () => {
    expect(setup().registration.ask("iPhone")).toEqual({ kind: "closed" });
  });

  test("gives a number to show and a secret to keep", () => {
    expect(asked().request).toEqual({
      kind: "waiting",
      id: "id-1",
      secret: "token-1",
      number: "4821",
    });
  });

  test("is refused when the window has passed", () => {
    const { registration, advance } = setup();
    registration.start();
    advance(PHONE_REGISTRATION_WINDOW_MS);

    expect(registration.ask("iPhone")).toEqual({ kind: "closed" });
  });

  test("is refused after the Mac stopped the registration", () => {
    const { registration } = setup();
    registration.start();
    registration.stop();

    expect(registration.ask("iPhone")).toEqual({ kind: "closed" });
  });

  test("never gives two waiting requests the same number", () => {
    const { registration } = setup(["4821", "4821", "0937"]);
    registration.start();
    registration.ask("iPhone");

    expect(registration.ask("iPad")).toMatchObject({ number: "0937" });
  });

  test("is refused while three requests wait", () => {
    const { registration } = setup();
    registration.start();
    for (const name of ["a", "b", "c"]) registration.ask(name);

    expect(registration.ask("d")).toEqual({ kind: "full" });
  });
});

describe("view", () => {
  test("is null while the registration is closed", () => {
    expect(setup().registration.view()).toBeNull();
  });

  test("shows the number and the name, and never the secret", () => {
    const { registration, advance } = asked();
    advance(1000);

    expect(registration.view()).toEqual({
      remainingMs: PHONE_REGISTRATION_WINDOW_MS - 1000,
      requests: [{ id: "id-1", number: "4821", name: "iPhone" }],
    });
  });

  test("shows the name without what could disturb the screen", () => {
    const { registration } = setup();
    registration.start();
    registration.ask("  iPhone\u202e\n ");

    expect(registration.view()?.requests[0]?.name).toBe("iPhone");
  });

  test("starting again drops the requests that waited", () => {
    const { registration } = asked();
    registration.start();

    expect(registration.view()?.requests).toEqual([]);
  });
});

describe("collect", () => {
  test("waits until the Mac allows the request", () => {
    const { registration, request } = asked();

    expect(registration.collect(request.id, request.secret)).toEqual({
      kind: "waiting",
    });
  });

  test("does not tell another that the request waits", () => {
    const { registration, request } = asked();

    expect(registration.collect(request.id, "guess")).toEqual({
      kind: "invalid",
    });
  });

  test("gives the key to the phone that asked", () => {
    const { registration, request } = asked();
    registration.allow(request.id);

    expect(registration.collect(request.id, request.secret)).toEqual({
      kind: "ok",
      key: "token-2",
    });
  });

  test("keeps only the hash of the key", () => {
    const { registration, request, added } = asked();
    registration.allow(request.id);
    registration.collect(request.id, request.secret);

    expect(added).toEqual([
      {
        id: "id-1",
        name: "iPhone",
        keyHash: "hash(token-2)",
        registeredAt: new Date(1_000_000),
      },
    ]);
  });

  test("gives nothing to another that knows only the id", () => {
    const { registration, request } = asked();
    registration.allow(request.id);

    expect(registration.collect(request.id, "guess")).toEqual({
      kind: "invalid",
    });
  });

  test("a wrong guess does not take the key away from the phone", () => {
    const { registration, request } = asked();
    registration.allow(request.id);
    registration.collect(request.id, "guess");

    expect(registration.collect(request.id, request.secret).kind).toBe("ok");
  });

  test("gives the key only once", () => {
    const { registration, request } = asked();
    registration.allow(request.id);
    registration.collect(request.id, request.secret);

    expect(registration.collect(request.id, request.secret)).toEqual({
      kind: "invalid",
    });
  });

  test("is too late a minute after the Mac allowed it", () => {
    const { registration, request, advance } = asked();
    registration.allow(request.id);
    advance(PHONE_COLLECT_MS);

    expect(registration.collect(request.id, request.secret)).toEqual({
      kind: "invalid",
    });
  });

  test("ends with the window when nobody allowed it", () => {
    const { registration, request, advance } = asked();
    advance(PHONE_REGISTRATION_WINDOW_MS);

    expect(registration.collect(request.id, request.secret)).toEqual({
      kind: "invalid",
    });
  });
});

describe("allow", () => {
  test("closes the registration, so no other phone gets in", () => {
    const { registration, request } = asked();
    const other = registration.ask("other");
    registration.allow(request.id);

    expect([
      registration.view(),
      registration.ask("late"),
      other.kind === "waiting" && registration.collect(other.id, other.secret),
    ]).toEqual([null, { kind: "closed" }, { kind: "invalid" }]);
  });

  test("answers false for a request that is not waiting", () => {
    expect(asked().registration.allow("id-9")).toBe(false);
  });

  test("answers false when the window has passed", () => {
    const { registration, request, advance } = asked();
    advance(PHONE_REGISTRATION_WINDOW_MS);

    expect(registration.allow(request.id)).toBe(false);
  });
});

describe("stop", () => {
  test("takes back what was allowed and not collected yet", () => {
    const { registration, request } = asked();
    registration.allow(request.id);
    registration.stop();

    expect(registration.collect(request.id, request.secret)).toEqual({
      kind: "invalid",
    });
  });
});

describe("start", () => {
  test("takes back what was allowed and not collected yet", () => {
    const { registration, request } = asked();
    registration.allow(request.id);
    registration.start();

    expect(registration.collect(request.id, request.secret)).toEqual({
      kind: "invalid",
    });
  });
});

describe("refuse", () => {
  test("does nothing while the registration is closed", () => {
    const { registration } = setup();
    registration.refuse("id-1");

    expect(registration.view()).toBeNull();
  });

  test("drops the request and keeps the registration open", () => {
    const { registration, request } = asked();
    registration.refuse(request.id);

    expect([
      registration.view()?.requests,
      registration.collect(request.id, request.secret),
    ]).toEqual([[], { kind: "invalid" }]);
  });
});
