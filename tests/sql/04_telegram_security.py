#!/usr/bin/env python3
"""Verificaciones estáticas de la migración de Telegram V3 (sin credenciales ni BD)."""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
SQL = (ROOT / "supabase" / "migrations" / "20261214_telegram_v3.sql").read_text(encoding="utf-8")

checks = {
    "RLS en todas las tablas nuevas": all(
        f"alter table public.{t} enable row level security;" in SQL
        for t in ["telegram_prefs", "telegram_link_codes", "telegram_links", "telegram_notifications", "telegram_updates"]
    ),
    "idempotencia única": "idempotency_key text not null unique" in SQL,
    "cola con bloqueo seguro": "for update skip locked" in SQL,
    "código de un solo uso": "used_at is null" in SQL and "used_at = now()" in SQL,
    "trigger tras calificación": "create trigger telegram_attempt_completed" in SQL and "status = 'completed'" in SQL,
    "sin exposición de chat_id al cliente": "revoke all on public.telegram_prefs" in SQL
    and "public.telegram_notifications" in SQL,
    "zonas horarias de Colombia": SQL.count("America/Bogota") >= 3,
    "sin token embebido": not re.search(r"TELEGRAM_BOT_TOKEN\s*=\s*['\"][^'\"]+", SQL),
}

failed = [name for name, ok in checks.items() if not ok]
for name, ok in checks.items():
    print(("OK   " if ok else "FAIL ") + name)
if failed:
    sys.exit(1)
print(f"\n{len(checks) - len(failed)}/{len(checks)} verificaciones SQL estáticas superadas.")
