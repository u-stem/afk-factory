import { describe, expect, test } from "bun:test";

import { createGetProduct } from "@/server/application/get-product";
import type { ListRepositorySetups } from "@/server/application/list-repository-setups";
import type { RepoConfigRead } from "@/server/application/ports/repo-config";
import type { ExtensionCheckOutcome } from "@/server/application/product-extension-checks";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import type { RepositoryCheck } from "@/server/domain/github-cache";
import type { LabeledProduct } from "@/server/domain/issue-label";
import type { Product } from "@/server/domain/product";

const CREATED_AT = new Date("2026-12-01T09:00:00.000Z");
const CHECKED_AT = new Date("2026-12-05T09:00:00.000Z");

const PRODUCT: Product = {
  id: "product-a",
  name: "ブログ",
  createdAt: CREATED_AT,
  updatedAt: CREATED_AT,
  repositories: [
    { id: "repository-a", fullName: "acme/blog-web", githubId: null },
    { id: "repository-b", fullName: "acme/blog-api", githubId: "R_2" },
  ],
  extension: null,
  workItemCount: 0,
};

// 設定のファイルの確かめの記憶。read が undefined なら、まだ読んでいない。
function configsOf(read: RepoConfigRead | undefined) {
  return {
    last: () =>
      read === undefined ? undefined : { sha: "a".repeat(40), read },
  };
}

// 生きているプロダクトを、ラベルが重なるかを見るために並べたもの。
function labeled(
  prefix: string | null,
  others: readonly LabeledProduct[] = [],
): readonly LabeledProduct[] {
  return [
    {
      id: PRODUCT.id,
      name: PRODUCT.name,
      issueLabelPrefix: prefix,
      repositories: PRODUCT.repositories,
    },
    ...others,
  ];
}

// ファクトリー全体の設定。接頭辞は、渡さなければ既定値のまま。
function settingsOf(
  issueLabelPrefix = DEFAULT_FACTORY_SETTINGS.issueLabelPrefix,
) {
  return { get: () => ({ ...DEFAULT_FACTORY_SETTINGS, issueLabelPrefix }) };
}

// 登録したリポジトリごとの、終わっていない初期設定のタスクの有無。
function setupsOf(inProgress: readonly string[]): ListRepositorySetups {
  return () =>
    PRODUCT.repositories.map((repository) => ({
      productId: PRODUCT.id,
      repository: repository.fullName,
      config: "missing",
      setupInProgress: inProgress.includes(repository.fullName),
      recording: false,
    }));
}

const NO_SETUPS: ListRepositorySetups = () => [];

function setUp(
  configs = configsOf(undefined),
  lastCheck: RepositoryCheck | null = null,
  setups: ListRepositorySetups = NO_SETUPS,
) {
  return createGetProduct({
    repository: {
      findById: (id) => (id === PRODUCT.id ? PRODUCT : undefined),
      listRepositoryChecks: () =>
        new Map(
          lastCheck === null ? [] : [["repository-a", lastCheck] as const],
        ),
      listLabeledProducts: () => labeled(null),
      findRunLimits: (id) => (id === PRODUCT.id ? RUN_LIMITS : undefined),
    },
    settings: settingsOf(),
    configs,
    extensionChecks: { last: () => undefined },
    setups,
  });
}

// 時間だけを上書きし、金額は全体に従うプロダクト。
const RUN_LIMITS = { timeLimitMinutes: 30, budgetUsd: null };

