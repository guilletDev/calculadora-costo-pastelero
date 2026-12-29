-- ============================================================
-- COSTO REPOSTERO — Migracion 018: Aceptacion de Terminos
-- Agrega terms_accepted_at y terms_version a public.profiles.
-- Backfill idempotente de perfiles existentes con created_at/legacy.
-- Actualiza handle_new_user() para guardar la aceptacion al registrarse.
-- No modifica el trigger on_auth_user_created ni los permisos (ACL).
-- ============================================================

-- 1. Columnas de aceptacion
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS terms_version text;

COMMENT ON COLUMN public.profiles.terms_accepted_at IS
  'Momento en que el usuario acepto los Terminos y Condiciones.';
COMMENT ON COLUMN public.profiles.terms_version IS
  'Version de los Terminos aceptada (ej: 2026-09, legacy).';

-- 2. Backfill idempotente de perfiles existentes.
-- Se desactiva set_profiles_updated_at para no pisar el updated_at historico.
-- Si la migracion falla, la transaccion revierte el estado del trigger.
ALTER TABLE public.profiles DISABLE TRIGGER set_profiles_updated_at;

UPDATE public.profiles
SET terms_accepted_at = created_at,
    terms_version = 'legacy'
WHERE terms_accepted_at IS NULL;

ALTER TABLE public.profiles ENABLE TRIGGER set_profiles_updated_at;

-- 3. Alta de perfil: guardar la aceptacion al registrarse.
-- Google no tiene checkbox: continuar con Google implica aceptar la version vigente.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_terms_version text;
  v_terms_accepted_at timestamptz;
  v_is_google boolean;
BEGIN
  v_is_google := COALESCE(NEW.raw_app_meta_data->>'provider', '') = 'google'
    OR COALESCE(jsonb_exists(NEW.raw_app_meta_data->'providers', 'google'), false);

  v_terms_version := NULLIF(btrim(NEW.raw_user_meta_data->>'terms_version'), '');

  -- Persistir el timestamp enviado por el cliente si es válido; si no, usar now().
  v_terms_accepted_at := now();
  IF NULLIF(btrim(NEW.raw_user_meta_data->>'terms_accepted_at'), '') IS NOT NULL THEN
    BEGIN
      v_terms_accepted_at := (NEW.raw_user_meta_data->>'terms_accepted_at')::timestamptz;
    EXCEPTION WHEN others THEN
      v_terms_accepted_at := now();
    END;
  END IF;

  -- Google no tiene checkbox: usar la version vigente si no vino en metadata.
  IF v_is_google THEN
    v_terms_version := COALESCE(v_terms_version, '2026-09');
  END IF;

  -- Fallback explicito para altas fuera del flujo esperado: nunca dejar NULL.
  INSERT INTO public.profiles (id, terms_accepted_at, terms_version)
  VALUES (
    NEW.id,
    v_terms_accepted_at,
    COALESCE(v_terms_version, '2026-09')
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

-- ============================================================
-- VERIFICACION (ejecutar manualmente despues de aplicar)
-- ============================================================
-- 1) Columnas:
-- select column_name, data_type, is_nullable
-- from information_schema.columns
-- where table_schema = 'public'
--   and table_name = 'profiles'
--   and column_name in ('terms_accepted_at', 'terms_version')
-- order by column_name;
--
-- 2) Backfill:
-- select
--   count(*)::int as total_profiles,
--   count(*) filter (where terms_accepted_at is not null)::int as con_aceptacion,
--   count(*) filter (where terms_version = 'legacy')::int as version_legacy,
--   count(*) filter (where terms_version = '2026-09')::int as version_actual
-- from public.profiles;
--
-- 3) Funcion y trigger de auth.users:
-- select pg_get_functiondef('public.handle_new_user()'::regprocedure);
-- select tgname, pg_get_triggerdef(oid)
-- from pg_trigger
-- where tgrelid = 'auth.users'::regclass and not tgisinternal;
--
-- 4) Trigger de updated_at de profiles habilitado:
-- select tgname, tgenabled
-- from pg_trigger
-- where tgrelid = 'public.profiles'::regclass and not tgisinternal;
