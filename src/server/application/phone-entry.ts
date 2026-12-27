import type { PhoneOwnerStore } from "@/server/application/ports/phone-owner-store";
import type {
  PhoneTunnel,
  PhoneTunnelOwner,
} from "@/server/application/ports/phone-tunnel";

/** スマホの入口。開くのは、Mac の画面で登録を始めたときと、その後のサーバーの起動のときだけである。 */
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
  /** サーバーの起動のときに、前に開いた入口を開き直す。Tailscale がまだ動いていなくても開く。 */
  resume(): Promise<void>;
};

type Dependencies = {
  readonly owners: PhoneOwnerStore;
  readonly tunnel: PhoneTunnel;
  /** ソケットで待ち受けを始める。待ち受けられなければ投げる。 */
  readonly listen: () => Promise<void>;
  readonly logError: (message: string, error: unknown) => void;
};

/**
 * スマホの入口を作る。
 *
 * 持ち主は、Tailscale の答えから決めて残し、届いた要求からは学ばない。学ぶと、先に届いた相手が、持ち主になれるためである。
 *
 * @param deps 持ち主の保存先、Tailscale の様子、待ち受けの始め方。
 * @returns 入口。サーバーに1つだけ作る。
 */
export function createPhoneEntry({
  owners,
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
      const known = owners.get();
      if (known?.host !== host || known.login !== login) {
        owners.set({ host, login });
      }
      return start();
    },
    async resume() {
      if (owners.get() !== null) await start();
    },
  };
}
