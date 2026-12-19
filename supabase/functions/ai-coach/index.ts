// Supabase Edge Function: entrenador IA con Gemini (V3). La clave vive SOLO como secreto del servidor.
// Secretos: GEMINI_API_KEY (obligatorio), ALLOWED_ORIGIN (recomendado), GEMINI_MODEL (opcional).
// Exige sesión, lee datos con RLS y no envía nombres ni correos a Google.
import { createClient } from "npm:@supabase/supabase-js@2";

const MODELS = (Deno.env.get("GEMINI_MODEL") ?? "gemini-2.5-flash,gemini-2.5-flash-lite")
  .split(",").map((s) => s.trim()).filter(Boolean);
const ORIGIN = Deno.env.get("ALLOWED_ORIGIN") ?? "*";
const DAILY_LIMIT = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cors = {
  "Access-Control-Allow-Origin": ORIGIN, "Vary": "Origin",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (v: unknown, max = 200) => String(v ?? "").replace(/[\r\n]+/g, " ").slice(0, max);

const SYSTEM = `Eres un tutor de preparación para Saber 11 de Colombia. Responde en español, con tono alentador, claro y concreto.
Reglas obligatorias: (1) Nunca afirmes ni calcules puntajes oficiales del ICFES; solo habla de porcentaje de aciertos en prácticas propias. (2) No decidas cuál es la respuesta correcta de una pregunta ni la cambies: las claves ya fueron calificadas por el sistema y no se te entregan. (3) No inventes datos, fechas ni resultados: usa únicamente lo que se te entrega y, si faltan datos, dilo explícitamente. (4) Identifica errores recurrentes por competencia/componente, propón actividades concretas de 20 minutos y un objetivo semanal medible. (5) Evalúa la evolución solo cuando se te entregan dos periodos. (6) Máximo 250 palabras. (7) Evita consejos genéricos: cada recomendación debe apoyarse en un dato entregado.`;

async function callGemini(prompt: string) {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("Falta configurar GEMINI_API_KEY como secreto de la función.");
  let lastError = "No fue posible consultar Gemini";
  for (const model of MODELS) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: SYSTEM }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.35, maxOutputTokens: 1500 },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const parts = data?.candidates?.[0]?.content?.parts;
      const text = Array.isArray(parts) ? parts.map((p: any) => p?.text ?? "").join("\n").trim() : "";
      if (text) return { text: text.slice(0, 4000), model };
      lastError = "Gemini no devolvió texto (posible bloqueo de seguridad). Intenta de nuevo.";
      continue;
    }
    lastError = clean(data?.error?.message, 160) || lastError;
    if (res.status === 429) throw new Error("Se agotó la cuota de Gemini por ahora. Intenta más tarde o revisa tus límites en Google AI Studio.");
    if (res.status === 401 || res.status === 403) throw new Error("Gemini rechazó la clave (GEMINI_API_KEY). Revísala en Google AI Studio.");
  }
  throw new Error(lastError + " · Verifica GEMINI_MODEL en la documentación de Google AI.");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  if (ORIGIN !== "*" && req.headers.get("Origin") !== ORIGIN) return json({ error: "Origen no permitido" }, 403);
  try {
    const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !anon) throw new Error("Configuración incompleta de Supabase en la función.");
    const supabase = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) return json({ error: "Debes iniciar sesión" }, 401);

    const { data: rate, error: rateError } = await supabase.rpc("ai_rate_limit_tick", { p_user: user.id, p_limit: DAILY_LIMIT });
    if (rateError || !rate?.allowed) return json({ error: `Alcanzaste el límite de ${DAILY_LIMIT} consultas de IA por día.` }, 429);

    const body = await req.json().catch(() => ({}));
    const kind = body.kind === "plan" ? "plan" : "review";
    let prompt = ""; let studentId = user.id; let attemptId: string | null = null;

    if (kind === "review") {
      if (!UUID.test(String(body.attempt_id ?? ""))) throw new Error("Solicitud inválida");
      const { data: att, error: e1 } = await supabase.from("attempts")
        .select("id,student_id,exam_title,kind,correct_count,total_questions,percent_score,status,completed_at")
        .eq("id", body.attempt_id).single();
      if (e1 || !att || att.status !== "completed") throw new Error("Intento no encontrado");
      studentId = att.student_id; attemptId = att.id;
      const { data: rows, error: e2 } = await supabase.from("answers")
        .select("subject_id,competency,component,difficulty,is_correct,selected_option,question_snapshot")
        .eq("attempt_id", att.id);
      if (e2) throw new Error("No se pudieron leer las respuestas del intento.");
      const wrong = (rows ?? []).filter((r: any) => !r.is_correct).slice(0, 10).map((r: any) => ({
        area: r.subject_id, competencia: r.competency, componente: r.component, dificultad: r.difficulty,
        sin_responder: !r.selected_option, enunciado: String(r.question_snapshot ?? "").slice(0, 300),
      }));
      prompt = `Resultado real de una práctica (${att.exam_title}, ${att.completed_at}): ${att.correct_count}/${att.total_questions} correctas (${att.percent_score} % de aciertos; no es puntaje ICFES).
Errores y respuestas sin dar (sin claves correctas): ${JSON.stringify(wrong)}.
Entrega: 1) diagnóstico breve apoyado en esos datos, 2) dos competencias o componentes a reforzar, 3) una rutina concreta de 20 minutos para mañana, 4) una forma de comprobar el aprendizaje.`;
    } else {
      if (body.student_id) studentId = String(body.student_id);
      if (!UUID.test(studentId)) throw new Error("Solicitud inválida");
      const { data: allowed, error: e0 } = await supabase.rpc("can_view_student", { sid: studentId });
      if (e0 || !allowed) throw new Error("No autorizado para consultar ese estudiante");
      const { data: rows, error: e1 } = await supabase.from("answers")
        .select("subject_id,competency,component,is_correct,created_at")
        .eq("student_id", studentId).order("created_at", { ascending: false }).limit(300);
      if (e1) throw new Error("No se pudieron leer los resultados del estudiante.");
      if (!rows || rows.length < 5) throw new Error("Aún hay muy pocos datos (menos de 5 respuestas) para armar un plan.");
      const agg = new Map<string, { t: number; c: number }>();
      for (const r of rows as any[]) {
        const k = `${r.subject_id} · ${r.competency ?? "general"} · ${r.component ?? "general"}`;
        const e = agg.get(k) ?? { t: 0, c: 0 }; e.t++; if (r.is_correct) e.c++; agg.set(k, e);
      }
      const summary = [...agg.entries()].map(([k, v]) => ({ area_competencia_componente: k, respuestas: v.t, aciertos_pct: Math.round((v.c * 100) / v.t) }))
        .sort((a, b) => a.aciertos_pct - b.aciertos_pct).slice(0, 15);
      prompt = `Resumen real de rendimiento reciente (porcentaje de aciertos, no puntaje ICFES): ${JSON.stringify(summary)}.
Entrega un plan de 7 días con sesiones de 20 minutos (un día de descanso o repaso ligero), priorizando lo más débil, con una actividad concreta por día y una meta medible para el final de la semana. No inventes resultados anteriores.`;
    }

    const { text, model } = await callGemini(prompt);
    const safeText = text.replace(/puntaje\s+(?:oficial\s+)?icfes/gi, "porcentaje de aciertos (no oficial)").slice(0, 4000);
    const { error: saveError } = await supabase.from("ai_feedback").insert({ student_id: studentId, attempt_id: attemptId, kind, requested_by: user.id, feedback: safeText });
    if (saveError) return json({ error: "No se pudo guardar el registro de la consulta de IA." }, 500);
    return json({ feedback: safeText, model, kind });
  } catch (error) {
    const status = error instanceof Error && /No autorizado|Solicitud inválida|Intento no encontrado|pocos datos/.test(error.message) ? 400 : 500;
    return json({ error: clean(error instanceof Error ? error.message : error, 200) }, status);
  }
});
