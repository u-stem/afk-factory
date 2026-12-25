import { AwayOverlay } from "@/client/features/away/components/away-overlay";
import type { AwayControl } from "@/client/features/away/hooks/use-away";
import { useFactoryNotice } from "@/client/features/factory/hooks/use-factory-notice";
import { withoutInternalErrorSurge } from "@/client/features/factory/lib/factory-status-line";
import type { Factory } from "@/shared/api-types";

/**
 * 離席中の幕を、アプリの枠に置く。
 *
 * 幕の注記は、ファクトリーが止まっていれば、画面の上端の知らせと同じ文を出す(`useFactoryNotice`)。
 * 内部エラーの急増は、何も止まっていないので、出さない。
 * 機能どうしは import できないので、2つの機能をつなぐのは、アプリの枠の役目である。
 * 1分ごとの描き直しが、枠全体に及ばないよう、この部品に閉じる。
 *
 * @param control 離席の状態と操作。
 * @param factory ルートの loader が読んだファクトリーの状態。一度も読めていなければ null。
 */
export function AwayLayer({
  control,
  factory,
}: {
  control: AwayControl;
  factory: Factory | null;
}) {
  const { line } = useFactoryNotice(withoutInternalErrorSurge(factory));
  return <AwayOverlay control={control} stopped={line} />;
}
