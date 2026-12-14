CREATE TYPE "public"."org_document_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."org_document_type" AS ENUM('darpan', '12a', '80g', 'csr1', 'other');--> statement-breakpoint
CREATE TABLE "org_documents" (
	"id" serial PRIMARY KEY NOT NULL,
	"organization_id" integer NOT NULL,
	"doc_type" "org_document_type" NOT NULL,
	"doc_number" varchar(64),
	"document_url" text NOT NULL,
	"document_hash" varchar(64) NOT NULL,
	"status" "org_document_status" DEFAULT 'pending' NOT NULL,
	"review_note" text,
	"uploaded_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "org_documents" ADD CONSTRAINT "org_documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;