describe("createGetProduct", () => {
  test("returns the product with the state of each repository", () => {
    expect(setUp()("product-a")).toEqual({
      ...PRODUCT,
      extension: null,
      repositories: [
        {
          id: "repository-a",
          fullName: "acme/blog-web",
          githubId: null,
          configMissing: false,
          setupInProgress: false,
          blocker: null,
        },
        {
          id: "repository-b",
          fullName: "acme/blog-api",
          githubId: "R_2",
          configMissing: false,
          setupInProgress: false,
          blocker: null,
        },
      ],
      issueLabel: {
        prefix: null,
        name: "afk-agent",
        factoryPrefix: "afk",
        shared: [],
      },
      runLimits: {
        product: RUN_LIMITS,
        factory: {
          timeLimitMinutes: DEFAULT_FACTORY_SETTINGS.timeLimitMinutes,
          budgetUsd: DEFAULT_FACTORY_SETTINGS.budgetUsd,
        },
      },
    });
  });

  test("lets both limits follow the factory when the product row has none", () => {
    const getProduct = createGetProduct({
      repository: {
        findById: () => PRODUCT,
        listRepositoryChecks: () => new Map(),
        listLabeledProducts: () => [],
        findRunLimits: () => undefined,
      },
      settings: settingsOf(),
      configs: configsOf(undefined),
      extensionChecks: { last: () => undefined },
      setups: NO_SETUPS,
    });

    expect(getProduct("product-a")?.runLimits.product).toEqual({
      timeLimitMinutes: null,
      budgetUsd: null,
    });
  });

  describe("the extension repository", () => {
    const extension = { fullName: "acme/blog-kit", githubId: "R_kit" };

    function withExtension(last: ExtensionCheckOutcome | undefined) {
      return createGetProduct({
        repository: {
          findRunLimits: () => undefined,
          findById: () => ({ ...PRODUCT, extension }),
          listRepositoryChecks: () => new Map(),
          listLabeledProducts: () => labeled(null),
        },
        settings: settingsOf(),
        configs: configsOf(undefined),
        extensionChecks: { last: () => last },
        setups: NO_SETUPS,
      })("product-a");
    }

    test("is returned with the product", () => {
      expect(withExtension(undefined)?.extension).toEqual({
        ...extension,
        blocker: null,
      });
    });

    test("is null when the product has none", () => {
      expect(setUp()("product-a")?.extension).toBeNull();
    });

    test("shows that it cannot be synced", () => {
      expect(
        withExtension({ kind: "unsynced", empty: false })?.extension?.blocker,
      ).toEqual({ kind: "unavailable", cause: "sync" });
    });

    test("shows that it has no commit", () => {
      expect(
        withExtension({ kind: "unsynced", empty: true })?.extension?.blocker,
      ).toEqual({ kind: "unavailable", cause: "empty" });
    });

    test("shows why GitHub denied it", () => {
      expect(
        withExtension({ kind: "denied", reason: "owner_outside" })?.extension
          ?.blocker,
      ).toEqual({ kind: "unavailable", cause: "owner_outside" });
    });

    test("shows where its contents are wrong", () => {
      const issues = {
        items: [{ file: "mcp.json", problem: "not_json" as const }],
        omitted: 0,
      };

      expect(
        withExtension({
          kind: "checked",
          fullName: "acme/blog-kit",
          sha: "a".repeat(40),
          verdict: { kind: "invalid", issues },
        })?.extension?.blocker,
      ).toEqual({ kind: "invalid", issues });
    });

    test("shows nothing when its contents are valid", () => {
      expect(
        withExtension({
          kind: "checked",
          fullName: "acme/blog-kit",
          sha: "a".repeat(40),
          verdict: { kind: "valid" },
        })?.extension?.blocker,
      ).toBeNull();
    });

    test("asks the memory by the GitHub id it is linked under", () => {
      const asked: string[] = [];
      createGetProduct({
        repository: {
          findRunLimits: () => undefined,
          findById: () => ({ ...PRODUCT, extension }),
          listRepositoryChecks: () => new Map(),
          listLabeledProducts: () => labeled(null),
        },
        settings: settingsOf(),
        configs: configsOf(undefined),
        extensionChecks: {
          last: (githubId) => {
            asked.push(githubId);
            return undefined;
          },
        },
        setups: NO_SETUPS,
      })("product-a");

      expect(asked).toEqual(["R_kit"]);
    });
  });

  test("tells that the config file is missing when the last read says so", () => {
    const detail = setUp(configsOf({ kind: "missing" }))("product-a");

    expect(detail?.repositories.map((row) => row.configMissing)).toEqual([
      true,
      true,
    ]);
  });

  test.each<[string, RepoConfigRead | undefined]>([
    [
      "present",
      {
        kind: "present",
        config: {
          setup: [],
          checks: [{ name: "test", run: "bun test" }],
          prTemplate: null,
          protectedPaths: [],
          workflowChanges: "hold",
        },
      },
    ],
    ["invalid", { kind: "invalid", issues: { items: [], omitted: 0 } }],
    ["not read", undefined],
  ])(
    "does not tell it is missing when the config file is %s",
    (_case, read) => {
      const detail = setUp(configsOf(read))("product-a");

      expect(detail?.repositories[0]?.configMissing).toBe(false);
    },
  );

  test("shows a config file that does not fit the shape", () => {
    const issues = { items: [{ kind: "json" } as const], omitted: 0 };

    const detail = setUp(configsOf({ kind: "invalid", issues }))("product-a");

    expect(detail?.repositories[0]?.blocker).toEqual({
      kind: "invalid_config",
      issues,
    });
  });

  test("shows the denial of the last check of the repository", () => {
    const detail = setUp(configsOf(undefined), {
      result: "no_push",
      checkedAt: CHECKED_AT,
    })("product-a");

    expect(detail?.repositories[0]?.blocker).toEqual({
      kind: "access",
      reason: "no_push",
      checkedAt: CHECKED_AT,
    });
  });

  test("tells which repository has an unfinished setup item", () => {
    const detail = setUp(
      configsOf({ kind: "missing" }),
      null,
      setupsOf(["acme/blog-api"]),
    )("product-a");

    expect(detail?.repositories.map((row) => row.setupInProgress)).toEqual([
      false,
      true,
    ]);
  });

  test("tells no setup item is in progress for a repository the setups do not list", () => {
    const detail = setUp(configsOf({ kind: "missing" }))("product-a");

    expect(detail?.repositories[0]?.setupInProgress).toBe(false);
  });

  test("does not tell the config file is missing while the repository cannot be used", () => {
    const detail = setUp(configsOf({ kind: "missing" }), {
      result: "archived",
      checkedAt: CHECKED_AT,
    })("product-a");

    expect(detail?.repositories[0]?.configMissing).toBe(false);
  });

  describe("the issue label", () => {
    function detailOf(options: {
      readonly prefix: string | null;
      readonly factoryPrefix?: string;
      readonly others?: readonly LabeledProduct[];
    }) {
      return createGetProduct({
        repository: {
          findRunLimits: () => undefined,
          findById: () => PRODUCT,
          listRepositoryChecks: () => new Map(),
          listLabeledProducts: () => labeled(options.prefix, options.others),
        },
        settings: settingsOf(options.factoryPrefix),
        configs: configsOf(undefined),
        extensionChecks: { last: () => undefined },
        setups: NO_SETUPS,
      })("product-a")?.issueLabel;
    }

    const other: LabeledProduct = {
      id: "product-b",
      name: "ドキュメント",
      issueLabelPrefix: null,
      repositories: [{ fullName: "acme/blog-api", githubId: "R_2" }],
    };

    test("shows the label of the factory for a product that has no prefix", () => {
      expect(detailOf({ prefix: null, factoryPrefix: "team" })).toEqual({
        prefix: null,
        name: "team-agent",
        factoryPrefix: "team",
        shared: [],
      });
    });

    test("shows the label of the product for a product that has a prefix", () => {
      expect(detailOf({ prefix: "blog" })).toEqual({
        prefix: "blog",
        name: "blog-agent",
        factoryPrefix: "afk",
        shared: [],
      });
    });

    test("lists the other products that share a repository under the same label", () => {
      expect(detailOf({ prefix: null, others: [other] })?.shared).toEqual([
        {
          id: "product-b",
          name: "ドキュメント",
          repositories: ["acme/blog-api"],
        },
      ]);
    });

    test("shows no prefix when the product is missing from the labeled list", () => {
      const detail = createGetProduct({
        repository: {
          findRunLimits: () => undefined,
          findById: () => PRODUCT,
          listRepositoryChecks: () => new Map(),
          listLabeledProducts: () => [],
        },
        settings: settingsOf(),
        configs: configsOf(undefined),
        extensionChecks: { last: () => undefined },
        setups: NO_SETUPS,
      })("product-a");

      expect(detail?.issueLabel.prefix).toBeNull();
    });

    test("leaves out a product whose label differs", () => {
      expect(
        detailOf({
          prefix: "blog",
          others: [other],
        })?.shared,
      ).toEqual([]);
    });
  });

  test("does not carry the stored prefix of the product apart from the label", () => {
    expect(setUp()("product-a")).not.toHaveProperty("issueLabelPrefix");
  });

  test("returns undefined for an unknown id", () => {
    expect(setUp()("product-x")).toBeUndefined();
  });
});
