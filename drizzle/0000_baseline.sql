CREATE TABLE "recipeservice"."cuisines" (
	"cuisine_id" "smallserial" PRIMARY KEY NOT NULL,
	"cuisine" varchar(100) NOT NULL,
	CONSTRAINT "cuisines_cuisine_unique" UNIQUE("cuisine")
);
--> statement-breakpoint
CREATE TABLE "recipeservice"."ingredients" (
	"ingredient_id" bigserial PRIMARY KEY NOT NULL,
	"ingredient_name" varchar(255) NOT NULL,
	CONSTRAINT "ingredients_ingredient_name_unique" UNIQUE("ingredient_name")
);
--> statement-breakpoint
CREATE TABLE "recipeservice"."tags" (
	"tag_id" bigserial PRIMARY KEY NOT NULL,
	"tag_name" varchar(100) NOT NULL,
	CONSTRAINT "tags_tag_name_unique" UNIQUE("tag_name")
);
--> statement-breakpoint
CREATE TABLE "recipeservice"."units" (
	"unit_id" bigserial PRIMARY KEY NOT NULL,
	"unit_name" varchar(50) NOT NULL,
	"abbreviation" varchar(10),
	CONSTRAINT "units_unit_name_unique" UNIQUE("unit_name")
);
--> statement-breakpoint
CREATE TABLE "recipeservice"."recipes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"recipe_name" varchar(255) NOT NULL,
	"description" text NOT NULL,
	"cuisine_id" smallint NOT NULL,
	"author" varchar(255) NOT NULL,
	"calories" smallint NOT NULL,
	"servings" smallint NOT NULL,
	"cooking_time" smallint NOT NULL,
	"preparation_time" smallint NOT NULL,
	"image_url" varchar(255),
	"source_url" varchar(2048),
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recipeservice"."recipe_ingredients" (
	"recipe_ingredient_id" bigserial PRIMARY KEY NOT NULL,
	"recipe_id" bigint NOT NULL,
	"ingredient_id" bigint NOT NULL,
	"unit_id" bigint,
	"quantity" numeric(8, 2),
	"notes" varchar(255),
	CONSTRAINT "recipe_ingredients_recipe_id_ingredient_id_unit_id_unique" UNIQUE("recipe_id","ingredient_id","unit_id")
);
--> statement-breakpoint
CREATE TABLE "recipeservice"."recipe_tags" (
	"recipe_tag_id" bigserial PRIMARY KEY NOT NULL,
	"recipe_id" bigint NOT NULL,
	"tag_id" bigint NOT NULL,
	CONSTRAINT "recipe_tags_recipe_id_tag_id_unique" UNIQUE("recipe_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "recipeservice"."recipe_instruction_steps" (
	"step_id" bigserial PRIMARY KEY NOT NULL,
	"recipe_id" bigint NOT NULL,
	"step_number" smallint NOT NULL,
	"description" text NOT NULL,
	"image_url" varchar(255),
	"tip" text,
	CONSTRAINT "recipe_instruction_steps_recipe_id_step_number_unique" UNIQUE("recipe_id","step_number")
);
--> statement-breakpoint
ALTER TABLE "recipeservice"."recipes" ADD CONSTRAINT "recipes_cuisine_id_cuisines_cuisine_id_fk" FOREIGN KEY ("cuisine_id") REFERENCES "recipeservice"."cuisines"("cuisine_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipeservice"."recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "recipeservice"."recipes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipeservice"."recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_ingredient_id_ingredients_ingredient_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "recipeservice"."ingredients"("ingredient_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipeservice"."recipe_ingredients" ADD CONSTRAINT "recipe_ingredients_unit_id_units_unit_id_fk" FOREIGN KEY ("unit_id") REFERENCES "recipeservice"."units"("unit_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipeservice"."recipe_tags" ADD CONSTRAINT "recipe_tags_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "recipeservice"."recipes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipeservice"."recipe_tags" ADD CONSTRAINT "recipe_tags_tag_id_tags_tag_id_fk" FOREIGN KEY ("tag_id") REFERENCES "recipeservice"."tags"("tag_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipeservice"."recipe_instruction_steps" ADD CONSTRAINT "recipe_instruction_steps_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "recipeservice"."recipes"("id") ON DELETE cascade ON UPDATE no action;