CREATE TABLE "chibi_items" (
	"user_id" uuid NOT NULL,
	"item_id" text NOT NULL,
	"price" integer NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chibi_items_user_id_item_id_pk" PRIMARY KEY("user_id","item_id")
);
--> statement-breakpoint
CREATE TABLE "coins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"amount" integer NOT NULL,
	"ref" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "couples" ADD COLUMN "chibi_key" text;--> statement-breakpoint
ALTER TABLE "couples" ADD COLUMN "chibi_first" uuid;--> statement-breakpoint
ALTER TABLE "couples" ADD COLUMN "coin_daily" integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "couples" ADD COLUMN "coin_weekly" integer DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE "couples" ADD COLUMN "coin_event" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "chibi_look" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "chibi_motion" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "chibi_items" ADD CONSTRAINT "chibi_items_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coins" ADD CONSTRAINT "coins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "coins_ref_uq" ON "coins" USING btree ("ref");--> statement-breakpoint
CREATE INDEX "coins_user_idx" ON "coins" USING btree ("user_id");