ALTER TABLE "bill_months" ADD COLUMN "manual_amount" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Compras no crédito em cartão sem dia de fechamento caíam duas faturas à frente; passam para a fatura aberta (mês seguinte à compra).
UPDATE "purchases" p SET "first_month" = to_char(to_date(p."purchase_date", 'YYYY-MM-DD') + interval '1 month', 'YYYY-MM')
FROM "cards" c
WHERE c."id" = p."card_id" AND c."kind" IN ('cartao', 'terceiro') AND c."notify_closing" = false
  AND p."purchase_date" IS NOT NULL
  AND p."first_month" = to_char(to_date(p."purchase_date", 'YYYY-MM-DD') + interval '2 month', 'YYYY-MM');
