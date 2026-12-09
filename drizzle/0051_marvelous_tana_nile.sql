ALTER TABLE "installed_mod" ADD COLUMN "kind" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "server_change" ADD COLUMN "kind" text DEFAULT '' NOT NULL;