// `bunfig.toml` の `[test]` の `preload` から読み込む入口。すべてのテストの `toMatchObject` を差し替える。

import { installMatchObjectGuard } from "./match-object-guard";

installMatchObjectGuard();
