-- 0065_fix_approval_stage_count_check.sql
-- Fix to 0062 (found by the integration test): the check "a COUNT stage needs required_count >= 1" let NULL through, because
-- NULL >= 1 is unknown and a CHECK passes on unknown. COALESCE makes a missing number fail. No data changes.
-- Tables: approval_workflow_stages (replace one CHECK)

ALTER TABLE approval_workflow_stages DROP CHECK chk_approval_workflow_stages_count;
ALTER TABLE approval_workflow_stages
  ADD CONSTRAINT chk_approval_workflow_stages_count CHECK ((completion_rule = 'COUNT' AND COALESCE(required_count, 0) >= 1) OR (completion_rule <> 'COUNT' AND required_count IS NULL));
