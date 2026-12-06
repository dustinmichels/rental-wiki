ALTER TABLE `units` ADD `sharedBath` integer;--> statement-breakpoint
ALTER TABLE `units` ADD `sharedKitchen` integer;--> statement-breakpoint
-- Rooms were defined as having a shared bath before this was asked.
UPDATE `units` SET `sharedBath` = 1 WHERE `kind` = 'room';
