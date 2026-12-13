CREATE TABLE `mail_sends` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text DEFAULT 'other' NOT NULL,
	`execution_id` text,
	`sender` text NOT NULL,
	`recipients` text NOT NULL,
	`subject` text NOT NULL,
	`client_request_id` text,
	`graph_request_id` text,
	`graph_status` integer,
	`app_id` text,
	`auth_mode` text,
	`status` text DEFAULT 'accepted' NOT NULL,
	`bounced_at` text,
	`bounce_recipient` text,
	`bounce_code` text,
	`bounce_diagnostic` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`execution_id`) REFERENCES `executions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_mail_sends_created` ON `mail_sends` (`created_at`);--> statement-breakpoint
CREATE INDEX `idx_mail_sends_execution` ON `mail_sends` (`execution_id`);