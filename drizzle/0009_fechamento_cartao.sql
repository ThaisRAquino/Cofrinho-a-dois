ALTER TABLE "cards" ADD COLUMN "notify_closing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "cards" SET "notify_closing" = true WHERE "kind" IN ('cartao', 'terceiro');