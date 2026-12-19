// Utilidades compartidas por las Edge Functions de Telegram (V3). Sin secretos en código.
import { createClient } from "npm:@supabase/supabase-js@2";

export function corsHeaders(allowed = Deno.env.get("ALLOWED_ORIGIN") ?? "*") {
  return {
    "Access-Control-Allow-Origin": allowed,
    "Vary": "Origin",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret, x-telegram-bot-api-secret-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
  };
}
export function json(b: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(b), { status, headers: { ...corsHeaders(), ...headers, "Content-Type": "application/json" } });
}
export function originAllowed(req: Request) {
  const allowed = Deno.env.get("ALLOWED_ORIGIN");
  if (!allowed || allowed === "*") return true;
  return req.headers.get("Origin") === allowed;
}
export function admin() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
export function userClient(req: Request) {
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anon) throw new Error("Faltan SUPABASE_URL o SUPABASE_ANON_KEY");
  return createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
}
export async function telegram(token: string, method: string, payload: Record<string, unknown>) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    const code = data?.error_code ?? res.status;
    const description = String(data?.description ?? "Error de Telegram API");
    throw new Error(`Telegram ${code}: ${description.slice(0, 180)}`);
  }
  return data?.result;
}
export const clean = (v: unknown, max = 200) => String(v ?? "").replace(/[\r\n]+/g, " ").slice(0, max);
