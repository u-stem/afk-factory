import { expect, test } from "bun:test";

import { createGetRunRepositories } from "@/server/application/get-run-repositories";

test("returns the repositories that the records have", () => {
  const getRunRepositories = createGetRunRepositories({
    source: { repositories: () => ["acme/api", "acme/web"] },
  });

  expect(getRunRepositories()).toEqual(["acme/api", "acme/web"]);
});
