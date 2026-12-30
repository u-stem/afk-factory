import { describe, expect, test } from "bun:test";

import { doneElapsed, liveElapsed, stepMode } from "@/cli/lib/step";
import { testScreen } from "@/cli/lib/step.test-support";

const ERASE = "\r\u001b[2K";
const HIDE = "\u001b[?25l";
const SHOW = "\u001b[?25h";

describe("stepMode", () => {
  const tty = { outIsTty: true, errIsTty: true, env: {} };

  test("moves the line in place on a terminal", () => {
    expect(stepMode(tty)).toBe("spinner");
  });

  test("prints the old sentences when the output is not a terminal", () => {
    expect(stepMode({ ...tty, outIsTty: false })).toBe("plain");
  });

  test.each([
    ["the error output is not a terminal", { ...tty, errIsTty: false }],
    ["TERM is dumb", { ...tty, env: { TERM: "dumb" } }],
    ["CI is set", { ...tty, env: { CI: "true" } }],
    ["motion is switched off", { ...tty, env: { AFK_FACTORY_NO_MOTION: "1" } }],
  ])("does not move the line when %s", (_case, io) => {
    expect(stepMode(io)).toBe("static");
  });

  test("moves the line when CI and the switch are empty", () => {
    expect(
      stepMode({ ...tty, env: { CI: "", AFK_FACTORY_NO_MOTION: "" } }),
    ).toBe("spinner");
  });
});

describe("elapsed time", () => {
  test.each([
    [1000, "1秒"],
    [1999, "1秒"],
    [59_999, "59秒"],
    [65_000, "1分5秒"],
  ])("tells %d ms while waiting as %s", (ms, text) => {
    expect(liveElapsed(ms)).toBe(text);
  });

  test.each([
    [1400, "1.4秒"],
    [59_940, "59.9秒"],
    [65_400, "1分5秒"],
  ])("tells %d ms of a finished step as %s", (ms, text) => {
    expect(doneElapsed(ms)).toBe(text);
  });
});

