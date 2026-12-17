import { expect, test } from "bun:test";
import { join } from "node:path";

import {
  NOT_SERVED,
  SERVED_BY_GRAPHQL_ANSWER,
  SERVED_BY_ROUTE,
} from "./fake-gh-query-fixtures";

const GH_DIR = join(import.meta.dir, "../../src/server/infrastructure/gh");

// `gh/` の下のテストでないファイルを、すべて読み込んで、export された `*QUERY` の文字列を集める。
// 一覧を手で持たないので、アダプターを足しても、一覧に書き忘れない。
async function exportedQueries(): Promise<string[]> {
  const files = await Array.fromAsync(new Bun.Glob("*.ts").scan(GH_DIR));
  const modules = await Promise.all(
    files
      .filter((file) => !file.includes(".test."))
      .map(
        (file): Promise<Record<string, unknown>> => import(join(GH_DIR, file)),
      ),
  );
  return modules.flatMap((module) =>
    Object.entries(module).flatMap(([name, value]) =>
      name.endsWith("QUERY") && typeof value === "string" ? [value] : [],
    ),
  );
}

// 本物のアダプターが export する問い合わせを足したら、偽の gh が答えるか、答えないと決めるまで、このテストが落ちる。
// export していない問い合わせと、関数で作る問い合わせ(`queryOf`、`contentsQuery`)は、ここでは見つけられない。
test("covers every query that the adapters of gh export", async () => {
  const known = new Set([
    ...SERVED_BY_ROUTE.map(([, query]) => query),
    ...SERVED_BY_GRAPHQL_ANSWER.map(([, query]) => query),
    ...NOT_SERVED,
  ]);

  expect(
    (await exportedQueries()).filter((query) => !known.has(query)),
  ).toEqual([]);
});

test("finds the queries of the adapters of gh at all", async () => {
  expect((await exportedQueries()).length).toBeGreaterThan(20);
});
