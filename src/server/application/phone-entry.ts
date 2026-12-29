import type { PhoneOwnerStore } from "@/server/application/ports/phone-owner-store";
import type { PhoneStore } from "@/server/application/ports/phone-store";
import type {
  PhoneTunnel,
  PhoneTunnelOwner,
} from "@/server/application/ports/phone-tunnel";

/** デバイスの入口。開くのは、Mac の画面で登録を始めたときと、その後のサーバーの起動のときだけである。 */
export type PhoneEntry = {
  /**
   * 要求を通す相手。要求のたびに読む。
   *
   * @returns 登録を始めたことがなければ null。何も通さない。
   */
  owner(): PhoneTunnelOwner | null;
  /**
   * 持ち主の端末だけがつながることを確かめてから、入口を開く。
   *
   * @returns 開いていれば true。つながらない様子か、待ち受けられなければ false。
   */
  open(): Promise<boolean>;
  /**
   * サーバーの起動のときに、登録したデバイスのために、入口を開き直す。Tailscale がまだ動いていなくても開く。
   *
   * デバイスが1台もなければ、開かない。使うものがないのに、鍵の前の操作だけが届く入口を、開けておかないためである。
   */
  resume(): Promise<void>;
};

type Dependencies = {
  readonly owners: PhoneOwnerStore;
  readonly phones: Pick<PhoneStore, "list">;
  readonly tunnel: PhoneTunnel;
  /** ソケットで待ち受けを始める。待ち受けられなければ投げる。 */
  readonly listen: () => Promise<void>;
  readonly logError: (message: string, error: unknown) => void;
};

/**
 * 2つの持ち主が、同じ名前とログイン名か。
 *
 * @param known 残してある持ち主。まだなければ null。
 * @param now Tailscale が今答えた持ち主。
 */
export function isSameOwner(
  known: PhoneTunnelOwner | null,
  now: PhoneTunnelOwner,
): boolean {
  return known?.host === now.host && known.login === now.login;
}

/**
 * デバイスの入口を作る。
 *
 * 持ち主は、Tailscale の答えから決めて残し、届いた要求からは学ばない。学ぶと、先に届いた相手が、持ち主になれるためである。
 *
 * @param deps 持ち主の保存先、登録したデバイス、Tailscale の様子、待ち受けの始め方。
 * @returns 入口。サーバーに1つだけ作る。
 */
export function createPhoneEntry({
  owners,
  phones,
  tunnel,
  listen,
  logError,
}: Dependencies): PhoneEntry {
  let listening = false;

  const start = async (): Promise<boolean> => {
    if (listening) return true;
    try {
      await listen();
      listening = true;
    } catch (error) {
      logError("Failed to open the entry for phones:", error);
    }
    return listening;
  };

  return {
    owner: () => owners.get(),
    async open() {
      const state = await tunnel.read();
      if (state.kind !== "ready") return false;
      const { host, login } = state;
      if (!isSameOwner(owners.get(), state)) owners.set({ host, login });
      return start();
    },
    async resume() {
      if (owners.get() !== null && phones.list().length > 0) await start();
    },
  };
}
