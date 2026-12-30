import { describe, expect, test } from "bun:test";

import {
  createDockerCheck,
  DOCKER_READY_CACHE_MS,
} from "@/server/application/docker-check";
import type { DockerProblem } from "@/server/domain/start-blocker";

const START_MS = Date.parse("2026-12-30T09:00:00.000Z");

/** 読むたびに、`answers` を前から1つずつ返す確かめを作る。最後の答えは、繰り返す。 */
function checkWith(...answers: readonly (DockerProblem | null)[]) {
  const clock = { nowMs: START_MS };
  const reads = { count: 0 };
  const check = createDockerCheck({
    readiness: {
      read: async () => {
        reads.count += 1;
        return answers[Math.min(reads.count, answers.length) - 1] ?? null;
      },
    },
    clock: { now: () => new Date(clock.nowMs) },
  });
  return { check, clock, reads };
}

describe("createDockerCheck", () => {
  test("tells nothing before the first check", () => {
    expect(checkWith("docker_not_ready").check.problem()).toBeNull();
  });

  test("tells what the last check found", async () => {
    const { check } = checkWith("docker_login_missing");

    await check.refresh();

    expect(check.problem()).toBe("docker_login_missing");
  });

  test("does not read again while the good answer is new", async () => {
    const { check, clock, reads } = checkWith(null);
    await check.refresh();
    clock.nowMs += DOCKER_READY_CACHE_MS - 1;

    await check.refresh();

    expect(reads.count).toBe(1);
  });

  test("reads again when the good answer is old", async () => {
    const { check, clock } = checkWith(null, "docker_not_ready");
    await check.refresh();
    clock.nowMs += DOCKER_READY_CACHE_MS;

    await check.refresh();

    expect(check.problem()).toBe("docker_not_ready");
  });

  test("notices at once that the preparation is done", async () => {
    const { check } = checkWith("docker_not_ready", null);
    await check.refresh();

    await check.refresh();

    expect(check.problem()).toBeNull();
  });

  test("reads again after the good answer was thrown away", async () => {
    const { check } = checkWith(null, "docker_login_missing");
    await check.refresh();
    check.forget();

    await check.refresh();

    expect(check.problem()).toBe("docker_login_missing");
  });

  test("tells nothing after the problem was dismissed", async () => {
    const { check } = checkWith("docker_not_ready");
    await check.refresh();

    check.dismiss();

    expect(check.problem()).toBeNull();
  });
});
