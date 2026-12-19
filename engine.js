// Motor puro (sin DOM ni red): calificación, selección, repetición espaciada, recomendación y utilidades.
// Se usa en modo demostración y se prueba con `node --test`. En modo nube la misma lógica vive en supabase/schema.sql.
export const LETTERS = ["A", "B", "C", "D"];
export const INTERVAL_DAYS = [1, 3, 7, 14, 30]; // cajas de Leitner 1..5
export const DAILY_SECONDS = 20 * 60;

export const percent = (correct, total) => (total > 0 ? Math.round((correct * 1000) / total) / 10 : 0);
export const correctLetter = (q) => LETTERS[q.a];

/** Califica. answers: {idPregunta: "A".."D"}. Sin responder = incorrecta. */
export function grade(questions, answers = {}) {
  const items = questions.map((q) => {
    const sel = LETTERS.includes(String(answers[q.id] ?? "").toUpperCase()) ? String(answers[q.id]).toUpperCase() : null;
    return { id: q.id, selected: sel, correct: correctLetter(q), isCorrect: sel !== null && sel === correctLetter(q) };
  });
  const total = items.length, correct = items.filter((i) => i.isCorrect).length;
  const answered = items.filter((i) => i.selected !== null).length;
  return { items, total, correct, answered, unanswered: total - answered, percent: percent(correct, total) };
}

/** Repetición espaciada (Leitner). Acierto: sube de caja; fallo (o sin responder): vuelve a la caja 1. */
export function nextBox(box, isCorrect) { return isCorrect ? Math.min((box || 0) + 1, 5) : 1; }
export function nextReview(box, now = new Date()) {
  const d = new Date(now); d.setDate(d.getDate() + INTERVAL_DAYS[box - 1]); return d;
}
export function updateProgress(prev, isCorrect, now = new Date()) {
  const box = nextBox(prev?.box, isCorrect);
  return {
    box, next_review: nextReview(box, now).toISOString(),
    times_seen: (prev?.times_seen || 0) + 1, times_wrong: (prev?.times_wrong || 0) + (isCorrect ? 0 : 1),
  };
}

/** Límites coherentes con el servidor (start_attempt en SQL). */
export function limitSeconds(kind, minutes = 20) {
  if (kind === "daily" || kind === "review") return DAILY_SECONDS;
  if (kind === "partial") return clamp(Math.round(minutes), 5, 120) * 60;
  if (kind === "full") return clamp(Math.round(minutes), 30, 540) * 60;
  throw new Error("Tipo de examen inválido");
}
export function countFor(kind, count = 10) {
  if (kind === "daily" || kind === "review") return clamp(Math.round(count), 1, 12);
  if (kind === "partial") return clamp(Math.round(count), 5, 60);
  return clamp(Math.round(count), 1, 260);
}
export const clamp = (n, lo, hi) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
};

export function titleFor(kind, subject, subjects) {
  const name = subjects.find((s) => s.id === subject)?.name;
  if (kind === "daily") return `Práctica diaria · ${name || "Mixta"}`;
  if (kind === "review") return "Refuerzo de errores";
  if (kind === "partial") return `Simulacro parcial · ${name || "Área"}`;
  return "Simulacro completo";
}
export const KIND_LABELS = { daily: "Práctica diaria", review: "Refuerzo", partial: "Simulacro parcial", full: "Simulacro completo" };

const shuffle = (arr, rng) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/**
 * Selecciona preguntas. Prioriza las menos vistas y reparte entre áreas en prácticas mixtas.
 * kind: daily | review | partial | full. progress: {id: {box,next_review,times_seen,...}}.
 */
export function pickQuestions(bank, { kind, subject = null, count = 10, counts = null, progress = {}, now = new Date(), rng = Math.random, budgetSeconds = 0, minQuestions = 1 }) {
  const seen = (q) => progress[q.id]?.times_seen || 0;
  const ranked = (pool) => shuffle(pool, rng).sort((a, b) => seen(a) - seen(b)); // sort estable: aleatorio entre empates
  let ordered = [];
  if (kind === "review") {
    ordered = bank.filter((q) => progress[q.id] && new Date(progress[q.id].next_review) <= now)
      .sort((a, b) => new Date(progress[a.id].next_review) - new Date(progress[b.id].next_review));
  } else if (kind === "full") {
    for (const sid of [...new Set(bank.map((q) => q.area))]) {
      ordered.push(...ranked(bank.filter((q) => q.area === sid)).slice(0, Math.max(0, counts?.[sid] || 0)));
    }
    return ordered;
  } else if (subject) {
    ordered = ranked(bank.filter((q) => q.area === subject));
  } else {
    const lists = [...new Set(bank.map((q) => q.area))].map((sid) => ranked(bank.filter((q) => q.area === sid)));
    for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (i < l.length) ordered.push(l[i]);
  }
  const out = []; let secs = 0;
  for (const q of ordered) {
    if (out.length >= count) break;
    if (budgetSeconds && out.length >= minQuestions && secs + q.secs > budgetSeconds) break;
    out.push(q); secs += q.secs;
  }
  return out;
}

