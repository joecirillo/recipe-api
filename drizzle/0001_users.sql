CREATE TABLE "recipeservice"."users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" varchar(320),
	"display_name" varchar(100),
	"is_admin" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
