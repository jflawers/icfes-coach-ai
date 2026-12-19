// Webhook real de Telegram (V3). El token y el secreto del webhook viven solo en Supabase Secrets.
import { corsHeaders, json, admin, telegram, clean } from "../_shared/telegram.ts";

const CODE = /^\/start\s+([A-Fa-f0-9]{12})$/;

Deno.serve(async (req) => {
  const allowed = corsHeaders();
  if (req.method === "OPTIONS") return new Response("ok", { headers: allowed });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);

  const secret = Deno.env.get("TELEGRAM_WEBHOOK_SECRET");
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!secret || !token) return json({ error: "El bot de Telegram no está configurado en el servidor" }, 503, allowed);
  if (req.headers.get("x-telegram-bot-api-secret-token") !== secret) return json({ error: "No autorizado" }, 403, allowed);

  try {
    const update = await req.json();
    const updateId = Number(update?.update_id);
    if (!Number.isInteger(updateId)) return json({ ok: true, ignored: true }, 200, allowed);
    const msg = update?.message;
    const chat = msg?.chat;
    const from = msg?.from;
    const sb = admin();
    const { data: reg, error: regError } = await sb.rpc("telegram_register_update", {
      p_update_id: updateId,
      p_chat_id: Number(chat?.id) || null,
      p_telegram_user_id: Number(from?.id) || null,
    });
    if (regError) return json({ error: "No se pudo registrar la actualización" }, 500, allowed);
    if (!reg?.is_new) return json({ ok: true, duplicate: true }, 200, allowed);

    const reply = async (text: string) => {
      if (!chat?.id) return;
      await telegram(token, "sendMessage", { chat_id: chat.id, text, parse_mode: "HTML" });
    };

    if (!msg || chat?.type !== "private") {
      await sb.from("telegram_updates").update({ processed_at: new Date().toISOString() }).eq("update_id", updateId);
      return json({ ok: true, ignored: true }, 200, allowed);
    }

    const text = clean(String(msg.text ?? ""), 300);
    const command = text.split(/\s/)[0].toLowerCase();
    if (command === "/start") {
      const match = text.match(CODE);
      if (!match) {
        await reply("👋 Hola. Para vincular tu cuenta, abre la app web, genera un código de 12 caracteres y envíalo así: <code>/start CODIGO</code>.");
      } else {
        const { data, error } = await sb.rpc("telegram_bind", {
          p_code: match[1].toUpperCase(),
          p_telegram_user_id: Number(from.id),
          p_chat_id: Number(chat.id),
          p_username: from.username ? String(from.username).slice(0, 64) : null,
          p_language_code: from.language_code ? String(from.language_code).slice(0, 16) : null,
        });
        if (error) await reply("⚠️ No pude vincular la cuenta: " + clean(error.message, 120) + ". Genera un código nuevo en la app.");
        else await reply(`✅ Cuenta vinculada con ${clean(data?.display_name, 60)}. Recibirás aquí tus notificaciones de ICFES Coach AI V3.`);
      }
    } else if (command === "/estado" || command === "/status") {
      const { data } = await sb.rpc("telegram_lookup_link", { p_telegram_user_id: Number(from.id) });
      if (!data?.student_id) await reply("Aún no tienes una cuenta vinculada. Usa /start con el código de la app.");
      else await reply(`🔗 Vinculado con ${clean(data.display_name, 60)}.\nRecordatorio diario: ${data.prefs?.daily_enabled ? "activo" : "inactivo"}.\nResumen semanal: ${data.prefs?.weekly_enabled ? "activo" : "inactivo"}.`);
    } else if (command === "/desvincular" || command === "/stop") {
      const { data } = await sb.rpc("telegram_unregister", { p_telegram_user_id: Number(from.id) });
      await reply(data?.unlinked ? "✅ Cuenta desvinculada. Ya no recibirás notificaciones." : "No había una cuenta vinculada.");
    } else if (command === "/ayuda" || command === "/help") {
      await reply("Comandos: /start CODIGO (vincular), /estado, /desvincular, /ayuda. Solo funciona en chat privado.");
    } else {
      await reply("Usa /start CODIGO para vincular tu cuenta desde la aplicación. /ayuda muestra los comandos.");
    }

    await sb.from("telegram_updates").update({ processed_at: new Date().toISOString() }).eq("update_id", updateId);
    return json({ ok: true }, 200, allowed);
  } catch (error) {
    return json({ error: clean(error instanceof Error ? error.message : error, 160) }, 500, allowed);
  }
});
