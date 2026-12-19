# Pruebas SQL opcionales (requieren: pip install pgserver psycopg2-binary). Ejecutar en orden: 01, 02, 03.
# Carga esquema V2 + migración V3 en PostgreSQL embebido y crea usuarios de prueba.
from pathlib import Path
import pgserver

ROOT = Path(__file__).resolve().parents[2]
TMP = Path(__file__).resolve().parent / ".pgdir"
d = str(TMP) if TMP.exists() else None
pg = pgserver.get_server(d or __import__("tempfile").mkdtemp())
TMP.write_text(pg.get_uri(), encoding="utf-8")

print(pg.psql("""
create schema if not exists auth;
create table if not exists auth.users(id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
do $$ begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
grant usage on schema public, auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role, public;
"""))

files = ["supabase/schema.sql", "supabase/schema.sql", "supabase/seed_questions.sql", "supabase/migrations/20261214_telegram_v3.sql"]
for f in files:
    out = pg.psql((ROOT / f).read_text(encoding="utf8"))
    print(f, "->", "OK" if "ERROR" not in str(out) else out)

print(pg.psql("""
insert into auth.users(id,email,raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1','otro@x.co','{"role":"admin"}'::jsonb),
 ('00000000-0000-0000-0000-0000000000b1','b1@x.co','{"display_name":"B1"}'::jsonb),
 ('00000000-0000-0000-0000-0000000000b2','b2@x.co','{"display_name":"B2"}'::jsonb)
on conflict (id) do nothing;
"""))
print("Clúster listo en", TMP)
