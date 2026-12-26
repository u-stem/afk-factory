// 画像の中身を持つ値か。`Read` の結果は、同じ中身を、次の2つの形で持つ(claude 2.1.358 で確かめた)。
// - 会話の画像: `{ type: "base64", media_type: "image/png", data: "…" }`
// - 道具の結果: `{ base64: "…", type: "image/png" }`
function imageDataKey(value: object): "data" | "base64" | undefined {
  const field = (name: string): unknown =>
    Object.getOwnPropertyDescriptor(value, name)?.value;
  const isImage = (type: unknown) =>
    typeof type === "string" && type.startsWith("image/");
  if (field("type") === "base64" && isImage(field("media_type"))) return "data";
  return isImage(field("type")) && typeof field("base64") === "string"
    ? "base64"
    : undefined;
}

function withoutData(_key: string, value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value;
  const key = imageDataKey(value);
  return key === undefined ? value : { ...value, [key]: "" };
}

/**
 * エージェントの出力の1行から、画像の中身(base64)を除く。
 *
 * 作業ログは、末尾の決まった大きさだけを読む。画像の中身を残すと、古い行が見えなくなるため。
 * 画像の形式と大きさは残す。画像を開いたことは、作業ログから分かる。
 *
 * @param line 出力の1行。
 * @returns 除いた行。画像の中身がないか、JSON として読めなければ、渡した行のまま。
 */
export function withoutImageData(line: string): string {
  // 画像のない行まで、読み直さない。
  if (!line.includes("base64") || !line.includes("image/")) return line;
  try {
    const before: unknown = JSON.parse(line);
    return JSON.stringify(before, withoutData);
  } catch {
    return line;
  }
}
