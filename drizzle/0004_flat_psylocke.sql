DROP INDEX `units_parcelId_name_unique`;--> statement-breakpoint
ALTER TABLE `units` ADD `room` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `units_parcelId_name_room_unique` ON `units` (`parcelId`,`name`,`room`);