import { describe, expect, test } from "bun:test";

import {
  choosableKindsAt,
  hasAnyRepository,
  kindAvailability,
  kindChoices,
  kindRestrictionParts,
  type SetupTarget,
  setupTargetOf,
} from "@/client/features/work-items/lib/kind-availability";
import { partsKey } from "@/client/lib/text-parts";

const WORK_KINDS = ["feature", "bug", "chore", "investigation"] as const;

function known(
  config: "missing" | "present" | "invalid" | "unknown",
  setupInProgress = false,
): SetupTarget {
  return {
    kind: "repository",
    repository: "acme/store-docs",
    config,
    setupInProgress,
  };
}

describe("kindAvailability", () => {
  test("lets every kind be chosen when the list could not be read", () => {
    const { choosable } = kindAvailability({ kind: "unavailable" }, true);

    expect(choosable).toEqual([
      "feature",
      "bug",
      "chore",
      "setup",
      "investigation",
    ]);
  });

  test("gives no reason when the list could not be read", () => {
    const { restriction } = kindAvailability({ kind: "unavailable" }, true);

    expect(restriction).toBeNull();
  });

  test("lets the work kinds be chosen before a repository is chosen", () => {
    const { choosable } = kindAvailability({ kind: "none" }, true);

    expect(choosable).toEqual(WORK_KINDS);
  });

  test("explains that choosing a repository tells what fits", () => {
    const { restriction } = kindAvailability({ kind: "none" }, true);

    expect(restriction).toEqual({ kind: "no_repository" });
  });

  test("says nothing when there is no repository to choose", () => {
    const { restriction } = kindAvailability({ kind: "none" }, false);

    expect(restriction).toBeNull();
  });

  test("lets the work kinds be chosen while the config file is unread", () => {
    const { choosable } = kindAvailability(known("unknown"), true);

    expect(choosable).toEqual(WORK_KINDS);
  });

  test("explains that the config file is unread", () => {
    const { restriction } = kindAvailability(known("unknown"), true);

    expect(restriction).toEqual({ kind: "unread" });
  });

  test("lets the work kinds be chosen when the config file is invalid", () => {
    const { choosable } = kindAvailability(known("invalid"), true);

    expect(choosable).toEqual(WORK_KINDS);
  });

  test("explains that the config file is invalid", () => {
    const { restriction } = kindAvailability(known("invalid"), true);

    expect(restriction).toEqual({ kind: "invalid" });
  });

  test("lets the setup and investigation kinds be chosen when the config file is missing", () => {
    const { choosable } = kindAvailability(known("missing"), true);

    expect(choosable).toEqual(["setup", "investigation"]);
  });

  test("names the repository that needs a setup first", () => {
    const { restriction } = kindAvailability(known("missing"), true);

    expect(restriction).toEqual({
      kind: "setup_needed",
      repository: "acme/store-docs",
    });
  });

  test("lets the work kinds wait behind a setup item in progress", () => {
    const { choosable } = kindAvailability(known("missing", true), true);

    expect(choosable).toEqual(WORK_KINDS);
  });

  test("explains that a setup item is in progress", () => {
    const { restriction } = kindAvailability(known("missing", true), true);

    expect(restriction).toEqual({ kind: "setup_in_progress" });
  });

  test("lets the work kinds be chosen when the config file is present", () => {
    const { choosable } = kindAvailability(known("present"), true);

    expect(choosable).toEqual(WORK_KINDS);
  });

  test("explains that a present config file needs no setup", () => {
    const { restriction } = kindAvailability(known("present"), true);

    expect(restriction).toEqual({ kind: "config_present" });
  });

  test("lets the work kinds be chosen when a setup item exists but the file is present", () => {
    const { choosable } = kindAvailability(known("present", true), true);

    expect(choosable).toEqual(WORK_KINDS);
  });
});

describe("setupTargetOf", () => {
  const setups = [
    {
      productId: "store",
      repository: "acme/store-docs",
      config: "missing" as const,
      setupInProgress: true,
      recording: false,
    },
  ];

  test("is unavailable when the list could not be read", () => {
    expect(setupTargetOf("store", "acme/store-docs", null)).toEqual({
      kind: "unavailable",
    });
  });

  test("is unavailable even before a repository is chosen when the list could not be read", () => {
    expect(setupTargetOf(null, null, null)).toEqual({ kind: "unavailable" });
  });

  test("calls a repository unread when the list was read but is empty", () => {
    expect(setupTargetOf("store", "acme/store-docs", [])).toEqual({
      kind: "repository",
      repository: "acme/store-docs",
      config: "unknown",
      setupInProgress: false,
    });
  });

  test("is none without a repository", () => {
    expect(setupTargetOf("store", null, setups)).toEqual({ kind: "none" });
  });

  test("takes the state of the repository in the product", () => {
    expect(setupTargetOf("store", "acme/store-docs", setups)).toEqual({
      kind: "repository",
      repository: "acme/store-docs",
      config: "missing",
      setupInProgress: true,
    });
  });

  test("calls a repository the read model does not know unread", () => {
    expect(setupTargetOf("store", "acme/new", setups)).toEqual({
      kind: "repository",
      repository: "acme/new",
      config: "unknown",
      setupInProgress: false,
    });
  });

  test("does not take the state of the same name in another product", () => {
    expect(setupTargetOf("blog", "acme/store-docs", setups)).toEqual({
      kind: "repository",
      repository: "acme/store-docs",
      config: "unknown",
      setupInProgress: false,
    });
  });

  test("is none when the product is unassigned", () => {
    expect(setupTargetOf(null, "acme/store-docs", setups)).toEqual({
      kind: "none",
    });
  });
});

