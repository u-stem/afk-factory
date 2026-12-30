/**
 * 登録したデバイスの画面に、デバイスの入口が断る操作が出ていないことを確かめる。
 *
 * 断るのは、サーバーである(`src/server/presentation/phone-routes.ts`)。ここでは、押してから断られる画面がないことを見る。
 * 決まりの SSOT は docs/ui/devices.md の「登録したデバイスの画面」にある。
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
    // タスクの画面と文書は、どれも同じ API だけを読むので、全部は開かない。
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
      await open("/menu", "メニュー");
      await expect(main.getByRole("link", { name: "設定" })).toBeVisible();
      await expect(
        main.getByRole("button", { name: "プロダクトを追加" }),
      ).toHaveCount(0);

      await phone.keyboard.press("Control+k");
      const palette = phone.getByRole("dialog");
      await expect(
        palette.getByRole("option", { name: "タスクを追加" }),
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
      // 閉じた一覧は、履歴に足した項目を、1つ戻って片づける。戻り終わる前に画面を開くと、その読み込みが取り消される。
      await expect
        .poll(() => phone.evaluate(() => history.state?.surfaceDepth ?? 0))
        .toBe(0);
    });

    await test.step("the settings keep only what belongs to this phone", async () => {
      await open("/settings", "設定");
      await expect(main.getByText("アクセント色")).toBeVisible();
      await expect(
        phone.getByRole("navigation", { name: "設定のページ" }),
      ).toHaveCount(0);
      await expect(main.getByText(/ほかの設定を変えられるのは/)).toBeVisible();
      await expect(main.getByText(/更新/)).toHaveCount(0);
      for (const name of [
        "devices",
        "work",
        "review",
        "limits",
        "github",
        "mcp",
      ])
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
      await phone.keyboard.press("Control+k");
      const palette = phone.getByRole("dialog");
      await expect(
        palette.getByRole("option", { name: "タスクを追加" }),
      ).toBeVisible();
      await expect(
        palette.getByRole("option", { name: /名前を変更|プロダクトを削除/ }),
      ).toHaveCount(0);
      await open(`${product}/settings`, MAC_ONLY);
    });

    await test.step("an item that waits for a setting says to fix it on the Mac", async () => {
      const title = "リポジトリのないプロダクトのタスク";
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
      await open("/", "タスク");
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
      await open("/scheduled-checks", "点検");
      // 畳んだ区切りも開くと、開け閉めのほかに押すものがない。
      const closed = main.locator('button[aria-expanded="false"]');
      await expect(closed.first()).toBeVisible();
      while ((await closed.count()) > 0) await closed.first().click();
      await expect(main.locator("button:not([aria-expanded])")).toHaveCount(0);

      // 設定の画面はデバイスにないので、読み取れないリポジトリの行は押せない。
      await expect(main.getByText("Mac で直す")).toBeVisible();
      await expect(main.locator('a[href*="/settings"]')).toHaveCount(0);

      // どの点検の詳細にも押すものがなく、変更する場所を伝える。
      const checks = main.locator('a[href^="/scheduled-checks/"]');
      await expect(checks.first()).toBeVisible();
      const paths = await checks.evaluateAll((links) =>
        links.map((link) => link.getAttribute("href") ?? ""),
      );
      for (const path of paths) {
        await open(path, /.+/);
        await expect(main.getByText(/Mac の画面だけです/)).toBeVisible();
        await expect(main.getByRole("button")).toHaveCount(0);
      }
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

// 起こしにくい状態は、サーバーの答えを差し替えて作る。
test("what a phone is told has no link to the settings", async ({
  factory,
  page,
  browser,
}) => {
  const api = apiOf(factory.url);
  const state = await (
    await expectStatus(api.factory.$get(), 200, "GET factory")
  ).json();
  const away = await (
    await expectStatus(api.away.last.$get(), 200, "GET away/last")
  ).json();
  if (away === null) throw new Error("The sample has no last away");
  const { phone, url, close } = await openRegisteredPhone(
    factory,
    page,
    browser,
  );
  try {
    await phone.route("**/api/factory", (route) =>
      route.fulfill({
        json: { ...state, login: { loggedIn: false, expiresAt: null } },
      }),
    );
    await phone.route("**/api/away/last", (route) =>
      route.fulfill({
        json: {
          ...away,
          notices: [{ kind: "update", from: "v0.1.0", to: "v0.2.0" }],
        },
      }),
    );
    await phone.route("**/api/assistant/questions", (route) =>
      route.fulfill({
        status: 409,
        json: { error: "Conflict", reason: "not_logged_in" },
      }),
    );
    await phone.goto(new URL("/welcome-back", url).href);
    await expect(phone.getByText("ファクトリーを更新しました")).toBeVisible();
    await expect(phone.getByRole("status").first()).toContainText("ログイン");
    await phone.getByRole("button", { name: "聞く" }).click();
    await phone.getByRole("textbox", { name: "質問" }).fill("動いている?");
    await phone.keyboard.press("Enter");
    await expect(phone.getByRole("log", { name: "会話" })).toContainText(
      "ログインしていないので、答えられません",
    );
    await expect(phone.locator('a[href^="/settings"]')).toHaveCount(0);
  } finally {
    await close();
  }
});
