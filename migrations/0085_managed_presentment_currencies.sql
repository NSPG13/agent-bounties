DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'managed_stripe_paid_receipts'::regclass
          AND conname = 'managed_receipt_presentment_currency'
    ) THEN
        ALTER TABLE managed_stripe_paid_receipts
            DROP CONSTRAINT managed_stripe_paid_receipts_currency_check,
            ADD CONSTRAINT managed_receipt_presentment_currency CHECK (currency ~ '^[a-z]{3}$');
    END IF;
END $$;
