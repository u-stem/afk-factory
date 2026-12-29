import { isSameOwner, type PhoneEntry } from "@/server/application/phone-entry";
import type {
  PhoneRegistration,
  PhoneRegistrationView,
} from "@/server/application/phone-registration";
import type { Phone, PhoneStore } from "@/server/application/ports/phone-store";
import type {
  PhoneTunnel,
  PhoneTunnelOwner,
  PhoneTunnelState,
} from "@/server/application/ports/phone-tunnel";

/**
 * Mac の画面に出す、Tailscale の様子。
 *
 * `moved` は、つながるが、Mac の名前かアカウントが、デバイスを登録したときと違うことを表す。
 * 登録したデバイスは、登録を始め直して合わせるまで、断られる。
 */
type ShownTunnelState =
  PhoneTunnelState | ({ readonly kind: "moved" } & PhoneTunnelOwner);

/** Mac の画面に出す、登録したデバイスと、受け付けの様子。 */
type PhonesView = {
  readonly phones: readonly Phone[];
  /** 受け付けていなければ null。 */
  readonly registration: PhoneRegistrationView | null;
  /** デバイスをつなぐ Tailscale の様子。 */
  readonly tunnel: ShownTunnelState;
};

/** 登録したデバイスの一覧と取り外しと、受け付けの始まり。Mac の画面だけが使う。 */
type ManagePhones = {
  view(): Promise<PhonesView>;
  /**
   * 入口を開き、登録の受け付けを始める。
   *
   * @returns 持ち主の端末だけがつながる様子でなければ、始めずに false。
   */
  start(): Promise<boolean>;
  /**
   * 1台の登録を消す。
   *
   * @param id デバイスの ID。
   * @returns 登録していなければ false。
   */
  remove(id: string): boolean;
};

type Dependencies = {
  readonly phones: Pick<PhoneStore, "list" | "remove">;
  readonly registration: Pick<PhoneRegistration, "view" | "start">;
  readonly entry: Pick<PhoneEntry, "owner" | "open">;
  readonly tunnel: PhoneTunnel;
  /** 消した後に呼ぶ。流れている途中の答えを切るために使う。 */
  readonly onRemoved: (id: string) => void;
};

/**
 * 登録したデバイスの一覧と取り外しと、受け付けの始まりを作る。
 *
 * @param deps 保存先、受け付け、入口、Tailscale の様子、消した後に呼ぶ関数。
 * @returns Mac の画面が使う口。
 */
export function createManagePhones({
  phones,
  registration,
  entry,
  tunnel,
  onRemoved,
}: Dependencies): ManagePhones {
  return {
    async view() {
      const state = await tunnel.read();
      const registered = phones.list();
      const moved =
        state.kind === "ready" &&
        registered.length > 0 &&
        !isSameOwner(entry.owner(), state);
      return {
        phones: registered,
        registration: registration.view(),
        tunnel: moved ? { ...state, kind: "moved" } : state,
      };
    },
    async start() {
      if (!(await entry.open())) return false;
      registration.start();
      return true;
    },
    remove(id) {
      // 先に登録を消す。逆にすると、切った直後の要求が、まだ使える鍵で通る。
      if (!phones.remove(id)) return false;
      onRemoved(id);
      return true;
    },
  };
}

/** Mac の画面が使う、デバイスの操作のまとまり。 */
export type PhoneUseCases = ManagePhones &
  Pick<PhoneRegistration, "stop" | "allow" | "refuse"> & {
    /**
     * Tailscale の様子を次へ進めるために、利用者がターミナルで流すコマンド。
     *
     * @param kind 今の様子。
     * @returns コマンドで進められない様子なら null。
     */
    tunnelCommand(kind: PhoneTunnelState["kind"]): string | null;
  };
