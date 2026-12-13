ALTER TABLE `alerts` ADD `pending_emails` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `suppress_empty_reports`;--> statement-breakpoint
-- Installs already on 0038 may have bound legacy addresses to disabled accounts.
UPDATE alerts SET
  pending_emails = (SELECT json_group_array(DISTINCT lower(trim(u.email))) FROM json_each(alerts.user_ids) j JOIN users u ON u.id=j.value WHERE u.disabled_at IS NOT NULL AND trim(u.email) <> ''),
  user_ids = (SELECT json_group_array(j.value) FROM json_each(alerts.user_ids) j WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.id=j.value AND u.disabled_at IS NOT NULL AND trim(u.email) <> ''))
WHERE EXISTS (SELECT 1 FROM json_each(alerts.user_ids) j JOIN users u ON u.id=j.value WHERE u.disabled_at IS NOT NULL AND trim(u.email) <> '');
