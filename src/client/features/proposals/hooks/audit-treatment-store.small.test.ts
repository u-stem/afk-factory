import { describe, expect, test } from "bun:test";

import {
  enqueueSave,
  FOCUS_INTENT_MS,
  knownTreatment,
  markFocusIntent,
  rememberToast,
  rememberTreatment,
  takeFocusIntent,
  takeToast,
} from "@/client/features/proposals/hooks/audit-treatment-store";

// 終わるのを、外から決められる保存。
function manual() {
  let finish: (ok: boolean) => void = () => undefined;
  const save = () =>
    new Promise<boolean>((resolve) => {
      finish = resolve;
    });
  return { save, finish: (ok: boolean) => finish(ok) };
}

describe("enqueueSave", () => {
  test("starts the first save at once", async () => {
    const started: string[] = [];

    await enqueueSave(100, async () => {
      started.push("a");
      return true;
    });

    expect(started).toEqual(["a"]);
  });

  test("starts the next save of the same proposal only after the previous one ended", async () => {
    const first = manual();
    const started: string[] = [];
    const one = enqueueSave(101, first.save);
    const two = enqueueSave(101, async () => {
      started.push("second");
      return true;
    });

    await Promise.resolve();
    const before = [...started];
    first.finish(true);
    await Promise.all([one, two]);

    expect([before, started]).toEqual([[], ["second"]]);
  });

  test("starts the next save after a save that failed", async () => {
    const failed = enqueueSave(102, async () => false);
    const next = enqueueSave(102, async () => true);

    expect([await failed, await next]).toEqual([false, true]);
  });

  test("starts the next save after a save that threw", async () => {
    const thrown = enqueueSave(103, async () => {
      throw new Error("down");
    });
    const next = enqueueSave(103, async () => true);

    expect([await thrown.catch(() => "threw"), await next]).toEqual([
      "threw",
      true,
    ]);
  });

  test("does not make a proposal wait for another proposal", async () => {
    const slow = manual();
    const blocked = enqueueSave(104, slow.save);

    const other = await enqueueSave(105, async () => true);
    slow.finish(true);
    await blocked;

    expect(other).toBe(true);
  });
});

describe("the known treatment", () => {
  test("knows nothing about a proposal at first", () => {
    expect(knownTreatment(200)).toBeUndefined();
  });

  test("remembers the treatment that was saved", () => {
    rememberTreatment(201, "dismissed");

    expect(knownTreatment(201)).toBe("dismissed");
  });
});

describe("the toast of a dismissed proposal", () => {
  test("gives the id back once", () => {
    rememberToast(300, "toast-1");

    expect([takeToast(300), takeToast(300)]).toEqual(["toast-1", undefined]);
  });
});

describe("the focus intent", () => {
  test("gives the proposal back that was chosen", () => {
    markFocusIntent(7, 1_000);

    expect(takeFocusIntent(1_500)).toBe(7);
  });

  test("forgets the proposal once it was taken", () => {
    markFocusIntent(7, 1_000);
    takeFocusIntent(1_500);

    expect(takeFocusIntent(1_600)).toBeUndefined();
  });

  test("gives nothing back after the time ran out", () => {
    markFocusIntent(7, 1_000);

    expect(takeFocusIntent(1_000 + FOCUS_INTENT_MS + 1)).toBeUndefined();
  });

  test("gives nothing back when no proposal was chosen", () => {
    expect(takeFocusIntent(5_000)).toBeUndefined();
  });
});
