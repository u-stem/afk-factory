import { describe, expect, test } from "bun:test";

import type { ServiceHost } from "@/cli/service/host";
import { fakeHost } from "@/cli/service/service.test-support";
import {
  createRecorder,
  UPDATE_OUTCOMES,
  UPDATE_PHASES,
  UPDATE_RECORD_FORMAT,
} from "@/cli/service/update-record";
import {
  UPDATE_RECORD_FORMAT as SERVER_FORMAT,
  UPDATE_RECORD_OUTCOMES as SERVER_OUTCOMES,
  UPDATE_RECORD_PHASES as SERVER_PHASES,
} from "@/server/domain/update-run";
import { parseUpdateRecord } from "@/server/infrastructure/afkctl/update-record-file";

// サーバーは CLI を import できないので、更新の記録の形はサーバー側にも書いてある。
// CLI が書いた記録を、サーバーの読み方に通して、食い違いを見つける。

const PATH = "/Users/example/.local/share/afk-factory/update.json";
const FROM = { tag: "v1.0.0", commit: "a".repeat(40) };
const TO = { tag: null, commit: "b".repeat(40) };

// 記録を書いた直後の、ファイルの中身。
async function written(
  steps: (recorder: ReturnType<typeof createRecorder>) => Promise<void>,
): Promise<string> {
  const fake = fakeHost();
  const host: ServiceHost = {
    ...fake.host,
    now: () => Date.UTC(2026, 11, 19, 0, 0, 0),
  };
  await steps(createRecorder(host, PATH, () => {}));
  const text = fake.memory.texts.get(PATH);
  if (text === undefined) throw new Error("The recorder wrote nothing.");
  return text;
}

describe("the record of an update", () => {
  test("has the same format as the server reads", () => {
    expect(SERVER_FORMAT).toBe(UPDATE_RECORD_FORMAT);
  });

  test("has the same phases as the server reads", () => {
    expect([...SERVER_PHASES]).toEqual([...UPDATE_PHASES]);
  });

  test("has the same outcomes as the server reads", () => {
    expect([...SERVER_OUTCOMES]).toEqual([...UPDATE_OUTCOMES]);
  });

  test.each(UPDATE_PHASES)(
    "is read by the server while the phase is %s",
    async (phase) => {
      const text = await written(async (recorder) => {
        recorder.versions(FROM, TO);
        await recorder.enter(phase);
      });

      expect(parseUpdateRecord(text)).toEqual({
        phase,
        outcome: null,
        from: FROM,
        to: TO,
        message: null,
        startedAtMs: Date.UTC(2026, 11, 19, 0, 0, 0),
        updatedAtMs: Date.UTC(2026, 11, 19, 0, 0, 0),
      });
    },
  );

  test.each(UPDATE_OUTCOMES)(
    "is read by the server when it ended as %s",
    async (outcome) => {
      const text = await written(async (recorder) => {
        await recorder.enter("verify");
        await recorder.finish(outcome, "理由の文");
      });

      expect(parseUpdateRecord(text)).toMatchObject({
        outcome,
        message: "理由の文",
      });
    },
  );

  test("is read by the server before the versions are known", async () => {
    const text = await written((recorder) => recorder.enter("fetch"));

    expect(parseUpdateRecord(text)).toMatchObject({ from: null, to: null });
  });
});
