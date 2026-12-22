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

  // 失敗の後も間を置く。置かないと、失敗が続く間、呼ばれるたびにプロセスを起こす。
  // 「開いた直後」とは答えない。開けていないのに、画面が開いたと伝えてしまうため。
  test.each(["unsupported", "failed"] as const)(
    "answers the failure again, without opening, within five seconds (%s)",
    async (outcome) => {
      const { signIn, opened, advance } = setup(async () => outcome);
      await signIn.openScreen();
      advance(4999);

      const second = await signIn.openScreen();

      expect([second, opened.length]).toEqual([outcome, 1]);
    },
  );

  test("tries to open again five seconds after a failure", async () => {
    const { signIn, opened, advance } = setup(async () => "failed");
    await signIn.openScreen();
    advance(5000);

    await signIn.openScreen();

    expect(opened).toHaveLength(2);
  });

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

  // 違う番号を数えて止めると、届く相手が、人のサインインを止められる。番号は推測できないので、数えない。
  test("still takes a right code after many wrong ones", () => {
    const { signIn } = setup();
    const code = signIn.issueCode();
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      signIn.exchange("wrong");
    }

    expect(signIn.exchange(code)).toEqual({ kind: "ok", key: KEY });
  });
});
