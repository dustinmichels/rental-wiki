DROP INDEX `units_parcelId_name_room_unique`;--> statement-breakpoint
ALTER TABLE `units` ADD `kind` text DEFAULT 'unit' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `units_identity` ON `units` (`parcelId`,`name`,`room`) WHERE NOT (kind = 'room' AND room = '');--> statement-breakpoint
-- Rooms had a label; a whole house had no unit name.
UPDATE `units` SET `kind` = 'room' WHERE `room` != '';--> statement-breakpoint
UPDATE `units` SET `kind` = 'house' WHERE `name` = '' AND `room` = '';
