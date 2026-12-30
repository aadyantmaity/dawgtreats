ALTER TABLE "orders" ADD COLUMN "used_account_cookie" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "loyalty_flavor_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_loyalty_flavor_id_flavors_id_fk" FOREIGN KEY ("loyalty_flavor_id") REFERENCES "public"."flavors"("id") ON DELETE restrict ON UPDATE no action;