describe("a spinner step", () => {
  test("draws nothing before 150 ms have passed", () => {
    const { screen, advance, written } = testScreen("spinner");
    screen.step("ツールと依存をインストールしています");

    advance(120);

    expect(written).toEqual([]);
  });

  test("draws the first frame in cyan once 150 ms have passed", () => {
    const { screen, advance, text } = testScreen("spinner", 80, true);
    screen.step("ツールと依存をインストールしています", { indent: "  " });

    advance(160);

    expect(text("err")).toBe(
      `${HIDE}${ERASE}  \u001b[36m⠹\u001b[39m ツールと依存をインストールしています`,
    );
  });

  test("turns the frames every 80 ms", () => {
    const { screen, advance, written } = testScreen("spinner");
    screen.step("待っています");

    advance(240);

    expect(
      written.filter((entry) => entry.text.includes("待っています")).length,
    ).toBe(2);
  });

  test("adds the time dimly after one second", () => {
    const { screen, advance, text } = testScreen("spinner");
    screen.step("待っています");

    advance(3040);

    expect(text("err")).toContain("待っています  3秒");
  });

  test("keeps a quiet line on the output when it is done", () => {
    const { screen, advance, text } = testScreen("spinner");
    const step = screen.step("ツールと依存をインストールしています", {
      indent: "  ",
    });
    advance(1400);

    step.done("ツールと依存をインストールしました");

    expect(text("out")).toBe("  ✓ ツールと依存をインストールしました  1.4秒\n");
  });

  test("does not add the time to a step that took less than a second", () => {
    const { screen, advance, text } = testScreen("spinner");
    const step = screen.step("確認しています");
    advance(600);

    step.done("確かめました");

    expect(text("out")).toBe("✓ 確かめました\n");
  });

  test("keeps the sentence of the start when done has none", () => {
    const { screen, text } = testScreen("spinner");

    screen.step("確かめました").done();

    expect(text("out")).toBe("✓ 確かめました\n");
  });

  test("keeps a failed line", () => {
    const { screen, text } = testScreen("spinner");

    screen.step("道具を入れています").fail("道具を入れられませんでした");

    expect(text("out")).toBe("✗ 道具を入れられませんでした\n");
  });

  test("erases the frame before the line that it keeps", () => {
    const { screen, advance, written } = testScreen("spinner");
    const step = screen.step("待っています");
    advance(200);
    written.length = 0;

    step.done("待ちました");

    expect(written.map((entry) => entry.stream)).toEqual(["err", "err", "out"]);
  });

  test("leaves nothing when it is cleared", () => {
    const { screen, advance, text } = testScreen("spinner");
    const step = screen.step("待っています");
    advance(200);

    step.clear();

    expect(text("out")).toBe("");
  });

  test("erases the frame when it is cleared", () => {
    const { screen, advance, text } = testScreen("spinner");
    const step = screen.step("待っています");
    advance(200);

    step.clear();

    expect(text("err").endsWith(`${ERASE}${SHOW}`)).toBe(true);
  });

  test("hides the cursor only while it draws", () => {
    const { screen, advance, text } = testScreen("spinner");
    const step = screen.step("待っています");
    advance(500);
    step.done();

    expect(text("err").split(HIDE).length - 1).toBe(1);
  });

  test("brings the cursor back when it is done", () => {
    const { screen, advance, text } = testScreen("spinner");
    const step = screen.step("待っています");
    advance(500);

    step.done();

    expect(text("err").endsWith(SHOW)).toBe(true);
  });

  test("never touches the cursor of a step that finished at once", () => {
    const { screen, advance, text } = testScreen("spinner");
    const step = screen.step("待っています");
    advance(100);

    step.done();

    expect(text("err")).toBe("");
  });

  test("stops the timer when the step ends", () => {
    const { screen, timers } = testScreen("spinner");

    screen.step("待っています").done();

    expect(timers).toEqual([]);
  });

  test("ignores a second end of the same step", () => {
    const { screen, text } = testScreen("spinner");
    const step = screen.step("待っています");

    step.done("待ちました");
    step.fail("待てませんでした");

    expect(text("out")).toBe("✓ 待ちました\n");
  });

  test("cuts the drawn line so that it never wraps", () => {
    const { screen, advance, text } = testScreen("spinner", 20);
    screen.step("とても長い文が、端末の幅を超えて続いています", {
      indent: "  ",
    });

    advance(160);

    expect(text("err")).toContain("  ⠹ とても長い文が…");
  });

  test("follows a terminal that was resized", () => {
    const { screen, advance, text, widths } = testScreen("spinner", 80);
    screen.step("あいうえおかきくけこさしすせそ");
    advance(160);
    widths.current = 14;

    advance(80);

    expect(text("err")).toContain("⠸ あいうえお…");
  });

  test("does not cut the drawn line when the width is unknown", () => {
    const { screen, advance, text } = testScreen("spinner", null);
    screen.step("あいうえおかきくけこさしすせそ");

    advance(160);

    expect(text("err")).toContain("⠹ あいうえおかきくけこさしすせそ");
  });

  test("does not cut the line that it keeps", () => {
    const { screen, text } = testScreen("spinner", 20);

    screen.step("a").done("とても長い文が、端末の幅を超えて続いています");

    expect(text("out")).toBe(
      "✓ とても長い文が、端末の幅を超えて続いています\n",
    );
  });

  test("erases the frame before another line and draws it again", () => {
    const { screen, advance, text } = testScreen("spinner");
    screen.step("待っています");
    advance(200);

    screen.err("助言\n");

    expect(text("err").endsWith(`${ERASE}助言\n${ERASE}⠹ 待っています`)).toBe(
      true,
    );
  });

  test("writes another line as it is when nothing is drawn", () => {
    const { screen, written } = testScreen("spinner");
    screen.step("待っています");

    screen.out("結果\n");

    expect(written).toEqual([{ stream: "out", text: "結果\n" }]);
  });

  test("hands the guard a restore that shows the cursor again", () => {
    const { screen, advance, restores, text } = testScreen("spinner");
    screen.step("待っています");
    advance(200);

    restores[0]?.();

    expect(text("err").endsWith(`${ERASE}${SHOW}`)).toBe(true);
  });

  test("does not hide the cursor again after a signal", () => {
    const { screen, advance, restores, text } = testScreen("spinner");
    screen.step("待っています");
    advance(200);
    restores[0]?.();

    advance(400);

    expect(text("err").split(HIDE).length - 1).toBe(1);
  });

  test("releases the guard when the step ends", () => {
    const { screen, advance, state } = testScreen("spinner");
    const step = screen.step("待っています");
    advance(200);

    step.done();

    expect(state.released).toBe(1);
  });

  test("clears everything on close", () => {
    const { screen, advance, text, timers } = testScreen("spinner");
    screen.step("待っています");
    advance(200);

    screen.close();

    expect(text("err").endsWith(`${ERASE}${SHOW}`) && timers.length === 0).toBe(
      true,
    );
  });
});

