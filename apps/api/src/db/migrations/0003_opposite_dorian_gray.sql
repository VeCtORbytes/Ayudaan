CREATE TYPE "public"."milestone_status" AS ENUM('locked', 'open', 'proof_submitted', 'approved', 'rejected');--> statement-breakpoint
CREATE TABLE "milestones" (
	"id" serial PRIMARY KEY NOT NULL,
	"post_id" integer NOT NULL,
	"seq" integer NOT NULL,
	"title" varchar(255) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"status" "milestone_status" DEFAULT 'locked' NOT NULL,
	"review_note" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Hand-edited: added as nullable, filled in below, then made NOT NULL.
ALTER TABLE "proof_of_use" ADD COLUMN "milestone_id" integer;--> statement-breakpoint
ALTER TABLE "milestones" ADD CONSTRAINT "milestones_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "milestones_post_seq_unique" ON "milestones" USING btree ("post_id","seq");--> statement-breakpoint
ALTER TABLE "proof_of_use" ADD CONSTRAINT "proof_of_use_milestone_id_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "public"."milestones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Hand-written backfill: every existing post gets one milestone for its
-- full amount. It is "proof_submitted" if the post already has proof,
-- "approved" if the post is closed, otherwise "open".
INSERT INTO "milestones" ("post_id", "seq", "title", "amount", "status")
SELECT p."id", 1, 'Full amount', p."requested_amount",
  CASE
    WHEN p."status" = 'closed' THEN 'approved'::milestone_status
    WHEN EXISTS (SELECT 1 FROM "proof_of_use" pr WHERE pr."post_id" = p."id") THEN 'proof_submitted'::milestone_status
    ELSE 'open'::milestone_status
  END
FROM "posts" p;--> statement-breakpoint
UPDATE "proof_of_use" pr SET "milestone_id" = m."id" FROM "milestones" m WHERE m."post_id" = pr."post_id" AND m."seq" = 1;--> statement-breakpoint
ALTER TABLE "proof_of_use" ALTER COLUMN "milestone_id" SET NOT NULL;
