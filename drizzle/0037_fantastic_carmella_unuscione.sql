PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`report_type` text NOT NULL,
	`params` text DEFAULT '{}' NOT NULL,
	`schedule_type` text NOT NULL,
	`schedule_preset` text,
	`cron_expression` text,
	`recipients` text DEFAULT '[]' NOT NULL,
	`recipient_group_ids` text DEFAULT '[]' NOT NULL,
	`conditional_rules` text DEFAULT '{"mode":"always"}' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`delivery_mode` text DEFAULT 'email' NOT NULL,
	`snoozed_until` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_jobs`("id", "name", "description", "report_type", "params", "schedule_type", "schedule_preset", "cron_expression", "recipients", "recipient_group_ids", "conditional_rules", "tags", "status", "delivery_mode", "snoozed_until", "created_at", "updated_at") SELECT "id", "name", "description", "report_type", "params", "schedule_type", "schedule_preset", "cron_expression", "recipients", "recipient_group_ids", "conditional_rules", "tags", "status", "delivery_mode", "snoozed_until", "created_at", "updated_at" FROM `jobs`;--> statement-breakpoint
DROP TABLE `jobs`;--> statement-breakpoint
ALTER TABLE `__new_jobs` RENAME TO `jobs`;--> statement-breakpoint
DROP TABLE `template_versions`;--> statement-breakpoint
DROP TABLE `templates`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
ALTER TABLE `settings` ADD `organization_logo` text;--> statement-breakpoint
UPDATE `settings` SET `organization_logo` = json_extract(`template_variables`, '$.logo') WHERE json_extract(`template_variables`, '$.logo') LIKE 'data:image/%';--> statement-breakpoint
ALTER TABLE `settings` DROP COLUMN `template_variables`;
