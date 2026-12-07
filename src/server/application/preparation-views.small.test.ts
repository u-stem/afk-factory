import { describe, expect, test } from "bun:test";

import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import { latestOf } from "@/server/application/preparation-rows.test-support";
import { registeredPreparationViews } from "@/server/application/preparation-views";
import {
  newAttempt,
  type Preparation,
} from "@/server/domain/repository-preparation";

const NOW = new Date("2026-12-07T09:00:00.000Z");
const WEB = { githubId: "R_1", fullName: "acme/web" };
const API = { githubId: "R_2", fullName: "acme/api" };

function done(repository: typeof WEB): Preparation {
  return {
    ...newAttempt({
      id: `prep-${repository.githubId}`,
      repository,
      trigger: "auto",
      baseSha: "a".repeat(40),
      now: NOW,
    }),
    state: "done",
  };
}

function configsOf(reads: Readonly<Record<string, RepoConfigRead>>) {
  return {
    last: (repository: string) => {
      const read = reads[repository];
      return read === undefined ? undefined : { read, sha: "b".repeat(40) };
    },
  };
}

describe("registeredPreparationViews", () => {
  test("reads the config memory by the repository name", () => {
    const rows = [done(WEB), done(API)];

    const views = registeredPreparationViews(
      {
        preparations: { latest: (repository) => latestOf(rows, repository) },
        configs: configsOf({ "acme/web": { kind: "missing" } }),
      },
      [WEB, API],
    );

    expect(
      [...views].map(([name, view]) => [name, view?.kind ?? null]),
    ).toEqual([
      ["acme/web", "config_missing"],
      ["acme/api", null],
    ]);
  });
});
