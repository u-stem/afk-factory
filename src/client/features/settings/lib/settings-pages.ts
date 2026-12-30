/** 目次の、ページのまとまり。まとまりの順と、中のページの順は、目次の並びである。`label` は、まとまりの上に出す見出し。 */
export const SETTINGS_SECTIONS = [
  { label: undefined, views: ["general", "devices"] },
  { label: "ファクトリー", views: ["work", "review", "limits"] },
  { label: "連携", views: ["github", "docker", "mcp"] },
] as const;

/** 設定の画面のページ。 */
export type SettingsView = (typeof SETTINGS_SECTIONS)[number]["views"][number];

/** 設定の画面のページの並び。目次の順である。 */
export const SETTINGS_VIEWS: readonly SettingsView[] =
  SETTINGS_SECTIONS.flatMap<SettingsView>(({ views }) => views);

/** 設定の画面のページの名前。目次と、見出しに使う。 */
export const SETTINGS_LABELS: Readonly<Record<SettingsView, string>> = {
  general: "全般",
  devices: "デバイス",
  work: "作業",
  review: "レビュー",
  limits: "上限",
  github: "GitHub",
  docker: "Docker",
  mcp: "MCP",
};
