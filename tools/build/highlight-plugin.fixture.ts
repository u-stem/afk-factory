// highlight-plugin.medium.test.ts が包む入り口。差分の部品と同じく、`@git-diff-view/file` から色分けまでを読み込ませる。
import { generateDiffFile } from "@git-diff-view/file";

export const file = generateDiffFile(
  "a.yml",
  "a: 1\n",
  "a.yml",
  "a: 2\n",
  "yaml",
  "yaml",
);
