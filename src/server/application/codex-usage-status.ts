import type { CodexUsage } from "@/server/application/ports/codex-usage";
import type { FactorySettingsRepository } from "@/server/application/ports/factory-settings-repository";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import { choosesCodex } from "@/server/domain/launch-purpose";

/**
 * 設定が codex のモデルを選んでいる間だけ、codex の利用の枠も返す `FactoryStatus` を作る。
 *
 * 着手の確かめ、画面、CLI は、claude と codex の枠を同じ並びから読み、同じ設定の値で控える。
 * 足すのは枠だけである。codex が上限に達しても、上限の状態(`RateLimitInfo.status`)は claude のもののままで、動いている作業は止めない。
 * 使い切った codex の枠は、使用率が 1 なので、解けるまで新しい着手を控える。
 *
 * @param status claude の状態。
 * @param codexUsage codex が最後に知らせた枠。
 * @param settings モデルを選ぶ設定の保存先。読むたびに、今の設定で決める。
 */
export function createCodexUsageStatus(
  status: FactoryStatus,
  codexUsage: Pick<CodexUsage, "last">,
  settings: Pick<FactorySettingsRepository, "get">,
): FactoryStatus {
  return {
    login: (timeoutMs) => status.login(timeoutMs),
    loginCommand: () => status.loginCommand(),
    lastRateLimit() {
      const claude = status.lastRateLimit();
      const codex = codexUsage.last();
      if (codex === null || !choosesCodex(settings.get())) return claude;
      if (claude === null) {
        return {
          info: {
            status: "allowed",
            resetsAt: null,
            limitType: null,
            observedAt: codex.recordedAt,
            windows: codex.windows,
          },
          recordedAt: codex.recordedAt,
        };
      }
      return {
        ...claude,
        info: {
          ...claude.info,
          windows: [...claude.info.windows, ...codex.windows],
        },
      };
    },
    recordRateLimit: (info) => {
      status.recordRateLimit(info);
    },
  };
}
