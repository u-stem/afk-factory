// Markdown のファイルを、`with { type: "text" }` で文字列として読む import の型。
// TypeScript 7.1 からは、`@types/bun` が `type` の属性から型を付ける。上げたときに、この宣言を外せるかを確かめる。
declare module "*.md" {
  const text: string;
  export default text;
}
