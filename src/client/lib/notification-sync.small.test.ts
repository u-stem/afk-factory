import { describe, expect, test } from "bun:test";

import {
  closeAllNotifications,
  createSerialRunner,
  type NotificationWorker,
  notifyEnabled,
  syncNotifications,
} from "@/client/lib/notification-sync";
import type { AttentionEntry } from "@/shared/attention-text";

const GH_MISSING: AttentionEntry = {
  key: "idle:gh_missing",
  kind: "start_blocked",
  reason: "gh_missing",
};
const BACKLOG: AttentionEntry = {
  key: "idle:review_backlog",
  kind: "review_backlog",
  inReviewCount: 3,
  awaitingInputCount: 0,
  designReviewCount: 0,
};

type Options = {
  /** すでに出ている通知の `tag`。 */
  shown?: readonly string[];
  /** 保存してある、知らせ済みの `key`。 */
  handled?: readonly string[];
  looking?: boolean;
  /** 通知を出すのが失敗する `tag`。 */
  failing?: readonly string[];
  /** 登録を用意できない。 */
  noWorker?: boolean;
  /** 別のタブが動いていて、ロックを取れない。 */
  locked?: boolean;
};

function setUp(options: Options = {}) {
  const log: string[] = [];
  let handled: readonly string[] = options.handled ?? [];
  const worker: NotificationWorker = {
    getNotifications: async () => {
      log.push("getNotifications");
      return (options.shown ?? []).map((tag) => ({
        tag,
        close: () => {
          log.push(`close ${tag}`);
        },
      }));
    },
    showNotification: async (title, notification) => {
      log.push(`show ${notification.tag}`);
      if (options.failing?.includes(notification.tag) === true) {
        throw new Error(`cannot show ${title}`);
      }
    },
  };
  const deps = {
    worker: async () => (options.noWorker === true ? null : worker),
    lock: async (task: () => Promise<void>) => {
      if (options.locked === true) return;
      log.push("lock");
      await task();
    },
    readHandled: () => {
      log.push("readHandled");
      return handled;
    },
    saveHandled: (keys: readonly string[]) => {
      log.push(`saveHandled ${keys.join(",")}`);
      handled = keys;
    },
    looking: () => options.looking ?? false,
    iconUrl: "/icon-192.png",
  };
  return { deps, log, handled: () => handled };
}

describe("syncNotifications", () => {
  test("shows a new entry with its content", async () => {
    const shownWith: unknown[] = [];
    const { deps } = setUp();
    const worker: NotificationWorker = {
      getNotifications: async () => [],
      showNotification: async (title, notification) => {
        shownWith.push([title, notification]);
      },
    };

    await syncNotifications({ ...deps, worker: async () => worker }, [
      GH_MISSING,
    ]);

    expect(shownWith).toEqual([
      [
        "gh が見つかりません",
        {
          body: "自動進行が止まっています",
          tag: "idle:gh_missing",
          icon: "/icon-192.png",
          lang: "ja",
          data: { url: "/" },
        },
      ],
    ]);
  });

  test("marks an entry as handled after it was shown", async () => {
    const { deps, log } = setUp();

    await syncNotifications(deps, [GH_MISSING]);

    expect(log.indexOf("show idle:gh_missing")).toBeLessThan(
      log.indexOf("saveHandled idle:gh_missing"),
    );
  });

  test("does not mark an entry as handled when showing it failed, so it is tried again", async () => {
    const { deps, handled } = setUp({ failing: ["idle:gh_missing"] });

    await syncNotifications(deps, [GH_MISSING]);

    expect(handled()).toEqual([]);
  });

  test("still shows the other entries when one fails, and marks only those", async () => {
    const { deps, handled } = setUp({ failing: ["idle:gh_missing"] });

    await syncNotifications(deps, [GH_MISSING, BACKLOG]);

    expect(handled()).toEqual(["idle:review_backlog"]);
  });

  test("shows the entry again at the next sync after a failure", async () => {
    const { deps, log } = setUp({ failing: ["idle:gh_missing"] });
    await syncNotifications(deps, [GH_MISSING]);

    await syncNotifications(deps, [GH_MISSING]);

    expect(log.filter((line) => line === "show idle:gh_missing")).toHaveLength(
      2,
    );
  });

  test("marks a new entry as handled without showing it while a person looks", async () => {
    const { deps, log, handled } = setUp({ looking: true });

    await syncNotifications(deps, [GH_MISSING]);

    expect([handled(), log.some((line) => line.startsWith("show"))]).toEqual([
      ["idle:gh_missing"],
      false,
    ]);
  });

  test("does not show an entry that is already handled", async () => {
    const { deps, log } = setUp({ handled: ["idle:gh_missing"] });

    await syncNotifications(deps, [GH_MISSING]);

    expect(log.some((line) => line.startsWith("show"))).toBe(false);
  });

  test("closes the notification of an entry that is gone", async () => {
    const { deps, log } = setUp({
      shown: ["idle:gh_missing"],
      handled: ["idle:gh_missing"],
    });

    await syncNotifications(deps, []);

    expect(log).toContain("close idle:gh_missing");
  });

  test("keeps the notification of an entry that is still there", async () => {
    const { deps, log } = setUp({
      shown: ["idle:gh_missing"],
      handled: ["idle:gh_missing"],
    });

    await syncNotifications(deps, [GH_MISSING]);

    expect(log.some((line) => line.startsWith("close"))).toBe(false);
  });

  test("keeps the confirmation of turning notifications on", async () => {
    const { deps, log } = setUp({ shown: ["enabled"] });

    await syncNotifications(deps, []);

    expect(log.some((line) => line.startsWith("close"))).toBe(false);
  });

  test("forgets the handled key of an entry that is gone", async () => {
    const { deps, handled } = setUp({ handled: ["idle:gh_missing"] });

    await syncNotifications(deps, []);

    expect(handled()).toEqual([]);
  });

  test("reads the handled keys inside the lock", async () => {
    const { deps, log } = setUp();

    await syncNotifications(deps, [GH_MISSING]);

    expect(log.indexOf("lock")).toBeLessThan(log.indexOf("readHandled"));
  });

  test("does nothing when another tab holds the lock", async () => {
    const { deps, log } = setUp({ locked: true });

    await syncNotifications(deps, [GH_MISSING]);

    expect(log).toEqual([]);
  });

  test("does nothing when the worker is not ready", async () => {
    const { deps, log } = setUp({ noWorker: true });

    await syncNotifications(deps, [GH_MISSING]);

    expect(log).toEqual([]);
  });
});

