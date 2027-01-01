// ワークフロー(`.github/workflows/ci.yml` の `release`)が動かす入口。
// リリースのタグの名前を決めて、`GITHUB_OUTPUT` に書く。タグとリリースは、ワークフローの次の手順が作る。
import { appendFile } from "node:fs/promises";

import { outputOf, runRelease } from "./run";

try {
  const plan = await runRelease(process.cwd(), process.env);
  console.log(
    plan.tag === null
      ? `No release: nothing that the service uses has changed since ${plan.since}.`
      : `${plan.tag} (${plan.tagged ? "already tagged" : "new"})`,
  );
  const output = process.env["GITHUB_OUTPUT"];
  if (output !== undefined && output !== "") {
    await appendFile(output, outputOf(plan));
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
