import type { Clock } from "@/server/application/ports/clock";
import type { PhoneStore } from "@/server/application/ports/phone-store";
import {
  PHONE_COLLECT_MS,
  PHONE_REGISTRATION_WINDOW_MS,
  PHONE_REQUEST_LIMIT,
  phoneNameOf,
} from "@/server/domain/phone";

/**
 * デバイスが登録を求めた結果。
 *
 * - `waiting`: 許可を待つ。`number` は画面に出し、`secret` はそのデバイスだけが持つ
 * - `closed`: Mac で登録を始めていないか、受ける長さを過ぎた
 * - `full`: 許可を待つ要求が、上限に達している
 */
type PhoneAsk =
  | {
      readonly kind: "waiting";
      readonly id: string;
      readonly secret: string;
      readonly number: string;
    }
  | { readonly kind: "closed" }
  | { readonly kind: "full" };

/**
 * デバイスが鍵を取りに来た結果。
 *
 * - `ok`: 登録した。鍵を渡すのは、この1回だけである
 * - `waiting`: Mac の許可を待っている
 * - `invalid`: 要求がないか、秘密の値が違うか、断られたか、遅すぎた
 */
type PhoneCollect =
  | { readonly kind: "ok"; readonly key: string }
  | { readonly kind: "waiting" }
  | { readonly kind: "invalid" };

/** Mac の画面に出す、登録の様子。秘密の値は含めない。 */
export type PhoneRegistrationView = {
  /** 受け付けを閉じるまでの残り(ミリ秒)。 */
  readonly remainingMs: number;
  readonly requests: readonly {
    readonly id: string;
    readonly number: string;
    readonly name: string;
  }[];
};

/** デバイスの登録。受け付けの様子はメモリにだけ持ち、サーバーを起こし直すと閉じる。 */
export type PhoneRegistration = {
  /** 受け付けを始める。前の受け付けと、待っていた要求は捨てる。Mac の画面だけが呼ぶ。 */
  start(): void;
  /** 受け付けを終了する。待っていた要求と、許可したがまだ鍵を渡していない要求は捨てる。Mac の画面だけが呼ぶ。 */
  stop(): void;
  /**
   * 今の様子。
   *
   * @returns 受け付けていなければ null。
   */
  view(): PhoneRegistrationView | null;
  /**
   * 1台を許可し、受け付けを閉じる。Mac の画面だけが呼ぶ。
   *
   * @param id 許可する要求の ID。番号では指さない。
   * @returns 待っている要求でなければ false。
   */
  allow(id: string): boolean;
  /**
   * 1台を断る。受け付けは続ける。Mac の画面だけが呼ぶ。
   *
   * @param id 断る要求の ID。
   */
  refuse(id: string): void;
  /**
   * 登録を求める。デバイスが呼ぶ。
   *
   * @param name デバイスの名前。
   */
  ask(name: string): PhoneAsk;
  /**
   * 許可されたかを聞き、許可されていれば鍵を受け取る。デバイスが呼ぶ。
   *
   * @param id `ask` が返した ID。
   * @param secret `ask` が返した秘密の値。
   */
  collect(id: string, secret: string): PhoneCollect;
};

type Dependencies = {
  readonly clock: Clock;
  readonly nextId: () => string;
  /** 推測できない長さの値を作る。秘密の値と鍵に使う。 */
  readonly nextToken: () => string;
  /** 画面に出す番号を、無作為に選ぶ。 */
  readonly nextNumber: () => string;
  /** 鍵を、保存する形にする。 */
  readonly hash: (token: string) => string;
  /** 2つの値が同じかを、かかる時間が値によらない方法で比べる。 */
  readonly matches: (given: string, expected: string) => boolean;
  readonly phones: Pick<PhoneStore, "add">;
};

type Request = {
  readonly id: string;
  readonly secret: string;
  readonly number: string;
  readonly name: string;
};

/**
 * デバイスの登録を作る。
 *
 * 番号は、人が見比べるためだけに使う。鍵は、要求を作った相手だけが持つ秘密の値と引き換えに渡す。
 * 番号で渡すと、番号を当てた別の相手が、許可の直後に先に受け取れるためである。
 *
 * @param deps 時計、値の作り方、保存先。
 * @returns 登録の口。サーバーに1つだけ作る。
 */
export function createPhoneRegistration(deps: Dependencies): PhoneRegistration {
  // `endsAt` は、終わりの時刻(エポックからのミリ秒)。
  let open: { readonly endsAt: number; readonly requests: Request[] } | null =
    null;
  let allowed: { readonly endsAt: number; readonly request: Request } | null =
    null;

  const nowMs = () => deps.clock.now().getTime();

  // 受ける長さを過ぎていれば、閉じてから答える。
  const current = () => {
    if (open !== null && nowMs() >= open.endsAt) open = null;
    return open;
  };

  const freeNumber = (requests: readonly Request[]): string => {
    const number = deps.nextNumber();
    return requests.some((request) => request.number === number)
      ? freeNumber(requests)
      : number;
  };

  const isOf = (request: Request, id: string, secret: string) =>
    request.id === id && deps.matches(secret, request.secret);

  return {
    start() {
      allowed = null;
      open = { endsAt: nowMs() + PHONE_REGISTRATION_WINDOW_MS, requests: [] };
    },
    stop() {
      allowed = null;
      open = null;
    },
    view() {
      const now = current();
      if (now === null) return null;
      return {
        remainingMs: now.endsAt - nowMs(),
        requests: now.requests.map(({ id, number, name }) => ({
          id,
          number,
          name,
        })),
      };
    },
    allow(id) {
      const request = current()?.requests.find((each) => each.id === id);
      if (request === undefined) return false;
      allowed = { endsAt: nowMs() + PHONE_COLLECT_MS, request };
      open = null;
      return true;
    },
    refuse(id) {
      const now = current();
      if (now === null) return;
      open = {
        endsAt: now.endsAt,
        requests: now.requests.filter((request) => request.id !== id),
      };
    },
    ask(name) {
      const now = current();
      if (now === null) return { kind: "closed" };
      if (now.requests.length >= PHONE_REQUEST_LIMIT) return { kind: "full" };
      const request: Request = {
        id: deps.nextId(),
        secret: deps.nextToken(),
        number: freeNumber(now.requests),
        name: phoneNameOf(name),
      };
      now.requests.push(request);
      const { id, secret, number } = request;
      return { kind: "waiting", id, secret, number };
    },
    collect(id, secret) {
      if (current()?.requests.some((each) => isOf(each, id, secret))) {
        return { kind: "waiting" };
      }
      if (
        allowed === null ||
        nowMs() >= allowed.endsAt ||
        !isOf(allowed.request, id, secret)
      ) {
        return { kind: "invalid" };
      }
      const { name } = allowed.request;
      allowed = null;
      const key = deps.nextToken();
      deps.phones.add({
        id,
        name,
        keyHash: deps.hash(key),
        registeredAt: deps.clock.now(),
      });
      return { kind: "ok", key };
    },
  };
}
