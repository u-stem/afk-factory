import { describe, expect, test } from "bun:test";

import type {
  RepositorySetup,
  WorkItemKind,
} from "@/client/features/work-items/api/work-items-api";
import { showsRecordingField } from "@/client/features/work-items/lib/work-item-recording";
import { WORK_ITEM_STATUSES } from "@/server/domain/work-item";
import type { WorkItemStatus } from "@/shared/api-types";

function setup(overrides: Partial<RepositorySetup>): RepositorySetup {
  return {
    productId: "store",
    repository: "acme/web",
    config: "present",
    setupInProgress: false,
    recording: true,
    ...overrides,
  };
}

const ITEM = {
  kind: "feature",
  productId: "store",
  repository: "acme/web",
} as const;

describe("showsRecordingField", () => {
  test.each<[WorkItemKind, boolean]>([
    ["feature", true],
    ["bug", true],
    ["chore", true],
    ["setup", false],
    ["investigation", false],
    ["review", false],
  ])("answers %s with %p when the config records", (kind, expected) => {
    expect(showsRecordingField({ ...ITEM, kind }, [setup({})])).toBe(expected);
  });

  test.each(
    WORK_ITEM_STATUSES.map((status): [WorkItemStatus, boolean] => [
      status,
      status === "todo" || status === "on_hold",
    ]),
  )("answers a saved item in status %s with %p", (status, expected) => {
    expect(showsRecordingField({ ...ITEM, status }, [setup({})])).toBe(
      expected,
    );
  });

  test("is hidden when the config has no recording command", () => {
    expect(showsRecordingField(ITEM, [setup({ recording: false })])).toBe(
      false,
    );
  });

  test.each([
    ["the product", { ...ITEM, productId: null }],
    ["the repository", { ...ITEM, repository: null }],
  ])("is hidden while %s is undecided", (_case, item) => {
    expect(showsRecordingField(item, [setup({})])).toBe(false);
  });

  test("does not take the config of the same repository in another product", () => {
    expect(
      showsRecordingField(ITEM, [
        setup({ productId: "blog" }),
        setup({ recording: false }),
      ]),
    ).toBe(false);
  });

  test("is hidden when the list of repositories could not be read", () => {
    expect(showsRecordingField(ITEM, null)).toBe(false);
  });
});
