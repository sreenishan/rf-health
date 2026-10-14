-- Account disable (Masters -> Users). A disabled login cannot sign in, by
-- password or one-click, and getCurrentUser treats its open sessions as signed
-- out. Every existing login stays enabled.
ALTER TABLE "app_user" ADD COLUMN IF NOT EXISTS "active" boolean DEFAULT true NOT NULL;
