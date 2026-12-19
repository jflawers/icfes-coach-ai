// Envía la cola de notificaciones de Telegram (V3). Nunca expone el token al navegador.
// Acciones: "test" y "flush" (JWT de usuario) · "dispatch" (x-cron-secret, para pg_cron/servidor).
import { corsHeaders, json, admin, userClient, telegram, clean, originAllowed } from "../_shared/telegram.ts";

async function sendQueue(sb, token, items) {
  let sent = 0, failed = 0;
  for (const item of items ?? []) {
    try {
      const result = await telegram(token, "sendMessage", { chat_id: item.chat_id, text: item.content });
      await sb.rpc("telegram_record_result", { p_id: item.id, p_status: "sent", p_message_id: Number(result?.message_id) || null });
      sent++;
    } catch (error) {
      await sb.rpc("telegram_record_result", {
        p_id: item.id, p_status: "failed",
        p_error: error instanceof Error ? error.message : "Error desconocido",
      });
      failed++;
    }
  }
  return { sent, failed };
}

Deno.serve(async (req) => {
  const allowed = corsHeaders();
  if (req.method === "OPTIONS") return new Response("ok", { headers: allowed });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405, allowed);

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action ?? "");
    const isCron = action === "dispatch";
    if (!isCron && !originAllowed(req)) return json({ error: "Origen no permitido" }, 403, allowed);

    let sb;
    let studentId = null;
    if (isCron) {
      const cronSecret = Deno.env.get("CRON_SECRET");
      if (!cronSecret || req.headers.get("x-cron-secret") !== cronSecret) return json({ error: "No autorizado" }, 401, allowed);
      sb = admin();
    } else {
      sb = userClient(req);
      const { data: { user }, error } = await sb.auth.getUser();
      if (error || !user) return json({ error: "Debes iniciar sesión" }, 401, allowed);
      studentId = body.student_id ? String(body.student_id) : user.id;
    }

    const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
    if (!token) return json({ error: "TELEGRAM_BOT_TOKEN no está configurado en Supabase Secrets" }, 503, allowed);

    if (action === "test") {
      const { data: queued, error } = await sb.rpc("telegram_enqueue_test", { p_student_id: studentId });
      if (error) return json({ error: clean(error.message, 160) }, 400, allowed);
      if (!queued?.queued) return json({ sent: 0, failed: 0, skipped: 1, reason: queued?.reason }, 200, allowed);
    } else if (action !== "flush" && !isCron) {
      return json({ error: "Acción desconocida" }, 400, allowed);
    }

    const backend = admin();
    const { data: items, error: claimError } = await backend.rpc("telegram_claim_queue", {
      p_limit: isCron ? 50 : 20,
      p_student_id: isCron ? null : studentId,
    });
    if (claimError) return json({ error: clean(claimError.message, 160) }, 500, allowed);
    const result = await sendQueue(backend, token, items);
    return json({ ...result, skipped: (items?.length || 0) - result.sent - result.failed }, 200, allowed);
  } catch (error) {
    return json({ error: clean(error instanceof Error ? error.message : error, 180) }, 500, allowed);
  }
});
