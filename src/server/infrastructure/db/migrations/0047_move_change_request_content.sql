-- 修正依頼の内容と出どころは、依頼の中身の表(`change_request_entries`)へ移る。
-- 既にある依頼ごとに、画面で打った1行(`screen`、並び順 0)を足す。内容は、そのまま写す。
-- ID は、依頼の ID から決まる。同じ依頼から、いつも同じ ID になる。
-- 出どころは、`human` の1種類だけだったので、`screen` 以外の種別にはならない。
INSERT INTO `change_request_entries` (`id`, `change_request_id`, `position`, `kind`, `body`)
SELECT 'entry-' || `id`, `id`, 0, 'screen', `content`
FROM `change_requests`;
