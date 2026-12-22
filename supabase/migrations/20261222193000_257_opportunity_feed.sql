ALTER TABLE private.opportunity_imports ADD COLUMN feed_snapshot jsonb;
ALTER TABLE private.opportunity_history ALTER COLUMN actor_id DROP NOT NULL;
ALTER TABLE private.opportunity_history ADD CONSTRAINT opportunity_history_feed_actor
  CHECK ((actor_id IS NULL) = (action IN ('feed_staged', 'feed_revised')));
ALTER TABLE private.opportunity_history DROP CONSTRAINT opportunity_history_action_check;
ALTER TABLE private.opportunity_history ADD CONSTRAINT opportunity_history_action_check
  CHECK (action IN ('source_created','source_updated','staged','revised','approved','rejected','reopened',
                    'feed_staged','feed_revised'));
