/**
 * `--json-schema` を渡すと、claude が自分で足す内蔵の道具の名前。構造化した答えを出すために呼ぶ。
 *
 * ファクトリーが渡す道具ではない。`system/init` に現れ、実行の出力にも、この名前の呼び出しが残る。
 * 結果(`tool_result`)が続かないことがある。
 * 画面の `TOOL_KINDS` は、層の規則で `server` を読めないので、同じ名前を持つ。食い違わないことは、`src/work-log-tools.small.test.ts` が確かめる。
 */
export const STRUCTURED_OUTPUT_TOOL = "StructuredOutput";

/**
 * ほかの道具の説明を読み込む、claude の内蔵の道具の名前。
 *
 * claude は、MCP の道具を使う前に、これで説明を読み込むことがある。返すのは、起動に渡した道具の説明だけで、ファイルは読まず、何も変えない。
 */
export const TOOL_SEARCH_TOOL = "ToolSearch";
