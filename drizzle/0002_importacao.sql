ALTER TABLE "accounts" ADD COLUMN "source_id" text;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD COLUMN "avisos" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_portfolio_id_connector_id_source_id_unique" UNIQUE("portfolio_id","connector_id","source_id");--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_portfolio_id_connector_id_source_id_unique" UNIQUE("portfolio_id","connector_id","source_id");