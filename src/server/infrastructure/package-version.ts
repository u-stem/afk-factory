import { join } from "node:path";

import { z } from "zod";

const PackageJson = z.object({ version: z.string() });

/**
 * リポジトリの `package.json` の版を読む。MCP の入口が、`initialize` の答えに載せる。
 *
 * 版の SSOT は `package.json` で、`afktory version` も同じファイルを読む。
 *
 * @param root リポジトリの絶対パス。
 * @returns 版。ファイルを読めないか、版がなければ `unknown`。
 */
export async function readPackageVersion(root: string): Promise<string> {
  try {
    const text = await Bun.file(join(root, "package.json")).text();
    return PackageJson.parse(JSON.parse(text)).version;
  } catch {
    return "unknown";
  }
}
