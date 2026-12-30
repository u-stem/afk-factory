import { describe, expect, test } from "bun:test";

import type { ServiceHost } from "@/cli/service/host";
import { refusalOf } from "@/cli/service/rejection.test-support";
import { fakeSay } from "@/cli/service/service.test-support";
import { updateService } from "@/cli/service/update";
import { fakeUpdate, sha, short } from "@/cli/service/update.test-support";

// Mac がスリープすると(ふたを閉じたときなど)、起きた後の壁時計は、大きく進んでいる。
// 待つ期限が、待っていない時間で切れて、元に戻す道が壊れないことを確かめる。

const ONE_HOUR_MS = 3_600_000;

// `atSleep` 回目の待ちの直後に、壁時計を `jumpMs` 進める。待った時間は、数えさせない。
function sleepingThrough(
  host: ServiceHost,
  atSleep: number,
  jumpMs: number,
): ServiceHost {
  let sleeps = 0;
  let offset = 0;
  return {
    ...host,
    sleep: async (ms, signal) => {
      sleeps += 1;
      await host.sleep(ms, signal);
      if (sleeps === atSleep) offset += jumpMs;
    },
    now: () => host.now() + offset,
  };
}

describe("an update whose machine sleeps in the middle", () => {
  test("keeps waiting for the new server after the wall clock jumped", async () => {
    let probes = 0;
    const fake = fakeUpdate({
      answerAfterStart: ({ head }) => {
        probes += 1;
        return probes < 3
          ? { kind: "none" }
          : {
              kind: "factory",
              running: false,
              inFlight: false,
              tag: "v1.1.0",
              commit: head.slice(0, 7),
            };
      },
    });
    const said = fakeSay();

    await updateService(
      { host: sleepingThrough(fake.host, 1, ONE_HOUR_MS), say: said.say },
      { check: false, now: false },
    );

    expect(fake.world.state.head).toBe(sha(2));
  });

  test("still stops the new service and rewinds the checkout after the wall clock jumped", async () => {
    // 外す操作の後、読み込みが消えるまでに、2回待つ。1回目と2回目は、止める前の待ち、3回目は、元に戻すための待ちである。
    const fake = fakeUpdate({
      bunInstallFailsOn: [1],
      launchdState: { slowUnload: 2 },
    });
    const said = fakeSay();

    const failure = await refusalOf(
      updateService(
        { host: sleepingThrough(fake.host, 3, ONE_HOUR_MS), say: said.say },
        { check: false, now: false },
      ),
    );

    expect(failure.hint).toContain(
      `元のバージョン v1.0.0 (${short(1)}) に戻しました。`,
    );
  });

  test("leaves the checkout at the original commit after the wall clock jumped", async () => {
    const fake = fakeUpdate({
      bunInstallFailsOn: [1],
      launchdState: { slowUnload: 2 },
    });
    const said = fakeSay();

    await refusalOf(
      updateService(
        { host: sleepingThrough(fake.host, 3, ONE_HOUR_MS), say: said.say },
        { check: false, now: false },
      ),
    );

    expect(fake.world.state.head).toBe(sha(1));
  });
});
