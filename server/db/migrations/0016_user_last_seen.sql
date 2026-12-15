ALTER TABLE `user` ADD `last_seen_at` integer;--> statement-breakpoint
UPDATE `user` SET `last_seen_at` = (SELECT max(`session`.`updated_at`) FROM `session` WHERE `session`.`user_id` = `user`.`id`);
