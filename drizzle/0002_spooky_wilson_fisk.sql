CREATE TABLE `edits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity` text NOT NULL,
	`entityId` text NOT NULL,
	`action` text NOT NULL,
	`before` text,
	`after` text,
	`ip` text NOT NULL,
	`createdAt` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `edits_entity` ON `edits` (`entity`,`entityId`);--> statement-breakpoint
ALTER TABLE `rents` ADD `owner` text;--> statement-breakpoint
ALTER TABLE `rents` ADD `hidden` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `units` ADD `owner` text;--> statement-breakpoint
ALTER TABLE `units` ADD `hidden` integer DEFAULT false NOT NULL;