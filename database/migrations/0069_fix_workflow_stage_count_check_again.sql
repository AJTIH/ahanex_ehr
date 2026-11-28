-- 0069_fix_workflow_stage_count_check_again.sql
-- Fix to 0068 (found by the integration test): 0068 re-created approval_workflow_stages with the original 0062 CHECK instead of the corrected one
-- from 0065, so a COUNT stage with no required_count passed (NULL >= 1 is unknown and a CHECK passes on unknown). COALESCE makes a missing number fail.
-- No data changes.
-- Tables: approval_workflow_stages (replace one CHECK)

ALTER TABLE approval_workflow_stages DROP CHECK chk_approval_workflow_stages_count;
ALTER TABLE approval_workflow_stages
  ADD CONSTRAINT chk_approval_workflow_stages_count CHECK ((completion_rule = 'COUNT' AND COALESCE(required_count, 0) >= 1) OR (completion_rule <> 'COUNT' AND required_count IS NULL));
