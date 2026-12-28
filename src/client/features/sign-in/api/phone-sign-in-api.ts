import {
  askFailure,
  collectOutcome,
} from "@/client/features/sign-in/lib/phone-sign-in";
import { createApiClient } from "@/client/lib/api-client";
import type { PhoneHandoverAppType } from "@/server/presentation/routes/phone-handover";
import type { PhoneSignInAppType } from "@/server/presentation/routes/phone-sign-in";

const phone = createApiClient<PhoneSignInAppType>().api.phone;
const handover = createApiClient<PhoneHandoverAppType>().api.phone.handover;

/** Mac の許可を待っている要求。`secret` は、この画面の中だけで持つ。 */
export type PhoneRequest = {
  readonly id: string;
  readonly secret: string;
  readonly number: string;
};

/**
 * ホーム画面に足す前に Safari で済ませた登録を、引き継ぐ。失敗しても例外は投げない。
 *
 * @returns 引き継いだ鍵。引き継ぐものがなければ null。
 */
export async function takeOverKey(): Promise<string | null> {
  const response = await handover.$post({ json: {} }).catch(() => undefined);
  if (response?.status !== 200) return null;
  return response.json().then(
    (body) => body.key,
    () => null,
  );
}

/**
 * 登録を求める。失敗しても例外は投げない。
 *
 * @param name Mac の画面に出す、この端末の名前。
 * @returns 待っている要求。もらえなければ、その理由。
 */
export async function askForRegistration(
  name: string,
): Promise<PhoneRequest | ReturnType<typeof askFailure>> {
  const response = await phone.requests
    .$post({ json: { name } })
    .catch(() => undefined);
  if (response?.status === 201) {
    return response.json().catch(() => "unreachable" as const);
  }
  const reason =
    response?.status === 409
      ? await response.json().then(
          (body) => body.error,
          () => undefined,
        )
      : undefined;
  return askFailure(response?.status, reason);
}

/**
 * 許可されたかを聞く。失敗しても例外は投げない。
 *
 * @param request `askForRegistration` が返した要求。
 */
export async function collectKey({
  id,
  secret,
}: PhoneRequest): Promise<ReturnType<typeof collectOutcome>> {
  const response = await phone.key
    .$post({ json: { id, secret } })
    .catch(() => undefined);
  const key =
    response?.status === 200
      ? await response.json().then(
          (body) => body.key,
          () => undefined,
        )
      : undefined;
  return collectOutcome(response?.status, key);
}
