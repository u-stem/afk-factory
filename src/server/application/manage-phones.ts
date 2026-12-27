import type {
  PhoneRegistration,
  PhoneRegistrationView,
} from "@/server/application/phone-registration";
import type { Phone, PhoneStore } from "@/server/application/ports/phone-store";

/** Mac の画面に出す、登録したスマホと、受け付けの様子。 */
type PhonesView = {
  readonly phones: readonly Phone[];
  /** 受け付けていなければ null。 */
  readonly registration: PhoneRegistrationView | null;
};

/** 登録したスマホの一覧と取り外し。Mac の画面だけが使う。 */
type ManagePhones = {
  view(): PhonesView;
  /**
   * 1台の登録を消す。
   *
   * @param id スマホの ID。
   * @returns 登録していなければ false。
   */
  remove(id: string): boolean;
};

type Dependencies = {
  readonly phones: Pick<PhoneStore, "list" | "remove">;
  readonly registration: Pick<PhoneRegistration, "view">;
  /** 消した後に呼ぶ。流れている途中の答えを切るために使う。 */
  readonly onRemoved: (id: string) => void;
};

/**
 * 登録したスマホの一覧と取り外しを作る。
 *
 * @param deps 保存先、受け付けの様子、消した後に呼ぶ関数。
 * @returns Mac の画面が使う口。
 */
export function createManagePhones({
  phones,
  registration,
  onRemoved,
}: Dependencies): ManagePhones {
  return {
    view: () => ({ phones: phones.list(), registration: registration.view() }),
    remove(id) {
      // 先に登録を消す。逆にすると、切った直後の要求が、まだ使える鍵で通る。
      if (!phones.remove(id)) return false;
      onRemoved(id);
      return true;
    },
  };
}

/** Mac の画面が使う、スマホの操作のまとまり。 */
export type PhoneUseCases = ManagePhones &
  Pick<PhoneRegistration, "start" | "stop" | "allow" | "refuse">;
