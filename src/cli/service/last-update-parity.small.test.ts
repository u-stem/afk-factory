import { expect, test } from "bun:test";

import { keepingLastUpdate, lastUpdatePath } from "@/cli/service/last-update";
import { fakeHost } from "@/cli/service/service.test-support";
import { NO_RECORDER } from "@/cli/service/update-record";
import { parseLastUpdate } from "@/server/infrastructure/afkctl/last-update-file";

// サーバーは CLI を import できないので、前の更新の時刻の形はサーバー側にも書いてある。
// CLI が書いたものを、サーバーの読み方に通して、食い違いを見つける。
test("the server reads the time of the last update that the CLI wrote", async () => {
  const at = Date.UTC(2026, 11, 25, 3, 20, 0);
  const path = lastUpdatePath("/data");
  const fake = fakeHost();

  await keepingLastUpdate(
    { ...fake.host, now: () => at },
    path,
    () => {},
    NO_RECORDER,
    (record) => record.enter("stop"),
  );

  expect(parseLastUpdate(fake.memory.texts.get(path) ?? "")).toBe(at);
});
