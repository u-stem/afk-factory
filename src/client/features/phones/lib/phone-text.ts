import type { PhonesView } from "@/client/features/phones/api/phones-api";

/** 「つながり」の行に出すもの。 */
export type TunnelGuide = {
  /** 今の様子。 */
  readonly state: string;
  /** 次にすること。つながっていれば、スマホで開く URL。 */
  readonly next: string;
  /** 流すコマンド。なければ null。 */
  readonly code: string | null;
  /** 登録を始められるか。 */
  readonly ready: boolean;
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
  switch (tunnel.kind) {
    case "ready":
      return {
        state: "この Mac の Tailscale につながっています",
        next: `https://${tunnel.host ?? ""}`,
        code: null,
        ready: true,
      };
    case "not_served":
      return {
        state: "あと1つで使えます",
        next: "ターミナルで、次のコマンドを1回だけ実行してください。Mac のパスワードを聞かれます。",
        code: tunnel.serveCommand,
        ready: false,
      };
    case "public":
      return {
        state: "Tailscale が、この Mac をインターネットに公開しています",
        next: "公開をやめるまで、スマホは登録できません。やめるには、次のコマンドを実行してください。",
        code: "sudo tailscale funnel reset",
        ready: false,
      };
    case "missing":
      return {
        state: "Tailscale が入っていません",
        next: "この Mac に Tailscale を入れて、ログインしてください。",
        code: null,
        ready: false,
      };
    case "signed_out":
      return {
        state: "Tailscale にログインしていません",
        next: "この Mac の Tailscale を動かして、ログインしてください。",
        code: null,
        ready: false,
      };
    case "no_owner":
      return {
        state: "この Mac の持ち主が分かりません",
        next: "タグを付けずに、あなたのアカウントで Tailscale にログインし直してください。",
        code: null,
        ready: false,
      };
    case "no_https":
      return {
        state: "Tailscale の HTTPS が切れています",
        next: "Tailscale の管理画面の「DNS」で、HTTPS の証明書を有効にしてください。",
        code: null,
        ready: false,
      };
  }
}
