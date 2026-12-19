// Backend de demostración en el navegador (localStorage). Misma interfaz que cloud-api.js (V3).
import { SUBJECTS, BANK } from "./questions.js";
import * as E from "./engine.js";

const KEY = "icfes_demo_v3";
const byId = Object.fromEntries(BANK.map((q) => [q.id, q]));
export const DEMO_USERS = [
  { id: "jero", display_name: "Jero", email: "jero@demo.co", password: "jero123" },
  { id: "gina", display_name: "Gina", email: "gina@demo.co", password: "gina123" },
  { id: "jose", display_name: "Jose", email: "jose@demo.co", password: "jose123" },
];
const strip = (q) => ({ id: q.id, area: q.area, competency: q.competency, component: q.component, difficulty: q.difficulty, secs: q.secs, q: q.q, opts: q.opts });

export function createDemoApi(storage, clock = () => Date.now(), uid = "demo-student") {
  const fresh = () => ({ attempts: [], progress: {} });
  const load = (u = uid) => { try { return JSON.parse(storage.getItem(`${KEY}_${u}`)) || fresh(); } catch { return fresh(); } };
  const save = (d, u = uid) => storage.setItem(`${KEY}_${u}`, JSON.stringify(d));
  const allowed = (sid) => sid === uid;
  const assertAllowed = (sid) => { if (!allowed(sid)) throw new Error("No tienes permiso para consultar los datos de ese estudiante."); };
  const summary = (a) => ({ id: a.id, student_id: a.student_id, title: a.title, exam_title: a.title, kind: a.kind, subject_id: a.subject_id, status: a.status, started_at: a.started_at, completed_at: a.completed_at, duration_seconds: a.duration_seconds, total_questions: a.total_questions, correct_count: a.correct_count, percent_score: a.percent_score });
  const deadline = (a) => new Date(a.started_at).getTime() + a.limit_seconds * 1000;
  const payload = (a) => ({ attempt_id: a.id, started_at: a.started_at, limit_seconds: a.limit_seconds, title: a.title, kind: a.kind, state: a.draft || {}, questions: a.qids.map((id) => strip(byId[id])) });
  const cleanState = (s) => ({
    answers: Object.fromEntries(Object.entries(s?.answers || {}).filter(([, v]) => E.LETTERS.includes(String(v).toUpperCase())).map(([k, v]) => [k, String(v).toUpperCase()])),
    times: Object.fromEntries(Object.entries(s?.times || {}).map(([k, v]) => [k, E.clamp(Math.round(Number(v) || 0), 0, 7200)])),
    marked: Array.isArray(s?.marked) ? s.marked.map(Number) : [],
    current: E.clamp(Math.round(Number(s?.current) || 0), 0, 1000),
  });

  function finalize(d, a, state, owner = uid) {
    const now = new Date(clock());
    const clean = cleanState(state);
    const qs = a.qids.map((id) => byId[id]);
    const g = E.grade(qs, clean.answers);
    a.rows = g.items.map((it, i) => {
      const q = qs[i];
      d.progress[q.id] = E.updateProgress(d.progress[q.id], it.isCorrect, now);
      return { attempt_id: a.id, question_id: q.id, subject_id: q.area, competency: q.competency, component: q.component, difficulty: q.difficulty, selected_option: it.selected, correct_option: it.correct, is_correct: it.isCorrect, seconds_spent: E.clamp(Math.round(clean.times[q.id] || 0), 0, a.limit_seconds), created_at: now.toISOString() };
    });
    Object.assign(a, {
      status: "completed", completed_at: now.toISOString(),
      duration_seconds: E.clamp(Math.round((now - new Date(a.started_at)) / 1000), 0, a.limit_seconds),
      total_questions: g.total, correct_count: g.correct, percent_score: g.percent, draft: clean,
    });
    save(d, owner);
  }
  const reviewOf = (a) => ({
    attempt: summary(a),
    review: a.qids.map((id, i) => {
      const q = byId[id], r = a.rows.find((x) => x.question_id === id);
      return { question_id: id, position: i + 1, area: q.area, competency: q.competency, component: q.component, difficulty: q.difficulty, q: q.q, opts: q.opts, selected: r?.selected_option || null, correct: r?.correct_option || null, is_correct: !!r?.is_correct, why: q.why, source_type: q.source_type, source_reference: q.source_reference, seconds: r?.seconds_spent || 0 };
    }),
  });
  function expireOld(d) {
    let changed = false;
    for (const a of d.attempts) if (a.status === "in_progress" && clock() > deadline(a)) { finalize(d, a, a.draft); changed = true; }
    if (changed) save(d);
  }

  return {
    async getActive() { const d = load(); expireOld(d); const a = d.attempts.find((x) => x.status === "in_progress"); return a ? payload(a) : null; },
    async start(o) {
      const d = load(); expireOld(d);
      if (d.attempts.some((x) => x.status === "in_progress")) throw new Error("Ya tienes un examen en curso. Reanúdalo o entrégalo.");
      const kind = o.kind, limit = E.limitSeconds(kind, o.minutes), count = E.countFor(kind, o.count ?? 10);
      const qs = E.pickQuestions(BANK, { kind, subject: o.subject || null, count, counts: o.counts, progress: d.progress, now: new Date(clock()), budgetSeconds: kind === "daily" || kind === "review" ? limit : 0, minQuestions: kind === "partial" ? count : 6 });
      if (!qs.length) throw new Error(kind === "review" ? "No tienes preguntas por repasar todavía." : "No hay preguntas disponibles para esta selección.");
      const a = { id: crypto.randomUUID(), student_id: uid, kind, subject_id: o.subject || null, title: E.titleFor(kind, o.subject, SUBJECTS), status: "in_progress", started_at: new Date(clock()).toISOString(), limit_seconds: limit, qids: qs.map((q) => q.id), draft: {}, rows: [] };
      d.attempts.unshift(a); save(d); return payload(a);
    },
    async save(id, state) { const d = load(); const a = d.attempts.find((x) => x.id === id && x.status === "in_progress"); if (a) { a.draft = cleanState(state); save(d); } },
    async submit(id, state) {
      const d = load(); const a = d.attempts.find((x) => x.id === id);
      if (!a) throw new Error("Intento no encontrado");
      if (a.status === "in_progress") finalize(d, a, clock() > deadline(a) ? a.draft : state);
      return reviewOf(a);
    },
    async review(id) {
      for (const u of new Set([uid, ...DEMO_USERS.map((x) => x.id)])) {
        const a = load(u).attempts.find((x) => x.id === id && x.status === "completed");
        if (a) { if (!allowed(a.student_id)) throw new Error("No tienes permiso para ver esta revisión."); return reviewOf(a); }
      }
      throw new Error("Intento no encontrado");
    },
    async attempts(studentId = uid) { assertAllowed(studentId); return load(studentId).attempts.filter((a) => a.status === "completed").map(summary).sort((a, b) => String(b.completed_at).localeCompare(String(a.completed_at))); },
    async answers(studentId = uid) { assertAllowed(studentId); return load(studentId).attempts.filter((a) => a.status === "completed").flatMap((a) => a.rows).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))); },
    async dueCount() { const now = new Date(clock()); return Object.values(load().progress).filter((p) => new Date(p.next_review) <= now).length; },
    async bankCounts() { const c = {}; for (const q of BANK) c[q.area] = (c[q.area] || 0) + 1; return c; },
    async students() { return []; },
    async family() { return DEMO_USERS.filter((u) => u.id === uid).map(({ id, display_name }) => ({ id, display_name })); },
    async guardians() { return []; },
    async myLinkCode() { throw new Error("El código de vinculación real solo existe en modo nube."); },
    async redeem() { throw new Error("La vinculación real solo existe en modo nube."); },
    async unlink() { throw new Error("La vinculación real solo existe en modo nube."); },
    async telegramStatus() { return { linked: false, enabled: false, notifications: [], reason: "Las notificaciones reales requieren Supabase, un bot de Telegram y sus secretos. El modo demostración sigue funcionando sin ellos." }; },
    async telegramLinkCode() { throw new Error("La vinculación de Telegram requiere Supabase."); },
    async telegramUnlink() { throw new Error("La vinculación de Telegram requiere Supabase."); },
    async telegramPrefs() { throw new Error("La configuración de Telegram requiere Supabase."); },
    async telegramTest() { throw new Error("El envío real requiere Supabase + TELEGRAM_BOT_TOKEN."); },
    async telegramHistory() { return []; },
    async flushTelegram() { return { sent: 0, failed: 0, skipped: 1, reason: "Modo demostración" }; },
    async ai() { throw new Error("La IA requiere el modo nube (Supabase + función Gemini). Siga el manual V3."); },
    async reset() { storage.removeItem(`${KEY}_${uid}`); },
  };
}
