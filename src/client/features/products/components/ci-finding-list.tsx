import { BulletItem, BulletList } from "@/client/components/bullet-list";
import { TextParts } from "@/client/components/text-parts";
import type { CiFinding } from "@/client/features/products/api/products-api";
import { ciFindingItems } from "@/client/features/products/lib/ci-exposure-text";
import type { TextPart } from "@/client/lib/text-parts";

// 文の片を、鍵にする文字にする。
function partsKey(parts: readonly TextPart[]): string {
  return parts.map((part) => part.text).join("\u0000");
}

/**
 * 見つかったものを、1行ずつ並べる。同じ範囲のものが2件以上あれば、1つの見出しの下に入れ子で並べる(`ciFindingItems`)。
 *
 * 項目の頭に黒丸を付ける(`BulletList`)。入れ子の子も同じ形にする。
 */
export function CiFindingList({
  findings,
}: {
  findings: readonly CiFinding[];
}) {
  return (
    <BulletList>
      {/* 同じ見つかったものは並ばず、見出しは範囲ごとに1つなので、文を鍵にする。 */}
      {ciFindingItems(findings).map((item) => (
        <BulletItem key={partsKey(item.parts)}>
          <TextParts parts={item.parts} />
          {item.children.length > 0 && (
            // 子の間は、上の段の項目の間より詰め、見出しとのまとまりを見せる。
            <BulletList nested>
              {item.children.map((child) => (
                <BulletItem key={partsKey(child)}>
                  <TextParts parts={child} />
                </BulletItem>
              ))}
            </BulletList>
          )}
        </BulletItem>
      ))}
    </BulletList>
  );
}
