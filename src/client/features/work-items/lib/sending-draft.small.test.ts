import { describe, expect, test } from "bun:test";

import {
  type AddFormValues,
  createEmptyForm,
} from "@/client/features/work-items/lib/add-form";
import { serializeDraft } from "@/client/features/work-items/lib/draft";
import {
  restoreUnconfirmed,
  sendMarked,
  type SentDraftStore,
} from "@/client/features/work-items/lib/sending-draft";
import type { DraftRead } from "@/client/lib/draft";

const SENT: AddFormValues = { ...createEmptyForm(), title: "検索を直す" };
const SENT_TEXT = serializeDraft(SENT);

// 印を1つ持つ置き場。書いた値を、順に `writes` へ残す。
function storeOf(sent: string | null) {
  const writes: (string | null)[] = [];
  let current = sent;
  const store: SentDraftStore = {
    read: () =>
      current === null ? { kind: "none" } : { kind: "draft", values: current },
    write: (next) => {
      writes.push(next);
      current = next;
    },
  };
  return { store, writes };
}

describe("restoreUnconfirmed", () => {
  const draft: DraftRead<AddFormValues> = { kind: "draft", values: SENT };

  test("tells that the result is unknown when the draft is what was sent, and keeps the mark", () => {
    const { store, writes } = storeOf(SENT_TEXT);

    expect(restoreUnconfirmed(store, draft)).toBe(true);
    expect(writes).toEqual([]);
  });

  test.each<[string, DraftRead<AddFormValues>]>([
    [
      "differs from what was sent",
      { kind: "draft", values: { ...SENT, title: "検索を速くする" } },
    ],
    ["is gone", { kind: "none" }],
  ])("drops the old mark when the draft %s", (_case, read) => {
    const { store, writes } = storeOf(SENT_TEXT);

    expect(restoreUnconfirmed(store, read)).toBe(false);
    expect(writes).toEqual([null]);
  });

  test("tells nothing when there is no mark", () => {
    const { store, writes } = storeOf(null);

    expect(restoreUnconfirmed(store, draft)).toBe(false);
    expect(writes).toEqual([]);
  });

  test("leaves the mark alone when the draft cannot be read", () => {
    const { store, writes } = storeOf(SENT_TEXT);

    expect(restoreUnconfirmed(store, { kind: "unavailable" })).toBe(false);
    expect(writes).toEqual([]);
  });

  test("tells nothing when the mark cannot be read", () => {
    const store: SentDraftStore = {
      read: () => ({ kind: "unavailable" }),
      write: () => undefined,
    };

    expect(restoreUnconfirmed(store, draft)).toBe(false);
  });
});

describe("sendMarked", () => {
  // 送る、下書きを消す、印を書くの順を残して、1回送る。
  async function sendOnce(ok: boolean, marks: boolean) {
    const steps: string[] = [];
    const result = await sendMarked({
      store: marks
        ? {
            read: () => ({ kind: "none" }),
            write: (sent) => {
              steps.push(sent === null ? "unmark" : `mark ${sent}`);
            },
          }
        : undefined,
      draft: "sent",
      eraseDraft: () => steps.push("erase"),
      send: async () => {
        steps.push("send");
        setTimeout(() => steps.push("next task"), 0);
        return { ok };
      },
    });
    return { steps, result };
  }

  test("marks before sending, and erases the draft before the mark after a success", async () => {
    expect(await sendOnce(true, true)).toEqual({
      steps: ["mark sent", "send", "erase", "unmark"],
      result: { ok: true },
    });
  });

  // ページを離れて打ち切られた送信では、次のタスクが動かず、印が残る。
  test("keeps the draft after a failure, and the mark until the next task", async () => {
    expect(await sendOnce(false, true)).toEqual({
      steps: ["mark sent", "send", "next task", "unmark"],
      result: { ok: false },
    });
  });

  test("only sends when it does not mark", async () => {
    expect(await sendOnce(true, false)).toEqual({
      steps: ["send"],
      result: { ok: true },
    });
  });
});
