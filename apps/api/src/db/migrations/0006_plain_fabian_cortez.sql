CREATE TYPE "public"."ledger_kind" AS ENUM('donation', 'proof_approved', 'milestone_opened', 'payout', 'refund', 'grant_awarded');--> statement-breakpoint
ALTER TABLE "ledger_entries" ALTER COLUMN "amount" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_entries" ALTER COLUMN "provider_transaction_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "kind" "ledger_kind" DEFAULT 'donation' NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "payload" jsonb DEFAULT '{}'::jsonb NOT NULL;