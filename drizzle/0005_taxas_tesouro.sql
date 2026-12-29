ALTER TABLE "prices" ADD COLUMN "taxa_compra" numeric(12, 6);--> statement-breakpoint
ALTER TABLE "prices" ADD COLUMN "taxa_venda" numeric(12, 6);--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "taxa_contratada" numeric(12, 6);