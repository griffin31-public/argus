-- Two roles only: Operators (users and API tokens) become Viewers.
UPDATE `users` SET `role` = 'viewer' WHERE `role` = 'operator';--> statement-breakpoint
UPDATE `api_tokens` SET `role` = 'viewer' WHERE `role` = 'operator';--> statement-breakpoint
-- Microsoft sign-in is gone: those accounts have no password, so disable them and end their sessions.
-- An admin can enable one and reset its password from the Users page.
UPDATE `users` SET `disabled_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), `sessions_revoked_at` = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE `auth_source` = 'entra' AND `disabled_at` IS NULL;--> statement-breakpoint
DROP INDEX `users_entra_oid_unique`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `auth_source`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `entra_oid`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `invited_at`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `recovery_email`;--> statement-breakpoint
ALTER TABLE `users` DROP COLUMN `self_reset_enabled`;