-- 扱いの `accepted` をなくす。タスクを足したかは、結んだタスクで見分ける。
-- 結んだタスクのない提案は、人が「対応する」と決めて、まだタスクにしていないものなので、ほかの提案と同じに数える。
UPDATE `audit_proposals` SET `treatment` = 'open' WHERE `treatment` = 'accepted';
