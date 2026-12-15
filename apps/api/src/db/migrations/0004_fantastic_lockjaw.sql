CREATE TYPE "public"."donation_purpose" AS ENUM('donation', 'like', 'comment');--> statement-breakpoint
CREATE TYPE "public"."donation_status" AS ENUM('pending', 'confirmed', 'failed');--> statement-breakpoint
CREATE TABLE "donations" (
	"id" serial PRIMARY KEY NOT NULL,
	"post_id" integer NOT NULL,
	"donor_user_id" integer,
	"purpose" "donation_purpose" DEFAULT 'donation' NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"comment_body" text,
	"provider_order_id" varchar(255) NOT NULL,
	"provider_payment_id" varchar(255),
	"status" "donation_status" DEFAULT 'pending' NOT NULL,
	"ledger_entry_id" integer,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"confirmed_at" timestamp,
	CONSTRAINT "donations_provider_order_id_unique" UNIQUE("provider_order_id"),
	CONSTRAINT "donations_provider_payment_id_unique" UNIQUE("provider_payment_id")
);
--> statement-breakpoint
ALTER TABLE "donations" ADD CONSTRAINT "donations_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "donations" ADD CONSTRAINT "donations_donor_user_id_users_id_fk" FOREIGN KEY ("donor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "donations" ADD CONSTRAINT "donations_ledger_entry_id_ledger_entries_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."ledger_entries"("id") ON DELETE no action ON UPDATE no action;