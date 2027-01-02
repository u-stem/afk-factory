import { afterEach, expect, test } from "bun:test";

import { afterPaint } from "@/client/lib/after-paint";

const before = Object.getOwnPropertyDescriptor(
  globalThis,
  "requestAnimationFrame",
);
afterEach(() => {
  if (before === undefined) {
    Reflect.deleteProperty(globalThis, "requestAnimationFrame");
  } else Object.defineProperty(globalThis, "requestAnimationFrame", before);
});

test("runs after the frame that the change is drawn in", async () => {
  const seen: string[] = [];
  Object.defineProperty(globalThis, "requestAnimationFrame", {
    configurable: true,
    // ブラウザは、渡した関数を呼んだ後に、続けて描く。
    value: (callback: () => void) => {
      queueMicrotask(() => {
        callback();
        seen.push("painted");
      });
    },
  });

  await new Promise<void>((resolve) =>
    afterPaint(() => {
      seen.push("run");
      resolve();
    }),
  );

  expect(seen).toEqual(["painted", "run"]);
});
