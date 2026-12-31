import type { ConfinedCommands } from "@/server/infrastructure/confinement/confinement";

/** 囲いを使わないテストに渡すもの。使うと、起動できないコマンドになる。 */
export const NO_CONFINEMENT: ConfinedCommands = {
  wrap: () => ["/nonexistent/sandbox-exec"],
  env: () => ({}),
};