function textOf(restriction: Parameters<typeof kindRestrictionParts>[0]) {
  return kindRestrictionParts(restriction)
    .map((part) => part.text)
    .join("");
}

describe("kindRestrictionParts", () => {
  test("says what can be chosen without the file, naming the repository and the file", () => {
    expect(
      textOf({ kind: "setup_needed", repository: "acme/store-docs" }),
    ).toBe(
      "acme/store-docs には .afk-factory/config.json がないので初期設定と調査だけ選べます。",
    );
  });

  test("shows the file name in code style", () => {
    const parts = kindRestrictionParts({
      kind: "setup_needed",
      repository: "acme/store-docs",
    });

    expect(parts.filter((part) => part.code).map((part) => part.text)).toEqual([
      "acme/store-docs",
      ".afk-factory/config.json",
    ]);
  });

  test("says a setup is already in progress", () => {
    expect(textOf({ kind: "setup_in_progress" })).toBe(
      "このリポジトリの初期設定がもう進んでいます。",
    );
  });

  test("says a present config file needs no setup", () => {
    expect(textOf({ kind: "config_present" })).toBe(
      "設定のファイルがあるので初期設定は要りません。",
    );
  });

  test("says an invalid config file cannot be set up", () => {
    expect(textOf({ kind: "invalid" })).toBe(
      ".afk-factory/config.json の形が正しくないので初期設定は選べません。",
    );
  });

  test("says the config file is not read yet", () => {
    expect(textOf({ kind: "unread" })).toBe(
      "設定のファイルをまだ読んでいないので初期設定は選べません。",
    );
  });

  test("says choosing a repository tells whether a setup fits", () => {
    expect(textOf({ kind: "no_repository" })).toBe(
      "リポジトリを選ぶと初期設定を選べるか分かります。",
    );
  });

  test("gives each restriction its own text", () => {
    const keys = [
      { kind: "setup_needed", repository: "a/b" },
      { kind: "setup_in_progress" },
      { kind: "config_present" },
      { kind: "invalid" },
      { kind: "unread" },
      { kind: "no_repository" },
    ] as const;

    expect(
      new Set(keys.map((key) => partsKey(kindRestrictionParts(key)))).size,
    ).toBe(keys.length);
  });
});

describe("kindChoices", () => {
  test("keeps every kind in order and marks the ones that cannot be chosen", () => {
    expect(
      kindChoices(
        ["setup", "investigation"],
        ["feature", "bug", "chore", "setup", "investigation"],
      ),
    ).toEqual([
      { kind: "feature", disabled: true },
      { kind: "bug", disabled: true },
      { kind: "chore", disabled: true },
      { kind: "setup", disabled: false },
      { kind: "investigation", disabled: false },
    ]);
  });
});

describe("hasAnyRepository", () => {
  test("is true when a product has a repository", () => {
    expect(
      hasAnyRepository([
        { id: "a", name: "A", repositories: [] },
        { id: "b", name: "B", repositories: ["acme/b"] },
      ]),
    ).toBe(true);
  });

  test("is false when no product has a repository", () => {
    expect(hasAnyRepository([{ id: "a", name: "A", repositories: [] }])).toBe(
      false,
    );
  });
});

describe("choosableKindsAt", () => {
  const DESTINATION = { productId: "blog", repository: "acme/blog-web" };
  const PRODUCTS = [
    { id: "blog", name: "ブログ", repositories: ["acme/blog-web"] },
  ];

  function setupsWith(config: "missing" | "present") {
    return [
      {
        productId: "blog",
        repository: "acme/blog-web",
        config,
        setupInProgress: false,
        recording: false,
      },
    ];
  }

  test("lets the chore kind be chosen when the config file is present", () => {
    expect(
      choosableKindsAt(DESTINATION, setupsWith("present"), PRODUCTS),
    ).toEqual(WORK_KINDS);
  });

  test("allows only setup and investigation when the config file is missing", () => {
    expect(
      choosableKindsAt(DESTINATION, setupsWith("missing"), PRODUCTS),
    ).toEqual(["setup", "investigation"]);
  });

  test("lets every kind be chosen when the list could not be read", () => {
    expect(choosableKindsAt(DESTINATION, null, PRODUCTS)).toEqual([
      "feature",
      "bug",
      "chore",
      "setup",
      "investigation",
    ]);
  });
});
