ALTER TABLE public.pix_orders
  ADD COLUMN IF NOT EXISTS manual_confirmed_by text,
  ADD COLUMN IF NOT EXISTS manual_confirmation_message_id text,
  ADD COLUMN IF NOT EXISTS manual_confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivery_claimed_at timestamptz,
  ADD COLUMN IF NOT EXISTS ebook_sent_at timestamptz;
