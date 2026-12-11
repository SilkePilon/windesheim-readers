CREATE TABLE `discord_daily` (
	`guild_id` text NOT NULL,
	`day` text NOT NULL,
	`channel_id` text NOT NULL,
	`message_id` text,
	`question_id` text NOT NULL,
	`closed` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`guild_id`, `day`),
	FOREIGN KEY (`question_id`) REFERENCES `question`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `discord_daily_answer` (
	`guild_id` text NOT NULL,
	`day` text NOT NULL,
	`discord_user_id` text NOT NULL,
	`correct` integer NOT NULL,
	`at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`guild_id`, `day`, `discord_user_id`)
);
--> statement-breakpoint
CREATE TABLE `discord_event` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`guild_id` text,
	`discord_user_id` text,
	`kind` text NOT NULL,
	`detail` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `discord_event_created_idx` ON `discord_event` (`created_at`);--> statement-breakpoint
CREATE INDEX `discord_event_guild_idx` ON `discord_event` (`guild_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `discord_guild` (
	`guild_id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`icon` text,
	`active` integer DEFAULT true NOT NULL,
	`settings` text DEFAULT '{}' NOT NULL,
	`joined_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `discord_link` (
	`discord_user_id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`discord_name` text NOT NULL,
	`linked_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `discord_link_user_id_unique` ON `discord_link` (`user_id`);--> statement-breakpoint
CREATE TABLE `discord_link_code` (
	`code` text PRIMARY KEY NOT NULL,
	`discord_user_id` text NOT NULL,
	`discord_name` text NOT NULL,
	`expires_at` integer NOT NULL
);
