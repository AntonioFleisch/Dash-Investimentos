CREATE TABLE "boxes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"portfolio_id" text NOT NULL,
	"nome" text NOT NULL,
	CONSTRAINT "boxes_portfolio_id_id_unique" UNIQUE("portfolio_id","id"),
	CONSTRAINT "boxes_portfolio_id_nome_unique" UNIQUE("portfolio_id","nome")
);
--> statement-breakpoint
CREATE TABLE "deposit_balances" (
	"deposit_id" uuid NOT NULL,
	"data" date NOT NULL,
	"saldo" numeric(28, 10),
	"estimado" boolean DEFAULT false NOT NULL,
	CONSTRAINT "deposit_balances_deposit_id_data_pk" PRIMARY KEY("deposit_id","data"),
	CONSTRAINT "deposit_balances_saldo" CHECK ("deposit_balances"."saldo" >= 0)
);
--> statement-breakpoint
CREATE TABLE "deposits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"portfolio_id" text NOT NULL,
	"account_id" uuid NOT NULL,
	"asset_id" uuid NOT NULL,
	"box_id" uuid,
	"emissao" date,
	"aplicado" numeric(28, 10),
	CONSTRAINT "deposits_portfolio_id_id_unique" UNIQUE("portfolio_id","id")
);
--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "deposit_id" uuid;--> statement-breakpoint
ALTER TABLE "boxes" ADD CONSTRAINT "boxes_portfolio_id_portfolios_id_fk" FOREIGN KEY ("portfolio_id") REFERENCES "public"."portfolios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposit_balances" ADD CONSTRAINT "deposit_balances_deposit_id_deposits_id_fk" FOREIGN KEY ("deposit_id") REFERENCES "public"."deposits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_portfolio_id_portfolios_id_fk" FOREIGN KEY ("portfolio_id") REFERENCES "public"."portfolios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_portfolio_id_account_id_accounts_portfolio_id_id_fk" FOREIGN KEY ("portfolio_id","account_id") REFERENCES "public"."accounts"("portfolio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_portfolio_id_asset_id_assets_portfolio_id_id_fk" FOREIGN KEY ("portfolio_id","asset_id") REFERENCES "public"."assets"("portfolio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_portfolio_id_box_id_boxes_portfolio_id_id_fk" FOREIGN KEY ("portfolio_id","box_id") REFERENCES "public"."boxes"("portfolio_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_portfolio_id_deposit_id_deposits_portfolio_id_id_fk" FOREIGN KEY ("portfolio_id","deposit_id") REFERENCES "public"."deposits"("portfolio_id","id") ON DELETE no action ON UPDATE no action;