// 読む起動の `PreToolUse` のフック。引数に並べた名前の道具だけを通し、ほかの呼び出しをすべて断る。
// 実行ごとに `ext/` へ写して動かすので、ほかのファイルを import しない。
// 断るときは、JSON ではなく終了コード 2 で返す。claude 2.1.354 は、終了コード 0 で壊れた JSON を受けると、呼び出しを通した。
// 許す道具だと確かめられたときだけ 0 で終える。入力を読めないときも、名前がないときも断る。

const allowed = process.argv.slice(2);

// 呼び出しの道具の名前。道具の入力の中の文字列に騙されないよう、JSON を解いて、最上位の項目だけを読む。
function toolNameOf(input: string): unknown {
  try {
    const call: unknown = JSON.parse(input);
    return typeof call === "object" && call !== null && "tool_name" in call
      ? call.tool_name
      : undefined;
  } catch {
    return undefined;
  }
}

const name = toolNameOf(await Bun.stdin.text());
if (typeof name !== "string" || !allowed.includes(name)) {
  // 標準エラーは、断った理由として、エージェントに届く。
  console.error(
    `This tool cannot be called at this stage. Call only these tools: ${allowed.join(", ")}`,
  );
  process.exit(2);
}
