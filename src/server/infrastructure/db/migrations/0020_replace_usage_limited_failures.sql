UPDATE `runs` SET `failure_kind` = 'agent_error' WHERE `failure_kind` = 'usage_limited';
