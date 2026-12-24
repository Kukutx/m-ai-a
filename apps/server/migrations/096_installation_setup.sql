-- 1.0.55: a new installation's first run asks its language and the organization's name, once (instance_settings
-- 'installation': { language, setUp }). An installation that already has an organization counts as set up, so its
-- console asks nothing. Additive: a rollback ignores the row, and the installation's language is DEFAULT_LANGUAGE again.
INSERT INTO instance_settings (key, value)
SELECT 'installation', '{"setUp": true}'::jsonb
WHERE EXISTS (SELECT 1 FROM tenants)
ON CONFLICT (key) DO NOTHING;
