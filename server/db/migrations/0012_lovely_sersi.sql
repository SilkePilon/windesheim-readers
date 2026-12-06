ALTER TABLE `dpd_result` ADD `missed` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `dpd_result` SET `missed` = 1 WHERE (`user_id`, `km`) IN (SELECT `user_id`, `km` FROM `dpd_result` WHERE `subject` = '__total__' GROUP BY `user_id`, `km` HAVING MAX(`correct`) = 0);
