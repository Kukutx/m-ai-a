-- 1.0.55: whom an organization serves, for the built-in wording. tenants.sector: 'general' (neutral words, the default
-- of a new organization) or 'public' (the wording written for a public administration: its offices, the competent
-- office). Every organization that exists before this release gets 'public', so what its visitors and its team read
-- stays as it was, word for word; a new one gets 'general'. The console's organization settings change it.
-- Additive: older versions ignore the column. The default is a constant (no table rewrite); the existing rows are set in
-- this transaction, before the default applies to new ones. A rollback loses only the choice made in the console.
SET LOCAL lock_timeout = '5s';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS sector text CHECK (sector IN ('general', 'public'));
UPDATE tenants SET sector = 'public' WHERE sector IS NULL;
ALTER TABLE tenants ALTER COLUMN sector SET DEFAULT 'general';
SET LOCAL lock_timeout = DEFAULT;
