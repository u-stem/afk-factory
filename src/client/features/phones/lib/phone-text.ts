import type { PhonesView } from "@/client/features/phones/api/phones-api";

/** 「つながり」の行に出すもの。 */
export type TunnelGuide = {
  /** 今の様子。 */
  readonly state: string;
  /** 次にすること。することがなければ、デバイスで開く URL。 */
  readonly next: string;
  /** 流すコマンド。なければ null。 */
  readonly code: string | null;
  /** 設定を変えるページ。なければ null。 */
  readonly link: { readonly label: string; readonly href: string } | null;
  /** デバイスで開く URL。登録を始められない様子なら null。 */
  readonly url: string | null;
};

const MINUTE_MS = 60_000;

/**
 * 登録の受け付けが閉じるまでの残りを、文にする。
 *
 * 端数は切り上げる。切り捨てると、始めた直後に「あと4分」と出て、短く見えるため。
 *
 * @param remainingMs 残り(ミリ秒)。
 */
export function closesInText(remainingMs: number): string {
  return `あと${Math.max(1, Math.ceil(remainingMs / MINUTE_MS))}分で閉じます`;
}

type Tunnel = PhonesView["tunnel"];

/**
 * Tailscale の様子から、伝える文を決める。次にすることは、いつも1つだけにする。
 *
 * @param tunnel サーバーが答えた様子。
 */
export function tunnelGuide(tunnel: Tunnel): TunnelGuide {
  const url = ["https://", tunnel.host].join("");
  switch (tunnel.kind) {
    case "ready":
      return {
        state: "この Mac の Tailscale につながっています",
        next: url,
        code: null,
        link: null,
        url,
      };
    case "moved":
      return {
        state: "Tailscale のアカウントか、この Mac の名前が変わりました",
        next: "登録したデバイスは、つながりません。「登録を始める」を押すと、今のアカウントと名前に合わせます。",
        code: null,
        link: null,
        url,
      };
    case "not_served":
      return {
        state: "あと1つで使えます",
        next: "ターミナルで、次のコマンドを1回だけ実行してください。Mac のパスワードを聞かれます。",
        code: tunnel.command,
        link: null,
        url: null,
      };
    case "public":
      return {
        state: "Tailscale が、この Mac をインターネットに公開しています",
        next: "公開をやめるまで、デバイスは登録できません。次のコマンドは、Tailscale の Serve と Funnel の設定をすべて消して、公開をやめます。",
        code: tunnel.command,
        link: null,
        url: null,
      };
    case "shared":
      return {
        state: "同じ入口を、ほかのものも使っています",
        next: "デバイスの鍵を守るため、ほかのものを外すか、別のポートに移してください。今の設定は、次のコマンドで見られます。",
        code: tunnel.command,
        link: null,
        url: null,
      };
    case "missing":
      return {
        state: "Tailscale が入っていません",
        next: "ターミナルで、次のコマンドを実行してください。Homebrew で Tailscale を入れて、動かします。",
        code: tunnel.command,
        link: null,
        url: null,
      };
    case "not_running":
      return {
        state: "Tailscale が動いていません",
        next: "ターミナルで、次のコマンドを実行してください。",
        code: tunnel.command,
        link: null,
        url: null,
      };
    case "signed_out":
      return {
        state: "Tailscale にログインしていません",
        next: "ターミナルで、次のコマンドを実行してください。URL が出たら、ブラウザで開いてログインします。",
        code: tunnel.command,
        link: null,
        url: null,
      };
    case "no_owner":
      return {
        state: "この Mac の持ち主が分かりません",
        next: "タグを付けてログインしているためです。次のコマンドでログアウトしてから、あなたのアカウントでログインし直してください。",
        code: tunnel.command,
        link: null,
        url: null,
      };
    case "no_https":
      return {
        state: "Tailscale の HTTPS が切れています",
        next: "管理画面の「DNS」で、MagicDNS と HTTPS の証明書を有効にしてください。",
        code: null,
        link: {
          label: "Tailscale の管理画面を開く",
          href: "https://login.tailscale.com/admin/dns",
        },
        url: null,
      };
  }
}
