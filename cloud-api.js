// Backend en la nube (Supabase). Misma interfaz que demo-api.js. Claves y calificación viven en el servidor (V3).
export function createCloudApi(sb) {
  const friendly = (e) => {
    const m = e?.message || String(e);
    if (/Failed to fetch|NetworkError/i.test(m)) return "Sin conexión con el servidor. Revisa tu internet e inténtalo de nuevo.";
    return m;
  };
  const rpc = async (fn, args = {}) => { const { data, error } = await sb.rpc(fn, args); if (error) throw new Error(friendly(error)); return data; };
  const sel = async (q) => { const { data, error } = await q; if (error) throw new Error(friendly(error)); return data || []; };
  const invoke = async (name, body, fallback) => {
    const { data, error } = await sb.functions.invoke(name, { body });
    if (error) {
      let msg = fallback;
      try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* respuesta no JSON */ }
      throw new Error(msg);
    }
    if (data?.error) throw new Error(data.error);
    return data;
  };
  const sid = (studentId) => studentId ?? null;

  return {
    getActive: () => rpc("get_active_attempt"),
    start: (o) => rpc("start_attempt", { p_kind: o.kind, p_subject: o.subject ?? null, p_count: o.count ?? 10, p_minutes: o.minutes ?? 20, p_counts: o.counts ?? null }),
    save: (id, state) => rpc("save_progress", { p_attempt_id: id, p_state: state }),
    submit: (id, state) => rpc("submit_attempt", { p_attempt_id: id, p_state: state }),
    review: (id) => rpc("get_attempt_review", { p_attempt_id: id }),
    bankCounts: () => rpc("bank_counts"),
    attempts: (studentId) => sel(sb.from("attempts").select("id,student_id,exam_title,kind,subject_id,started_at,completed_at,duration_seconds,total_questions,correct_count,percent_score").eq("student_id", studentId).eq("status", "completed").order("completed_at", { ascending: false }).limit(500))
      .then((r) => r.map((a) => ({ ...a, title: a.exam_title }))),
    answers: (studentId) => sel(sb.from("answers").select("attempt_id,student_id,question_id,subject_id,competency,component,difficulty,is_correct,seconds_spent,created_at").eq("student_id", studentId).order("created_at", { ascending: false }).limit(3000)),
    dueCount: async (studentId) => { const { count, error } = await sb.from("question_progress").select("question_id", { count: "exact", head: true }).eq("student_id", studentId).lte("next_review", new Date().toISOString()); if (error) throw new Error(friendly(error)); return count || 0; },
    students: async () => (await sel(sb.from("guardianships").select("student_id, profiles!student_id(display_name,email)"))).map((g) => ({ id: g.student_id, display_name: g.profiles?.display_name || "Estudiante", email: g.profiles?.email })),
    family: () => sel(sb.from("profiles").select("id,display_name").eq("family", true).order("display_name")),
    guardians: async () => (await sel(sb.from("guardianships").select("guardian_id, profiles!guardian_id(display_name)"))).map((g) => ({ id: g.guardian_id, display_name: g.profiles?.display_name || "Acudiente" })),
    myLinkCode: () => rpc("generate_link_code"),
    redeem: (code) => rpc("redeem_link_code", { p_code: code }),
    unlink: (guardianId, studentId) => rpc("unlink_student", { p_student_id: studentId, p_guardian_id: guardianId }),

    telegramStatus: (studentId) => rpc("telegram_status", { p_student_id: sid(studentId) }),
    telegramLinkCode: (studentId) => rpc("telegram_create_link_code", { p_student_id: sid(studentId) }),
    telegramUnlink: (studentId) => rpc("telegram_unlink", { p_student_id: sid(studentId) }),
    telegramPrefs: (studentId, patch) => rpc("telegram_update_prefs", { p_student_id: sid(studentId), p_patch: patch }),
    telegramHistory: (studentId, limit = 20) => rpc("telegram_history", { p_student_id: sid(studentId), p_limit: limit }),
    telegramTest: (studentId) => invoke("telegram-notify", { action: "test", student_id: studentId ?? null }, "No se pudo enviar el mensaje de prueba. Revisa TELEGRAM_BOT_TOKEN y la vinculación."),
    flushTelegram: () => invoke("telegram-notify", { action: "flush" }, "No se pudo enviar la notificación de práctica; se reintentará automáticamente."),

    ai: (body) => invoke("ai-coach", body, "La IA no está disponible. Verifica que la función ai-coach esté desplegada y GEMINI_API_KEY configurada."),
  };
}
