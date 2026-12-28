/** スマホの入口の相手。`host` は Tailscale がこの Mac に付けた名前、`login` は持ち主のログイン名。 */
export type PhoneTunnelOwner = {
  readonly host: string;
  readonly login: string;
};

/**
 * この Mac と、スマホをつなぐ Tailscale の様子。
 *
 * - `missing`: Tailscale が入っていない
 * - `signed_out`: 入っているが、ログインしていないか、止まっている
 * - `no_owner`: ログインしているが、持ち主が分からない(タグを付けた端末)
 * - `no_https`: HTTPS の証明書を使えない設定である
 * - `not_served`: 使えるが、まだスマホの入口につながっていない
 * - `public`: 入口が、インターネットに公開されている(Funnel)。スマホは登録させない
 * - `shared`: 同じ名前とポートに、ほかのものも載っている。スマホは登録させない
 * - `ready`: 持ち主の端末だけがつながる
 */
export type PhoneTunnelState =
  | {
      readonly kind:
        | "missing"
        | "signed_out"
        | "no_owner"
        | "no_https"
        | "public"
        | "shared";
    }
  | ({ readonly kind: "not_served" | "ready" } & PhoneTunnelOwner);

/** スマホをつなぐ Tailscale の様子を読む。設定は変えない。 */
export interface PhoneTunnel {
  /** 今の様子を読む。投げない。 */
  read(): Promise<PhoneTunnelState>;
}