describe("notifyEnabled", () => {
  test("shows the confirmation with the current path", async () => {
    const shownWith: unknown[] = [];
    const worker: NotificationWorker = {
      getNotifications: async () => [],
      showNotification: async (title, notification) => {
        shownWith.push([title, notification]);
      },
    };

    await notifyEnabled({
      worker: async () => worker,
      iconUrl: "/icon-192.png",
      path: "/settings",
    });

    expect(shownWith).toEqual([
      [
        "通知を有効にしました",
        {
          body: "人の出番が来たらここに知らせます",
          tag: "enabled",
          icon: "/icon-192.png",
          lang: "ja",
          data: { url: "/settings" },
        },
      ],
    ]);
  });

  test("does not mark anything as handled", async () => {
    const { deps, log } = setUp();

    await notifyEnabled({ ...deps, path: "/" });

    expect(log.some((line) => line.startsWith("saveHandled"))).toBe(false);
  });

  test("does not throw when the notification cannot be shown", async () => {
    const { deps } = setUp({ failing: ["enabled"] });

    const result = await notifyEnabled({ ...deps, path: "/" });

    expect(result).toBeUndefined();
  });

  test("does nothing when the worker is not ready", async () => {
    const { deps, log } = setUp({ noWorker: true });

    await notifyEnabled({ ...deps, path: "/" });

    expect(log).toEqual([]);
  });
});

describe("closeAllNotifications", () => {
  test("closes every notification of the worker", async () => {
    const { deps, log } = setUp({ shown: ["a", "b"] });

    await closeAllNotifications(deps.worker);

    expect(log).toEqual(["getNotifications", "close a", "close b"]);
  });

  test("does nothing when the worker is not ready", async () => {
    const { deps, log } = setUp({ noWorker: true });

    await closeAllNotifications(deps.worker);

    expect(log).toEqual([]);
  });
});

describe("createSerialRunner", () => {
  // 手で終わらせられる仕事。
  function job(log: string[], name: string) {
    let finish: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    return {
      finish,
      run: async () => {
        log.push(`start ${name}`);
        await done;
        log.push(`end ${name}`);
      },
    };
  }

  test("runs a job at once when nothing runs", async () => {
    const log: string[] = [];
    const run = createSerialRunner();

    await run(async () => {
      log.push("job");
    });

    expect(log).toEqual(["job"]);
  });

  test("does not start a job while another runs", async () => {
    const log: string[] = [];
    const run = createSerialRunner();
    const first = job(log, "first");
    const second = job(log, "second");
    const running = run(first.run);

    await run(second.run);

    expect(log).toEqual(["start first"]);
    first.finish();
    second.finish();
    await running;
  });

  test("runs the waiting job after the running one ends", async () => {
    const log: string[] = [];
    const run = createSerialRunner();
    const first = job(log, "first");
    const second = job(log, "second");
    const running = run(first.run);
    await run(second.run);

    first.finish();
    second.finish();
    await running;

    expect(log).toEqual([
      "start first",
      "end first",
      "start second",
      "end second",
    ]);
  });

  test("keeps only the latest of the waiting jobs", async () => {
    const log: string[] = [];
    const run = createSerialRunner();
    const first = job(log, "first");
    const running = run(first.run);
    await run(async () => {
      log.push("skipped");
    });
    await run(async () => {
      log.push("latest");
    });

    first.finish();
    await running;

    expect(log).toEqual(["start first", "end first", "latest"]);
  });

  test("runs the next job even when a job fails", async () => {
    const log: string[] = [];
    const run = createSerialRunner();
    await run(async () => {
      throw new Error("failed");
    });

    await run(async () => {
      log.push("next");
    });

    expect(log).toEqual(["next"]);
  });
});
