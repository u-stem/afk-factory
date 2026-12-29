import { pipelineTest } from "@e2e/pipeline/fixtures";

const test = pipelineTest({});
test.describe.configure({ timeout: 35_000 });

test("a loop on purpose is reported", async ({ factory, page }) => {
  await page.goto(factory.url);
  await page.evaluate(() => {
    setTimeout(function stuckOnPurpose() {
      for (;;) performance.now();
    }, 100);
  });
  await page.getByRole("button", { name: "アシスタントに聞く" }).click();
});
