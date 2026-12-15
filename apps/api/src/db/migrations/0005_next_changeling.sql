CREATE TYPE "public"."payout_status" AS ENUM('pending', 'held', 'released');--> statement-breakpoint
CREATE TABLE "payout_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer,
	"user_id" integer,
	"provider_account_id" varchar(255) NOT NULL,
	"frozen" boolean DEFAULT false NOT NULL,
	"frozen_reason" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "payout_accounts_organization_id_unique" UNIQUE("organization_id"),
	CONSTRAINT "payout_accounts_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "payout_accounts_provider_account_id_unique" UNIQUE("provider_account_id")
);
--> statement-breakpoint
CREATE TABLE "payouts" (
	"id" serial PRIMARY KEY NOT NULL,
	"donation_id" integer NOT NULL,
	"milestone_id" integer NOT NULL,
	"payout_account_id" integer,
	"amount" numeric(14, 2) NOT NULL,
	"status" "payout_status" DEFAULT 'pending' NOT NULL,
	"provider_transfer_id" varchar(255),
	"created_at" timestamp DEFAULT now() NOT NULL,
	"released_at" timestamp,
	CONSTRAINT "payouts_provider_transfer_id_unique" UNIQUE("provider_transfer_id")
);
--> statement-breakpoint
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_donation_id_donations_id_fk" FOREIGN KEY ("donation_id") REFERENCES "public"."donations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_milestone_id_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "public"."milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_payout_account_id_payout_accounts_id_fk" FOREIGN KEY ("payout_account_id") REFERENCES "public"."payout_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Hand-written: a payout account belongs to exactly one organization or one user.
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_one_recipient" CHECK (("organization_id" IS NULL) <> ("user_id" IS NULL));
