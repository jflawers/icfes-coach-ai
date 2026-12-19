import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");

test("seguridad: ningún secreto en el frontend", () => {
  for (const f of ["config.js", "config.example.js", "app.js", "cloud-api.js", "demo-api.js", "index.html"]) {
    const src = read(f);
    assert.ok(!/TELEGRAM_BOT_TOKEN\s*[:=]\s*["'][A-Za-z0-9:_-]{10,}/.test(src), f);
    assert.ok(!/service_role\s*[:=]\s*["']/.test(src), f);
    assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(src), f);
  }
  assert.ok(read("config.js").includes("TU_SUPABASE_ANON_KEY"));
});

test("seguridad: Edge Functions usan secretos de entorno y verifican acceso", () => {
  const hook = read("supabase/functions/telegram-webhook/index.ts");
  assert.ok(hook.includes("Deno.env.get(\"TELEGRAM_BOT_TOKEN\")"));
  assert.ok(hook.includes("x-telegram-bot-api-secret-token"));
  assert.ok(hook.includes("telegram_bind"));
  const notify = read("supabase/functions/telegram-notify/index.ts");
  assert.ok(notify.includes("x-cron-secret"));
  assert.ok(notify.includes("auth.getUser()"));
  assert.ok(notify.includes("telegram_claim_queue"));
  const ai = read("supabase/functions/ai-coach/index.ts");
  assert.ok(ai.includes("ai_rate_limit_tick"));
  assert.ok(ai.includes("ORIGIN !== \"*\""));
});

test("seguridad SQL: RLS, idempotencia y permisos restringidos", () => {
  const sql = read("supabase/migrations/20261214_telegram_v3.sql");
  for (const t of ["telegram_prefs", "telegram_link_codes", "telegram_links", "telegram_notifications", "telegram_updates"]) {
    assert.ok(sql.includes(`alter table public.${t} enable row level security;`), t);
  }
  assert.ok(sql.includes("idempotency_key text not null unique"));
  assert.ok(sql.includes("create trigger telegram_attempt_completed"));
  assert.ok(sql.includes("for update skip locked"));
  assert.ok(sql.includes("public.is_admin(), public.can_view_student(uuid) from public, anon"));
  assert.ok(sql.includes("from public, anon, authenticated, service_role"));
  assert.ok(!/TELEGRAM_BOT_TOKEN\s*=\s*['"][^'"]+/.test(sql));
});
