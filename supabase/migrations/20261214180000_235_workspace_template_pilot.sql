-- Opt in only after selecting the pilot groups. Replays preserve the rollout.
INSERT INTO public.feature_flags (key, name, description, enabled, rollout_pct, applies_to, conditions)
VALUES ('workspace_templates', 'Workspace templates', 'Club and savings group terminology and suggested modules',
        false, 100, 'group', '{"group_ids":[]}'::jsonb)
ON CONFLICT (key) DO NOTHING;
