import { describe, expect, test } from "bun:test";

import type { OpenOutcome } from "@/server/application/ports/browser-opener";
import { createSignIn } from "@/server/application/sign-in";

const KEY = "k".repeat(43);

// 呼ぶたびに `code-1`、`code-2` と返す番号と、手で進める時計と、開いた URL の記録を持つサインイン。
function setup(outcome: () => Promise<OpenOutcome> = async () => "opened") {
  let now = 1_000_000;
  let issued = 0;
  const opened: string[] = [];
  const signIn = createSignIn({
    nextCode: () => {
      issued += 1;
      return `code-${issued}`;
    },
    matches: (given, expected) => given === expected,
    accessKey: () => KEY,
    screenUrl: () => "http://127.0.0.1:23500/",
    opener: {
      open: async (url) => {
        opened.push(url);
        return outcome();
      },
    },
    clock: { now: () => new Date(now) },
  });
  return {
    signIn,
    opened,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("openScreen", () => {
  test("opens the screen with a code in the hash", async () => {
    const { signIn, opened } = setup();

    await signIn.openScreen();

    expect(opened).toEqual(["http://127.0.0.1:23500/#sign-in=code-1"]);
  });

  test("says that it opened", async () => {
    const { signIn } = setup();

    expect(await signIn.openScreen()).toBe("opened");
  });

  test("does not open again within five seconds", async () => {
    const { signIn, opened, advance } = setup();
    await signIn.openScreen();
    advance(4999);

    const second = await signIn.openScreen();

    expect([second, opened.length]).toEqual(["too_soon", 1]);
  });

  test("opens again after five seconds", async () => {
    const { signIn, advance } = setup();
    await signIn.openScreen();
    advance(5000);

    expect(await signIn.openScreen()).toBe("opened");
  });

  test("does not open twice while the first opening is still running", async () => {
    const running = Promise.withResolvers<OpenOutcome>();
    const { signIn, opened } = setup(() => running.promise);
    const first = signIn.openScreen();

    const second = await signIn.openScreen();
    running.resolve("opened");
    await first;

    expect([second, opened.length]).toEqual(["too_soon", 1]);
  });

  test.each(["unsupported", "failed"] as const)(
    "can be tried again at once when the browser was not opened (%s)",
    async (outcome) => {
      const { signIn } = setup(async () => outcome);
      await signIn.openScreen();

      expect(await signIn.openScreen()).toBe(outcome);
    },
  );

  test("takes back the code of an opening that failed", async () => {
    const { signIn } = setup(async () => "failed");
    await signIn.openScreen();

    expect(signIn.exchange("code-1")).toEqual({ kind: "invalid" });
  });
});

describe("exchange", () => {
  test("gives the key for an issued code", () => {
    const { signIn } = setup();
    const code = signIn.issueCode();

    expect(signIn.exchange(code)).toEqual({ kind: "ok", key: KEY });
  });

  test("gives the key for the code of an opened screen", async () => {
    const { signIn } = setup();
    await signIn.openScreen();

    expect(signIn.exchange("code-1")).toEqual({ kind: "ok", key: KEY });
  });

  test("takes a code only once", () => {
    const { signIn } = setup();
    const code = signIn.issueCode();
    signIn.exchange(code);

    expect(signIn.exchange(code)).toEqual({ kind: "invalid" });
  });

  test("refuses a code that was never issued", () => {
    const { signIn } = setup();
    signIn.issueCode();

    expect(signIn.exchange("code-9")).toEqual({ kind: "invalid" });
  });

  test("takes a code just before a minute has passed", () => {
    const { signIn, advance } = setup();
    const code = signIn.issueCode();
    advance(59_999);

    expect(signIn.exchange(code)).toEqual({ kind: "ok", key: KEY });
  });

  test("refuses a code after a minute", () => {
    const { signIn, advance } = setup();
    const code = signIn.issueCode();
    advance(60_000);

    expect(signIn.exchange(code)).toEqual({ kind: "invalid" });
  });

  test("forgets the oldest code when more than five wait", () => {
    const { signIn } = setup();
    const codes = Array.from({ length: 6 }, () => signIn.issueCode());

    expect(codes.map((code) => signIn.exchange(code).kind)).toEqual([
      "invalid",
      "ok",
      "ok",
      "ok",
      "ok",
      "ok",
    ]);
  });

  test("stops taking codes after ten wrong ones within a minute", () => {
    const { signIn } = setup();
    const code = signIn.issueCode();
    for (let attempt = 0; attempt < 10; attempt += 1) signIn.exchange("wrong");

    expect(signIn.exchange(code)).toEqual({ kind: "limited" });
  });

  test("still takes a right code after nine wrong ones", () => {
    const { signIn } = setup();
    const code = signIn.issueCode();
    for (let attempt = 0; attempt < 9; attempt += 1) signIn.exchange("wrong");

    expect(signIn.exchange(code)).toEqual({ kind: "ok", key: KEY });
  });

  test("takes codes again a minute after the wrong ones", () => {
    const { signIn, advance } = setup();
    for (let attempt = 0; attempt < 10; attempt += 1) signIn.exchange("wrong");
    advance(60_000);
    const code = signIn.issueCode();

    expect(signIn.exchange(code)).toEqual({ kind: "ok", key: KEY });
  });
});
