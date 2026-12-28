/**
 * 登録したスマホの画面に、スマホの入口が断る操作が出ていないことを確かめる。
 *
 * 断るのは、サーバーである(`src/server/presentation/phone-routes.ts`)。ここでは、押してから断られる画面がないことを見る。
 * 決まりの SSOT は docs/ui/phones.md の「登録したスマホの画面」にある。
 */

import type { IsolatedServer } from "@e2e/isolated-server";
import { expect as baseExpect, pipelineTest } from "@e2e/pipeline/fixtures";
import { registerProduct } from "@e2e/pipeline/support";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openRegisteredPhone } from "./phone";

const test = pipelineTest({ showcase: true });
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 120_000 });

const MAC_ONLY = "Mac の画面で開いてください";

function pathOf(factory: IsolatedServer, template: string): string {
  const found = factory.paths.find((each) => each.template === template);
  if (found === undefined) throw new Error(`No sample path ${template}`);
  return found.path;
}

test("no screen on a phone asks the server for what it refuses", async ({
  factory,
  page,
  browser,
}) => {
  const { phone, url, close } = await openRegisteredPhone(
    factory,
    page,
    browser,
  );
  try {
    // 項目の画面と文書は、どれも同じ API だけを読むので、全部は開かない。
    const paths = factory.paths.filter(
      ({ template }) => !/^\/(items|docs)\//.test(template),
    );
    const refused: string[] = [];
    // 早く終えるため、4つのタブで分けて開く。
    const walk = async (tab: number) => {
      const screen = await phone.context().newPage();
      let opened = "";
      screen.on("response", (response) => {
        const { pathname } = new URL(response.url());
        if (!pathname.startsWith("/api/") || response.status() < 400) return;
        refused.push(
          `${opened}: ${response.request().method()} ${pathname} ${response.status()}`,
        );
      });
      for (const { template, path } of paths.filter((_, i) => i % 4 === tab)) {
        opened = template;
        await screen.goto(new URL(path, url).href);
        await expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
        await screen.waitForLoadState("networkidle");
      }
    };
    await Promise.all([0, 1, 2, 3].map(walk));
    expect(refused).toEqual([]);
  } finally {
    await close();
  }
});

test("a phone is not offered what only the Mac may change", async ({
  factory,
  page,
  browser,
}) => {
  const { phone, url, close } = await openRegisteredPhone(
    factory,
    page,
    browser,
  );
  const open = async (path: string, title: string | RegExp) => {
    await phone.goto(new URL(path, url).href);
    await expect(
      phone.getByRole("heading", { level: 1, name: title }),
    ).toBeVisible();
  };
  const main = phone.getByRole("main");
  try {
    await test.step("the menu and the command palette", async () => {
      await phone.getByRole("button", { name: "メニュー" }).click();
      const menu = phone.getByRole("dialog");
      await expect(menu.getByRole("link", { name: "設定" })).toBeVisible();
      await expect(
        menu.getByRole("button", { name: "プロダクトを追加" }),
      ).toHaveCount(0);
      await phone.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);

      await phone.keyboard.press("Control+k");
      const palette = phone.getByRole("dialog");
      await expect(
        palette.getByRole("option", { name: "項目を追加" }),
      ).toBeVisible();
      await expect(
        palette.getByRole("option", { name: /自動進行/ }),
      ).toBeVisible();
      await expect(
        palette.getByRole("option", {
          name: /プロダクトを追加|Issue からの追加|PR のレビュー|スリープ|通知/,
        }),
      ).toHaveCount(0);
      await phone.keyboard.press("Escape");
    });

    await test.step("the settings keep only what belongs to this phone", async () => {
      await open("/settings", "設定");
      await expect(main.getByText("アクセント色")).toBeVisible();
      await expect(
        phone.getByRole("navigation", { name: "設定のページ" }),
      ).toHaveCount(0);
      await expect(main.getByText(/ほかの設定を変えられるのは/)).toBeVisible();
      await expect(main.getByText("データの場所")).toHaveCount(0);
      for (const name of ["agent", "github", "notifications", "mcp", "phones"])
        await open(`/settings/${name}`, MAC_ONLY);
    });

    await test.step("a product has no way to its settings", async () => {
      const product =
        factory.paths.find(({ template }) =>
          /^\/products\/:[^/]+$/.test(template),
        )?.path ?? "";
      await open(product, /.+/);
      await expect(
        phone.getByRole("link", { name: "プロダクトの設定" }),
      ).toHaveCount(0);
      await open(`${product}/settings`, MAC_ONLY);
    });

    await test.step("an item that waits for a setting says to fix it on the Mac", async () => {
      const title = "リポジトリのないプロダクトの項目";
      const api = apiOf(factory.url);
      const productId = await registerProduct(factory.url, "倉庫", []);
      await expectStatus(
        api["work-items"].$post({
          json: {
            title,
            kind: "feature",
            description: "在庫を数える",
            productId,
            repository: null,
          },
        }),
        201,
        "POST work-items",
      );
      await open("/", "作業項目");
      const row = main.getByRole("listitem").filter({ hasText: title });
      await expect(row.getByText("Mac で直す")).toBeVisible();
      await expect(row.getByRole("link")).toHaveCount(1);
      await row.getByRole("link").click();
      await expect(
        main.getByText("Mac の画面で、プロダクトの設定を開いてください。"),
      ).toBeVisible();
      await expect(
        main.getByRole("link", { name: "プロダクトの設定を開く" }),
      ).toHaveCount(0);
    });

    await test.step("the scheduled checks can only be read", async () => {
      await open("/scheduled-checks", "定期の確認");
      await expect(main.getByText(/Mac の画面だけです/)).toBeVisible();
      // 行を全部開いても、開け閉めのほかに、押すものがない。
      const closed = main.locator('button[aria-expanded="false"]');
      await expect(closed.first()).toBeVisible();
      while ((await closed.count()) > 0) await closed.first().click();
      await expect(main.locator("button:not([aria-expanded])")).toHaveCount(0);
    });

    await test.step("a change of the CI is approved on the Mac", async () => {
      await open(pathOf(factory, "/items/:ci-files/runs"), /.+/);
      await expect(
        main.getByText(/承認は、Mac の画面で行ってください/),
      ).toBeVisible();
      await expect(
        main.getByRole("button", { name: "承認して進める" }),
      ).toHaveCount(0);
    });
  } finally {
    await close();
  }
});
