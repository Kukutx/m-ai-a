-- 1.0.55: whom an organization serves, for the built-in wording. tenants.sector: 'general' (neutral words, the default
-- of a new organization) or 'public' (the wording written for a public administration: its offices, the competent
-- office). Every organization that exists before this release gets 'public', so what its visitors and its team read
-- stays as it was, word for word; a new one gets 'general'. The console's organization settings change it.
-- tenants.sector_chosen_at: when a person chose the sector in the console; null = never, and the organization's first
-- assistant made from a template for one sector (public-services) may set it.
-- Additive: older versions ignore the columns. The default is a constant (no table rewrite); the existing rows are set in
-- this transaction, before the default applies to new ones. An organization created by a 1.0.54 process during the
-- upgrade, or after a rollback to 1.0.54, gets the default, 'general': 1.0.55 serves it the neutral words until the
-- console sets it to public administration.
SET LOCAL lock_timeout = '5s';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS sector text CHECK (sector IN ('general', 'public'));
UPDATE tenants SET sector = 'public' WHERE sector IS NULL;
ALTER TABLE tenants ALTER COLUMN sector SET DEFAULT 'general';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS sector_chosen_at timestamptz;
SET LOCAL lock_timeout = DEFAULT;
