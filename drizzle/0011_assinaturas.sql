CREATE TABLE "subscription_months" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subscription_id" uuid NOT NULL,
	"month" text NOT NULL,
	"amount_cents" integer,
	"skipped" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"couple_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"amount_cents" integer NOT NULL,
	"charge_day" integer NOT NULL,
	"payment_method" text DEFAULT 'credito' NOT NULL,
	"card_id" uuid,
	"category" text DEFAULT 'assinaturas' NOT NULL,
	"shared" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'ativa' NOT NULL,
	"start_month" text NOT NULL,
	"end_month" text,
	"paused_from" text,
	"remind_days_before" integer DEFAULT 2 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "subscription_months" ADD CONSTRAINT "subscription_months_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_couple_id_couples_id_fk" FOREIGN KEY ("couple_id") REFERENCES "public"."couples"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_months_uq" ON "subscription_months" USING btree ("subscription_id","month");--> statement-breakpoint
CREATE INDEX "subscriptions_couple_idx" ON "subscriptions" USING btree ("couple_id");