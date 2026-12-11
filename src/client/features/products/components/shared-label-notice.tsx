import { InfoIcon } from "lucide-react";
import { useState } from "react";

import { BelowFieldReveal } from "@/client/components/form-feedback";
import { TextParts } from "@/client/components/text-parts";
import { partsKey, type TextPart } from "@/client/lib/text-parts";

/**
 * 設定の画面の「Issue と PR のラベル」の節で、同じラベルを分け合うプロダクトがあることを、欄の下に知らせる。
 *
 * 保存を止めない知らせである。注意は色で示さず、アイコンと文で伝える(docs/ui/principles.md の「色」)。
 * 出入りは、高さごと動かす(`BelowFieldReveal`)。画面を開いたときは、動かさない。
 * 消える動きの間も、前の文を出し続ける。文が先に消えて、空の箱が畳まれると、ちらつくため。
 * `parts` が undefined のときは、場所を取らない。
 * `id` は、欄の説明として結ぶために使う。
 */
export function SharedLabelNotice({
  id,
  parts,
}: {
  id: string;
  parts: readonly TextPart[] | undefined;
}) {
  const [kept, setKept] = useState(parts);
  // 文が変わったら、描画の中で合わせる。エフェクトで合わせると、古い文が一度描かれるため。
  if (
    parts !== undefined &&
    (kept === undefined || partsKey(parts) !== partsKey(kept))
  ) {
    setKept(parts);
  }

  return (
    <BelowFieldReveal show={parts !== undefined}>
      <div
        id={id}
        className="flex items-start gap-2 pt-2 text-[13px] leading-5 text-pretty text-muted-foreground"
      >
        <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p className="min-w-0">
          {kept !== undefined && <TextParts parts={kept} />}
        </p>
      </div>
    </BelowFieldReveal>
  );
}