/** Agrupa filas [{...}] por clave. Devuelve [{key,total,correct,percent}] ordenado de menor a mayor porcentaje. */
export function aggregateBy(rows, keyFn) {
  const m = new Map();
  for (const r of rows) {
    const k = keyFn(r); if (k == null || k === "") continue;
    const e = m.get(k) || { key: k, total: 0, correct: 0 };
    e.total++; if (r.is_correct) e.correct++; m.set(k, e);
  }
  return [...m.values()].map((e) => ({ ...e, percent: percent(e.correct, e.total) })).sort((a, b) => a.percent - b.percent || b.total - a.total);
}

/** Sesión recomendada para hoy (plan adaptativo simple y explicable). */
export function recommend({ bySubject, dueCount, subjectIds, names = {} }) {
  if (dueCount >= 5) return { kind: "review", subject: null, reason: `Tienes ${dueCount} preguntas listas para repasar (repetición espaciada).` };
  const stat = (id) => bySubject.find((s) => s.key === id) || { key: id, total: 0, percent: 0 };
  const little = subjectIds.map(stat).filter((s) => s.total < 3).sort((a, b) => a.total - b.total)[0];
  if (little) return { kind: "daily", subject: little.key, reason: `Aún tienes poca práctica en ${names[little.key] || little.key}.` };
  const weakest = subjectIds.map(stat).sort((a, b) => a.percent - b.percent)[0];
  if (weakest.percent < 85) return { kind: "daily", subject: weakest.key, reason: `Tu menor porcentaje de aciertos es en ${names[weakest.key] || weakest.key} (${weakest.percent} %).` };
  return { kind: "daily", subject: null, reason: "Vas muy bien en todas las áreas: haz una práctica mixta para mantener el ritmo." };
}

export const remainingSeconds = (deadlineMs, nowMs) => Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
export function clock(s) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60, p = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

/** CSV seguro: comillas y protección contra inyección de fórmulas en Excel/Sheets. */
export function csvCell(v) {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCSV = (rows, cols) => [cols.map((c) => csvCell(c.label)).join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c.key])).join(","))].join("\r\n");

/** Cuántas preguntas/minutos usar en simulacros según un factor de escala y lo disponible en el banco. */
export function scaledCounts(structure, available, scale) {
  const counts = {}; let total = 0;
  for (const [sid, n] of Object.entries(structure.questions)) {
    counts[sid] = Math.min(Math.max(0, Math.round(n * clamp(scale, 0.05, 1))), available?.[sid] || 0); total += counts[sid];
  }
  const officialTotal = Object.values(structure.questions).reduce((a, b) => a + b, 0);
  return { counts, total, minutes: Math.max(1, Math.ceil((total * structure.totalMinutes) / officialTotal)) };
}

/** Plan coherente con start_attempt para un simulacro parcial de una sola área. */
export function partialPlan(structure, available, subject, scale) {
  const official = Math.max(0, Number(structure.questions?.[subject]) || 0);
  const officialTotal = Object.values(structure.questions).reduce((a, b) => a + b, 0) || 1;
  const count = Math.min(Math.round(official * clamp(scale, 0.05, 1)), Math.max(0, Number(available?.[subject]) || 0));
  return { count, minutes: Math.max(1, Math.ceil((count * structure.totalMinutes) / officialTotal)) };
}

/** Aciertos globales ponderados por preguntas (distinto del promedio de porcentajes de intentos). */
export function overallPercent(attempts = []) {
  const total = attempts.reduce((s, a) => s + (Number(a.total_questions) || 0), 0);
  const correct = attempts.reduce((s, a) => s + (Number(a.correct_count) || 0), 0);
  return { total, correct, percent: percent(correct, total) };
}

/** Racha de días consecutivos con al menos un intento completado. */
export function streakDays(dates = [], now = new Date()) {
  const days = new Set(dates.filter(Boolean).map((d) => new Date(d).toLocaleDateString("sv-SE")));
  const cursor = new Date(now);
  let streak = 0;
  if (!days.size) return 0;
  if (!days.has(cursor.toLocaleDateString("sv-SE"))) cursor.setDate(cursor.getDate() - 1);
  while (days.has(cursor.toLocaleDateString("sv-SE"))) { streak++; cursor.setDate(cursor.getDate() - 1); }
  return streak;
}

export const formatMinutes = (seconds) => `${Math.max(1, Math.round((Number(seconds) || 0) / 60))} min`;
