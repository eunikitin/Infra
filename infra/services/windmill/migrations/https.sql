-- Windmill v1.881.1 gives a stored global_settings.base_url precedence over
-- the BASE_URL environment variable. Only migrate this prototype's old URL.
-- Other settings, user accounts and custom instance URLs remain unchanged.
-- Run with psql --set ON_ERROR_STOP=1 after Windmill database migrations.
WITH migrated AS (
    UPDATE global_settings
    SET value = to_jsonb('https://windmill.lan'::text), updated_at = now()
    WHERE name = 'base_url'
      AND value = to_jsonb('http://windmill.lan'::text)
    RETURNING name
), notified AS (
    SELECT pg_notify('notify_global_setting_change', 'base_url')
    FROM migrated
)
SELECT 'Windmill HTTPS base URL: ' || count(*) || ' setting(s) migrated'
FROM notified;
