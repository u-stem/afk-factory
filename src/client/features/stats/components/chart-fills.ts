// 統計の画面の、2つの塗りの色。推移の棒グラフ(`TrendBarShape`)と、内訳の棒(`ShareBarTrack`)が使う。
// 下の部分や、ふつうの行はアクセント色の塗り、上の部分や、控えめな行は灰色にする。
// 灰色は、地の色から 3:1 以上で見分けられる濃さにする(docs/ui/principles.md の「スイッチ」の切の溝と同じ基準)。
// ライトは地が白、ダークは地が黒に近いので、重ねる濃さを替える。
export const ACCENT_FILL = "bg-primary";
export const REST_FILL = "bg-muted-foreground/80 dark:bg-muted-foreground/60";
