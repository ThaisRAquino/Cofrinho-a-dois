ALTER TABLE "events" ADD COLUMN "remind" integer DEFAULT 60;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "quiet_from" integer DEFAULT 22 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "quiet_to" integer DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "morning_hour" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "morning_by" text DEFAULT 'celular' NOT NULL;