describe("steps inside a step", () => {
  test("draws the inner step in place of the outer one", () => {
    const { screen, advance, text } = testScreen("spinner");
    screen.step("外");
    screen.step("内");

    advance(200);

    expect(text("err")).toContain("内");
  });

  test("draws the outer step again after the inner one ends", () => {
    const { screen, advance, text } = testScreen("spinner");
    screen.step("外");
    const inner = screen.step("内");
    advance(200);

    inner.clear();

    expect(text("err").endsWith("外")).toBe(true);
  });

  test("keeps the cursor hidden until the outer step ends", () => {
    const { screen, advance, text } = testScreen("spinner");
    const outer = screen.step("外");
    const inner = screen.step("内");
    advance(200);
    inner.done();
    outer.done();

    expect(text("err").split(SHOW).length - 1).toBe(1);
  });
});

describe("a static step", () => {
  test("writes a line when it starts and a line when it ends", () => {
    const { screen, text } = testScreen("static");

    const step = screen.step("ツールと依存をインストールしています", {
      indent: "  ",
    });
    step.done("ツールと依存をインストールしました");

    expect(text("out")).toBe(
      "  › ツールと依存をインストールしています\n  ✓ ツールと依存をインストールしました\n",
    );
  });

  test("does not add the time", () => {
    const { screen, advance, text } = testScreen("static");
    const step = screen.step("待っています");
    advance(5000);

    step.done("待ちました");

    expect(text("out")).toBe("› 待っています\n✓ 待ちました\n");
  });

  test("never writes to the error output", () => {
    const { screen, advance, text } = testScreen("static");
    const step = screen.step("待っています");
    advance(5000);
    step.done();

    expect(text("err")).toBe("");
  });

  test("writes nothing for a step that is drawn only when it can be rewritten", () => {
    const { screen, written } = testScreen("static");
    const step = screen.step("待っています", { liveOnly: true });

    step.done();

    expect(written).toEqual([]);
  });

  test("never starts a timer", () => {
    const { screen, timers } = testScreen("static");

    screen.step("待っています");

    expect(timers).toEqual([]);
  });
});

describe("a plain step", () => {
  test("writes the old sentence when it starts", () => {
    const { screen, text } = testScreen("plain");

    screen.step("新しい文", { plain: "origin から、取得します…" });

    expect(text("out")).toBe("origin から、取得します…\n");
  });

  test("writes nothing when it has no old sentence", () => {
    const { screen, written } = testScreen("plain");

    screen.step("新しい文");

    expect(written).toEqual([]);
  });

  test("writes nothing when it ends", () => {
    const { screen, written } = testScreen("plain");
    const step = screen.step("新しい文");

    step.done("終わりました");
    step.fail("失敗しました");

    expect(written).toEqual([]);
  });
});
