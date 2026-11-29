CREATE TABLE "login_failure" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"first_at" timestamp DEFAULT now() NOT NULL,
	"locked_until" timestamp
);
