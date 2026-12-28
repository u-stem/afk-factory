import { expect, test } from "bun:test";

import { presenceRoutes } from "@/server/presentation/routes/presence";

test("notes that someone uses the screen of the Mac", async () => {
  let noted = 0;
  const response = await presenceRoutes({
    noteScreenUse: () => {
      noted += 1;
    },
  }).request("/presence", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });

  expect([response.status, noted]).toEqual([204, 1]);
});
