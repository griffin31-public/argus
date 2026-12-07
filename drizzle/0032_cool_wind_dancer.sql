ALTER TABLE `settings` ADD `protected_principals` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `settings` ADD `protected_mode` text DEFAULT 'report' NOT NULL;