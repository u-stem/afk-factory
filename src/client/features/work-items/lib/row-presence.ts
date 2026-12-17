// 行と区切りが、高さごと出入りする動き。
// 状態が変わった行は、元の区切りで縮んで消え、新しい区切りで伸びて入る。
// 区切りをまたいで `layout` で滑らせないのは、間の区切りの行を飛び越えて動き、並べ替えと見分けがつかないため。
export const HEIGHT_PRESENCE = {
  initial: { height: 0, opacity: 0 },
  animate: { height: "auto", opacity: 1 },
  exit: { height: 0, opacity: 0 },
} as const;
