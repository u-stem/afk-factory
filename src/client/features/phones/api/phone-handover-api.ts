import { createApiClient } from "@/client/lib/api-client";
import type { PhoneHandoverAppType } from "@/server/presentation/routes/phone-handover";

const handover = createApiClient<PhoneHandoverAppType>({ uncounted: true }).api
  .phone.handover;

/**
 * このデバイスの登録を、この後でホーム画面に足すアプリへ、引き継げるようにする。失敗しても例外は投げない。
 *
 * 引き継げなければ、足したアプリが、もう一度登録を求めるだけである。次に画面を開いたときに、また用意する。
 */
export async function offerHandover(): Promise<void> {
  await handover.$put({ json: {} }).catch(() => undefined);
}
