ALTER TABLE `user` ADD `last_seen_at` integer;--> statement-breakpoint
UPDATE `user` SET `last_seen_at` = `latest`.`at`
FROM (SELECT `user_id`, max(`updated_at`) AS `at` FROM `session` GROUP BY `user_id`) AS `latest`
WHERE `latest`.`user_id` = `user`.`id`;
