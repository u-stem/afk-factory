import { WrappedText } from "@/client/components/wrapped-text";

/**
 * 工程が上限のために終わらなかったか見送ったときの、その上限を変えられる場所。理由の文のすぐ下に置く。
 *
 * 新しい知らせの枠にはせず、理由に添える控えめな1文にする。文がなければ、何も出さない。
 */
export function LimitPlaceNote({ text }: { text: string | undefined }) {
  return text === undefined ? null : (
    <p className="mt-0.5 text-xs/relaxed text-pretty text-muted-foreground">
      <WrappedText text={`${text}。`} />
    </p>
  );
}
