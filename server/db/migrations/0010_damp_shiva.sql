CREATE TABLE `dpd_result` (
	`user_id` text NOT NULL,
	`km` integer NOT NULL,
	`subject` text NOT NULL,
	`activity` text NOT NULL,
	`correct` integer NOT NULL,
	`total` integer NOT NULL,
	`fetched_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`user_id`, `km`, `subject`, `activity`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `kennismeting` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`date` integer NOT NULL,
	`dpd_number` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `kennismeting_reader` (
	`km_id` text NOT NULL,
	`reader_id` text NOT NULL,
	`questions` integer DEFAULT 20 NOT NULL,
	`position` integer NOT NULL,
	`dpd_subject` text NOT NULL,
	PRIMARY KEY(`km_id`, `reader_id`),
	FOREIGN KEY (`km_id`) REFERENCES `kennismeting`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`reader_id`) REFERENCES `reader`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `km_day` (
	`user_id` text NOT NULL,
	`day` text NOT NULL,
	`answered` integer DEFAULT 0 NOT NULL,
	`correct` integer DEFAULT 0 NOT NULL,
	`xp` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`user_id`, `day`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `reader_summary` (
	`reader_id` text PRIMARY KEY NOT NULL,
	`status` text DEFAULT 'generating' NOT NULL,
	`error` text,
	`markdown` text,
	`generated_at` integer,
	`provider` text,
	`model` text,
	`source_snapshot` text,
	FOREIGN KEY (`reader_id`) REFERENCES `reader`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `card_review` ADD `last_rating` integer;--> statement-breakpoint
ALTER TABLE `question` ADD `activity` text;--> statement-breakpoint
ALTER TABLE `user` ADD `dpd_email` text;