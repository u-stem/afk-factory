// GraphQL の文書を、呼び名でなく、中身で確かめる。
// 正しい文書の定義は、丸括弧の外の波括弧が閉じるところで区切れる。
// 正しくない文書は、GitHub が全体を断るので、何も動かない。

// 文字列、コメント、名前、そのほかの1文字に分ける。空白とカンマは読み飛ばす。
const TOKEN =
  /"""(?:\\"""|[\s\S])*?"""|"(?:\\.|[^"\\\n\r])*"|#[^\n\r]*|[_A-Za-z]\w*|[^\s,]/g;

// 読むだけの文書の定義が、始まってよい語。`{` は、`query` を省いた形である。
const DEFINITION_STARTS: ReadonlySet<string> = new Set([
  "{",
  "query",
  "fragment",
]);

// 定義の区切りに関わらない、コメントと文字列を除く。閉じていない `"` は、1文字なので残る。
function tokensOf(document: string): readonly string[] {
  return (document.match(TOKEN) ?? []).filter(
    (token) =>
      !token.startsWith("#") && !(token.length > 1 && token.startsWith('"')),
  );
}

/**
 * GraphQL の文書が、読むだけのものかを答える。
 *
 * すべての定義が `query` か `fragment` で、`query` が1つ以上あるものが、読むだけである。
 * 括弧や文字列が閉じていない文書は、読むだけと答えない。
 */
export function isReadDocument(document: string): boolean {
  const tokens = tokensOf(document);
  if (tokens.includes('"')) return false;
  let braces = 0;
  let parentheses = 0;
  let inDefinition = false;
  let queries = 0;
  for (const token of tokens) {
    if (!inDefinition) {
      if (!DEFINITION_STARTS.has(token)) return false;
      inDefinition = true;
      if (token !== "fragment") queries += 1;
    }
    // 変数の既定値の `{` は、丸括弧の中にあるので、数えない。
    if (token === "(") parentheses += 1;
    else if (token === ")") parentheses -= 1;
    else if (parentheses === 0 && token === "{") braces += 1;
    else if (parentheses === 0 && token === "}") {
      braces -= 1;
      inDefinition = braces > 0;
    }
    if (parentheses < 0) return false;
  }
  return !inDefinition && parentheses === 0 && queries > 0;
}
