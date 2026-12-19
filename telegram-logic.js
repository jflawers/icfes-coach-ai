// Lógica pura de notificaciones (V3). Se usa en pruebas Node y puede importarse desde Edge Functions (Deno).
// No contiene secretos ni llaves de API.
import { percent, clamp, formatMinutes } from "./engine.js";

export const BOGOTA_TZ = "America/Bogota";
export const NOTIFICATION_KINDS = ["practice", "daily", "inactivity", "weekly", "test"];
export const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

const fmtDay = new Intl.DateTimeFormat("en-CA", { timeZone: BOGOTA_TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const fmtTime = new Intl.DateTimeFormat("en-GB", { timeZone: BOGOTA_TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const fmtWeekday = new Intl.DateTimeFormat("en-US", { timeZone: BOGOTA_TZ, weekday: "short" });
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export const dayKey = (value, timeZone = BOGOTA_TZ) => {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
};
export const timeKey = (value) => {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "00:00";
  return fmtTime.format(d).replace(/^24:/, "00:");
};
export const weekday = (value) => WD[fmtWeekday.format(value instanceof Date ? value : new Date(value))] ?? 0;
export const formattedDateTime = (value) => {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("es-CO", { timeZone: BOGOTA_TZ, dateStyle: "short", timeStyle: "short" }).format(d);
};
export const maskChatId = (chatId) => chatId ? `••••${String(chatId).slice(-4)}` : "—";

const minutesOf = (hhmm) => {
  const [h = 0, m = 0] = String(hhmm || "00:00").split(":").map(Number);
  return (clamp(h, 0, 23) * 60) + clamp(m, 0, 59);
};

export function inTimeWindow(localTime = "00:00", start = "18:00", windowMinutes = 60) {
  const diff = (minutesOf(localTime) - minutesOf(start) + 1440) % 1440;
  return diff >= 0 && diff < windowMinutes;
}

export const isLinkCode = (code) => /^[A-F0-9]{12}$/.test(String(code || "").trim().toUpperCase());
export const idempotencyKey = (kind, studentId, scope = "") => `${kind}:${studentId}:${scope}`.toLowerCase();

export function practiceMessage({ studentName = "Estudiante", area = "Mixta", total = 0, correct = 0, seconds = 0, completedAt = new Date() } = {}) {
  const p = percent(Number(correct) || 0, Number(total) || 0);
  return `📚 ${studentName} terminó ${area}.\n\n✅ Resultado: ${correct}/${total}\n📊 Aciertos: ${p} % (no es puntaje ICFES)\n⏱️ Tiempo: ${formatMinutes(seconds)}\n🗓️ ${formattedDateTime(completedAt)}\n\n¡Buen trabajo! Sigue practicando para mejorar.`;
}
export const dailyMessage = (name = "Estudiante") => `⏰ ¡Hora de practicar!\n\n${name}, todavía no has realizado tu práctica de hoy.\n\nSolo necesitas 20 minutos para seguir avanzando en tu preparación Saber 11.\n\n¡Vamos!`;
export const inactivityMessage = (name = "Estudiante", days = 3) => `⚠️ ¡Hace ${days} días que no practicas!\n\n${name}, llevas ${days} días sin realizar actividades en ICFES Coach AI.\n\nRetoma tu preparación hoy. La constancia es fundamental para mejorar tus resultados.`;

function weekBounds(now = new Date()) {
  const key = dayKey(now);
  const [y, m, d] = key.split("-").map(Number);
  const anchor = new Date(Date.UTC(y, m - 1, d, 12));
  const isoDow = (anchor.getUTCDay() + 6) % 7;
  const shift = (days) => {
    const x = new Date(anchor);
    x.setUTCDate(x.getUTCDate() + days);
    return dayKey(x);
  };
  return { start: shift(-isoDow), end: shift(6 - isoDow), prevStart: shift(-isoDow - 7), prevEnd: shift(-1 - isoDow), today: key };
}
const between = (key, from, to) => !!key && key >= from && key <= to;

/** Resumen semanal calculado únicamente con datos reales entregados por el servidor. */
export function weeklySummary(attempts = [], answers = [], { now = new Date(), names = {} } = {}) {
  const w = weekBounds(now);
  const cur = attempts.filter((a) => between(dayKey(a.completed_at), w.start, w.end));
  const prev = attempts.filter((a) => between(dayKey(a.completed_at), w.prevStart, w.prevEnd));
  const curRows = answers.filter((a) => between(dayKey(a.created_at || a.completed_at), w.start, w.end));
  const answered = curRows.length || cur.reduce((s, a) => s + (Number(a.total_questions) || 0), 0);
  const correct = curRows.length
    ? curRows.filter((a) => a.is_correct).length
    : cur.reduce((s, a) => s + (Number(a.correct_count) || 0), 0);
  const pctNow = percent(correct, answered);
  const prevTotal = prev.reduce((s, a) => s + (Number(a.total_questions) || 0), 0);
  const prevCorrect = prev.reduce((s, a) => s + (Number(a.correct_count) || 0), 0);
  const prevPct = percent(prevCorrect, prevTotal);
  const byArea = new Map();
  for (const r of curRows) {
    const k = r.subject_id || r.area;
    if (!k) continue;
    const e = byArea.get(k) || { area: k, total: 0, correct: 0 };
    e.total++; if (r.is_correct) e.correct++; byArea.set(k, e);
  }
  const areas = [...byArea.values()].map((a) => ({ ...a, percent: percent(a.correct, a.total) })).sort((a, b) => a.percent - b.percent || b.total - a.total);
  const weak = areas.filter((a) => a.total >= 2).slice(0, 3);
  const enough = answered >= 4 && cur.length >= 1;
  return {
    weekStart: w.start, weekEnd: w.end, previousStart: w.prevStart, previousEnd: w.prevEnd,
    practices: cur.length, answered, correct, percent: pctNow,
    previousPractices: prev.length, previousPercent: prevTotal ? prevPct : null,
    delta: prevTotal ? Math.round((pctNow - prevPct) * 10) / 10 : null,
    areas, weak, enough,
    recommendation: weak.length
      ? `Dedica más tiempo a ${names[weak[0].area] || weak[0].area} durante la próxima semana.`
      : enough ? "Mantén una práctica mixta diaria para conservar el ritmo." : "Completa al menos una práctica para obtener una recomendación personalizada.",
  };
}

export function weeklyMessage(summary, name = "Estudiante") {
  const head = `📊 RESUMEN SEMANAL — ${String(name).toUpperCase()}`;
  if (!summary.enough) return `${head}\n\nAún no hay suficientes datos esta semana (${summary.practices} práctica(s), ${summary.answered} pregunta(s)). Completa una práctica de 20 minutos para recibir tu resumen.`;
  const areas = summary.areas.map((a) => `• ${a.area}: ${a.percent} % (${a.correct}/${a.total})`).join("\n") || "• Sin detalle por área";
  const weak = summary.weak.length ? summary.weak.map((a, i) => `${i + 1}. ${a.area} (${a.percent} %)`).join("\n") : "• Ninguna con datos suficientes";
  const cmp = summary.delta == null
    ? "Sin datos de la semana anterior."
    : `Semana anterior: ${summary.previousPercent} % (${summary.previousPractices} práctica(s)). Cambio: ${summary.delta > 0 ? "+" : ""}${summary.delta} puntos.`;
  return `${head}\n\nPrácticas realizadas: ${summary.practices}\nPreguntas respondidas: ${summary.answered}\nPorcentaje general de aciertos: ${summary.percent} % (no es puntaje ICFES)\n\nRESULTADOS POR ÁREA:\n${areas}\n\n⚠️ ÁREAS QUE NECESITAN REFUERZO:\n${weak}\n\n${cmp}\n\n🎯 Recomendación: ${summary.recommendation}\n\n¡Sigue avanzando!`;
}

export function normalizePrefs(patch = {}) {
  const out = {};
  for (const k of ["enabled", "practice_enabled", "daily_enabled", "inactivity_enabled", "weekly_enabled"]) {
    if (k in patch) out[k] = !!patch[k];
  }
  if (patch.reminder_local_time) out.reminder_local_time = String(patch.reminder_local_time).slice(0, 5);
  if (patch.weekly_local_time) out.weekly_local_time = String(patch.weekly_local_time).slice(0, 5);
  if ("weekly_weekday" in patch) out.weekly_weekday = clamp(Math.round(Number(patch.weekly_weekday) || 0), 0, 6);
  if (patch.timezone) out.timezone = String(patch.timezone).slice(0, 64);
  return out;
}
