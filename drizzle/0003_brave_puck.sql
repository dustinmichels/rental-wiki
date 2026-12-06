ALTER TABLE `rents` RENAME COLUMN "month" TO "date";--> statement-breakpoint
DROP INDEX `rents_unitId_month_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `rents_unitId_date_unique` ON `rents` (`unitId`,`date`);--> statement-breakpoint
-- Rents were stored by month ("YYYY-MM"); they start on the 1st.
UPDATE `rents` SET `date` = `date` || '-01' WHERE length(`date`) = 7;