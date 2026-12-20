CREATE TABLE `drift_baselines` (
	`id` text PRIMARY KEY NOT NULL,
	`pack_id` text NOT NULL,
	`version` integer NOT NULL,
	`resources` text NOT NULL,
	`snapshot_job_id` text,
	`approved_by` text NOT NULL,
	`approved_at` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`pack_id`) REFERENCES `drift_packs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_drift_baselines_pack_version` ON `drift_baselines` (`pack_id`,`version`);--> statement-breakpoint
CREATE TABLE `drift_items` (
	`id` text PRIMARY KEY NOT NULL,
	`pack_id` text NOT NULL,
	`kind` text NOT NULL,
	`resource_type` text NOT NULL,
	`resource_name` text NOT NULL,
	`resource_key` text NOT NULL,
	`diffs` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`label` text DEFAULT 'review' NOT NULL,
	`context` text DEFAULT '{}' NOT NULL,
	`first_seen_at` text NOT NULL,
	`last_seen_at` text NOT NULL,
	`resolved_by` text,
	`resolved_at` text,
	FOREIGN KEY (`pack_id`) REFERENCES `drift_packs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_drift_items_pack_status` ON `drift_items` (`pack_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_drift_items_open` ON `drift_items` (`pack_id`,`resource_key`,`kind`) WHERE status = 'open';--> statement-breakpoint
CREATE TABLE `drift_packs` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`monitor_id` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
