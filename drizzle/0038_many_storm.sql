CREATE TABLE `alerts` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`covers` text DEFAULT '{"all":false,"kinds":[],"ids":{"report":[],"automation":[],"investigation":[]}}' NOT NULL,
	`user_ids` text DEFAULT '[]' NOT NULL,
	`emails` text DEFAULT '[]' NOT NULL,
	`when` text DEFAULT 'found' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alerts_name_unique` ON `alerts` (`name`);--> statement-breakpoint
DROP TABLE `recipient_groups`;--> statement-breakpoint
ALTER TABLE `agents` DROP COLUMN `recipients`;--> statement-breakpoint
ALTER TABLE `agents` DROP COLUMN `recipient_group_ids`;--> statement-breakpoint
ALTER TABLE `agents` DROP COLUMN `notify_on`;--> statement-breakpoint
ALTER TABLE `automation_policies` DROP COLUMN `recipients`;--> statement-breakpoint
ALTER TABLE `automation_policies` DROP COLUMN `recipient_group_ids`;--> statement-breakpoint
ALTER TABLE `automation_policies` DROP COLUMN `notify_on`;--> statement-breakpoint
ALTER TABLE `jobs` DROP COLUMN `recipients`;--> statement-breakpoint
ALTER TABLE `jobs` DROP COLUMN `recipient_group_ids`;--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `global_recipients`;--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `global_recipient_group_ids`;--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `admin_contacts`;