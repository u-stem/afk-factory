import { expect, test } from "bun:test";
import { join } from "node:path";

import {
  REVIEW_ASPECT_STANCES,
  REVIEW_ASPECTS,
} from "@/server/domain/review-aspect";

// レビューの観点の ID と立場の名前が、文書の表と食い違わないかを確かめる。
// 落ちたときは、テストを緩めず、表を直す。
const ROOT = join(import.meta.dir, "../..");

const readDocument = (path: string) => Bun.file(join(ROOT, path)).text();

test("the factory document lists every aspect with its stance, in the order of reading", async () => {
  const text = await readDocument("docs/factory/pipeline.md");
  const rows = [...text.matchAll(/^\| `([a-z]+)` +\| ([^|]+?) +\| [^|]+\|$/gm)]
    .map((row) => [row[1], row[2]])
    .filter(([id]) => REVIEW_ASPECTS.some((aspect) => aspect === id));

  expect(rows).toEqual(
    REVIEW_ASPECTS.map((aspect) => [aspect, REVIEW_ASPECT_STANCES[aspect]]),
  );
});

test("the guide lists every stance, in the order of reading", async () => {
  const text = await readDocument("docs/guide/stage-review.md");
  const stances = new Set<string | undefined>(
    Object.values(REVIEW_ASPECT_STANCES),
  );
  const rows = [...text.matchAll(/^\| ([^|]+?) +\|/gm)]
    .map((row) => row[1])
    .filter((name) => stances.has(name));

  expect(rows).toEqual(
    REVIEW_ASPECTS.map((aspect) => REVIEW_ASPECT_STANCES[aspect]),
  );
});
