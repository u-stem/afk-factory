import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { APP_NAME } from "@/client/lib/document-title";

describe("APP_NAME", () => {
  test("matches the title in index.html", async () => {
    const html = await Bun.file(
      join(import.meta.dir, "..", "index.html"),
    ).text();
    expect(html).toContain(`<title>${APP_NAME}</title>`);
  });
});
