import { describe, expect, test } from "bun:test";

import { createPhonePush } from "@/server/application/phone-push";
import type {
  PhonePushMessage,
  PhonePushResult,
} from "@/server/application/ports/phone-push-sender";
import type { PhonePushSubscription } from "@/server/application/ports/phone-push-store";
import {
  PHONE_PUSH_RETRY_MS,
  PHONE_PUSH_SETTLE_MS,
} from "@/server/domain/phone-push";

const TARGET = {
  endpoint: "https://web.push.apple.com/a",
  p256dh: "public-a",
  auth: "auth-a",
};
const MOVED = { ...TARGET, endpoint: "https://web.push.apple.com/b" };

const notice = (tag: string) => ({
  title: `${tag} の題`,
  body: `${tag} の本文`,
  tag,
  url: `/items/${tag}/runs`,
});

function setUp({ justStarted = false } = {}) {
  let now = 1_000_000;
  const state: {
    tags: readonly string[];
    watched: boolean;
    origin: string | null;
    answer: PhonePushResult;
    reads: number;
    whileReading: () => void;
    whileSending: () => void;
  } = {
    tags: ["old"],
    watched: false,
    origin: "https://mac.example.ts.net",
    answer: { kind: "sent" },
    reads: 0,
    whileReading: () => undefined,
    whileSending: () => undefined,
  };
  const rows = new Map<string, PhonePushSubscription>();
  const sent: { endpoint: string; message: PhonePushMessage }[] = [];
  const logged: string[] = [];
  const writes: string[] = [];
  const push = createPhonePush({
    clock: { now: () => new Date(now) },
    subscriptions: {
      find: (phoneId) => rows.get(phoneId) ?? null,
      list: () => [...rows.values()],
      save: (row) => {
        rows.set(row.phoneId, row);
      },
      setTold: (phoneId, endpoint, told) => {
        writes.push(phoneId);
        const row = rows.get(phoneId);
        if (row?.endpoint === endpoint) rows.set(phoneId, { ...row, told });
      },
      remove: (phoneId, endpoint) => {
        if (endpoint === undefined || rows.get(phoneId)?.endpoint === endpoint)
          rows.delete(phoneId);
      },
    },
    sender: {
      publicKey: () => "server-key",
      send: async ({ endpoint }, message) => {
        sent.push({ endpoint, message });
        state.whileSending();
        return state.answer;
      },
    },
    notices: async () => {
      state.reads += 1;
      const read = state.tags.map(notice);
      state.whileReading();
      return read;
    },
    enabledNotice: { ...notice("enabled"), url: "/settings/general" },
    origin: () => state.origin,
    watched: () => state.watched,
    log: (message) => logged.push(message),
  });
  // 起こした直後の決まりは、それを確かめるテストだけに掛ける。
  if (!justStarted) now += PHONE_PUSH_SETTLE_MS;
  return {
    push,
    state,
    rows,
    sent,
    logged,
    writes,
    tags: () => sent.map(({ message }) => message.tag),
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("a phone that turned the notifications on", () => {
  test("hears nothing about what was already there", async () => {
    const { push, tags } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    await push.deliver();

    expect(tags()).toEqual([]);
  });

  test("hears about what comes up, with an address it can open", async () => {
    const { push, state, sent } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["old", "new"];
    await push.deliver();

    expect(sent).toEqual([
      {
        endpoint: TARGET.endpoint,
        message: {
          ...notice("new"),
          url: "https://mac.example.ts.net/items/new/runs",
        },
      },
    ]);
  });

  test("hears about the same thing only once", async () => {
    const { push, state, tags } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["new"];
    await push.deliver();
    await push.deliver();

    expect(tags()).toEqual(["new"]);
  });

  test("hears about it again when it went away and came back", async () => {
    const { push, state, tags } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["new"];
    await push.deliver();
    state.tags = [];
    await push.deliver();
    state.tags = ["new"];
    await push.deliver();

    expect(tags()).toEqual(["new", "new"]);
  });

  test("hears nothing about what came up while the screen of the Mac was watched", async () => {
    const { push, state, tags } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["new"];
    state.watched = true;
    await push.deliver();
    state.watched = false;
    await push.deliver();

    expect(tags()).toEqual([]);
  });

  test("keeps what it already heard when it sends a new address", async () => {
    const { push, state, sent } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["old", "between"];
    await push.subscribe("a", MOVED, { trial: false });
    await push.deliver();

    expect(
      sent.map(({ endpoint, message }) => [endpoint, message.tag]),
    ).toEqual([[MOVED.endpoint, "between"]]);
  });

  test("starts over after it was turned off", async () => {
    const { push, state, tags } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    push.unsubscribe("a");
    state.tags = ["old", "between"];
    await push.subscribe("a", TARGET, { trial: false });
    await push.deliver();

    expect(tags()).toEqual([]);
  });
});

describe("the trial", () => {
  test("is sent at once when asked for", async () => {
    const { push, sent } = setUp();
    await push.subscribe("a", TARGET, { trial: true });

    expect(sent.map(({ message }) => message)).toEqual([
      {
        ...notice("enabled"),
        url: "https://mac.example.ts.net/settings/general",
      },
    ]);
  });

  test("tells whether Apple took it", async () => {
    const { push, state } = setUp();
    const taken = await push.subscribe("a", TARGET, { trial: true });
    state.answer = { kind: "failed", reason: "403 BadJwtToken" };
    const refused = await push.subscribe("a", TARGET, { trial: true });

    expect([taken, refused]).toEqual([true, false]);
  });

  test("forgets an address that Apple does not know", async () => {
    const { push, state, rows } = setUp();
    state.answer = { kind: "gone" };
    await push.subscribe("a", TARGET, { trial: true });

    expect(rows.size).toBe(0);
  });

  test("is left out before the way in for phones is open", async () => {
    const { push, state, sent } = setUp();
    state.origin = null;
    const taken = await push.subscribe("a", TARGET, { trial: true });

    expect([taken, sent.length]).toEqual([false, 0]);
  });
});

describe("the delivery", () => {
  test("does not read the state of the factory when no phone listens", async () => {
    const { push, state } = setUp();
    await push.deliver();

    expect(state.reads).toBe(0);
  });

  test("waits until the way in for phones is open", async () => {
    const { push, state, sent } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["new"];
    state.origin = null;
    await push.deliver();
    state.origin = "https://mac.example.ts.net";
    await push.deliver();

    expect(sent.length).toBe(1);
  });

  test("tries again after a failure, but not at once", async () => {
    const { push, state, tags, advance } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["new", "next"];
    state.answer = { kind: "failed", reason: "unreachable" };
    await push.deliver();
    state.answer = { kind: "sent" };
    advance(PHONE_PUSH_RETRY_MS - 1);
    await push.deliver();
    const early = tags();
    advance(1);
    await push.deliver();

    expect([early, tags()]).toEqual([["new"], ["new", "new", "next"]]);
  });

  test("goes on right away once Apple took something again", async () => {
    const { push, state, tags } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["new"];
    state.answer = { kind: "failed", reason: "unreachable" };
    await push.deliver();
    state.answer = { kind: "sent" };
    await push.subscribe("a", TARGET, { trial: true });
    await push.deliver();

    expect(tags()).toEqual(["new", "enabled", "new"]);
  });

  test("does not repeat what was sent before a failure", async () => {
    const { push, state, tags, advance } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["first", "second"];
    state.whileSending = () => {
      if (tags().length === 2) {
        state.answer = { kind: "failed", reason: "unreachable" };
      }
    };
    await push.deliver();
    state.whileSending = () => undefined;
    state.answer = { kind: "sent" };
    advance(PHONE_PUSH_RETRY_MS);
    await push.deliver();

    expect(tags()).toEqual(["first", "second", "second"]);
  });

  test("forgets what was seen on the Mac while a failure is waited out", async () => {
    const { push, state, tags, advance } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["new"];
    state.answer = { kind: "failed", reason: "unreachable" };
    await push.deliver();
    state.watched = true;
    await push.deliver();
    state.watched = false;
    state.answer = { kind: "sent" };
    advance(PHONE_PUSH_RETRY_MS);
    await push.deliver();

    expect(tags()).toEqual(["new"]);
  });

  test.each([true, false])(
    "writes nothing when nothing changed (watched: %p)",
    async (watched) => {
      const { push, state, writes } = setUp();
      await push.subscribe("a", TARGET, { trial: false });
      state.watched = watched;
      await push.deliver();

      expect(writes).toEqual([]);
    },
  );

  test("tells it again when it went away while the Mac was watched", async () => {
    const { push, state, tags } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.watched = true;
    state.tags = [];
    await push.deliver();
    state.watched = false;
    state.tags = ["old"];
    await push.deliver();

    expect(tags()).toEqual(["old"]);
  });

  test("writes the same failure only once", async () => {
    const { push, state, logged, advance } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["new"];
    state.answer = { kind: "failed", reason: "unreachable" };
    await push.deliver();
    advance(PHONE_PUSH_RETRY_MS);
    await push.deliver();

    expect(logged).toEqual([
      "Failed to send a notification to a phone (unreachable).",
    ]);
  });

  test("forgets an address that Apple does not know any more", async () => {
    const { push, state, rows, tags } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["new", "next"];
    state.answer = { kind: "gone" };
    await push.deliver();

    expect([rows.size, tags()]).toEqual([0, ["new"]]);
  });

  test("does not touch an address that the phone sent in the meantime", async () => {
    const { push, state, rows } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["new"];
    state.answer = { kind: "gone" };
    state.whileSending = () => {
      rows.set("a", { phoneId: "a", ...MOVED, told: ["old"] });
    };
    await push.deliver();

    expect(rows.get("a")).toEqual({ phoneId: "a", ...MOVED, told: ["old"] });
  });

  test("leaves a phone that turned them on during the reading to the next round", async () => {
    const { push, state, rows, tags } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["old", "new"];
    const late = { phoneId: "a", ...MOVED, told: ["old", "newer"] };
    state.whileReading = () => rows.set("a", late);
    await push.deliver();

    expect([rows.get("a"), tags()]).toEqual([late, []]);
  });

  test("stops when the phone was removed in the meantime", async () => {
    const { push, state, rows, tags } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    state.tags = ["new", "next"];
    state.whileSending = () => rows.delete("a");
    await push.deliver();

    expect(tags()).toEqual(["new"]);
  });

  test("keeps a phone that fails from holding up the others", async () => {
    const { push, state, sent } = setUp();
    await push.subscribe("a", TARGET, { trial: false });
    await push.subscribe("b", MOVED, { trial: false });
    state.tags = ["new"];
    state.answer = { kind: "failed", reason: "unreachable" };
    await push.deliver();

    expect(sent.map(({ endpoint }) => endpoint)).toEqual([
      TARGET.endpoint,
      MOVED.endpoint,
    ]);
  });
});

describe("right after the server started", () => {
  test("what the server has not found again yet is not told twice", async () => {
    const { push, state, rows, tags } = setUp({ justStarted: true });
    rows.set("a", { phoneId: "a", ...TARGET, told: ["old"] });
    state.tags = [];
    await push.deliver();
    state.tags = ["old"];
    await push.deliver();

    expect(tags()).toEqual([]);
  });

  test("something new is told all the same", async () => {
    const { push, state, rows, tags } = setUp({ justStarted: true });
    rows.set("a", { phoneId: "a", ...TARGET, told: ["old"] });
    state.tags = ["new"];
    await push.deliver();

    expect(tags()).toEqual(["new"]);
  });

  test("a condition that is still gone later is told again when it comes back", async () => {
    const { push, state, rows, tags, advance } = setUp({ justStarted: true });
    rows.set("a", { phoneId: "a", ...TARGET, told: ["old"] });
    state.tags = [];
    advance(PHONE_PUSH_SETTLE_MS);
    await push.deliver();
    state.tags = ["old"];
    await push.deliver();

    expect(tags()).toEqual(["old"]);
  });
});

test("the key that the phone needs comes from the sender", () => {
  expect(setUp().push.publicKey()).toBe("server-key");
});
