ALTER TABLE "connectors" ALTER COLUMN "tipo" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."connector_tipo";
--> statement-breakpoint
INSERT INTO connectors (id, tipo) VALUES ('pluggy', 'pluggy') ON CONFLICT DO NOTHING;
