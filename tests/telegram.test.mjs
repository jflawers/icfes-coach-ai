import test from "node:test";
import assert from "node:assert/strict";
import {
  BOGOTA_TZ, dayKey, timeKey, weekday, inTimeWindow, isLinkCode, idempotencyKey,
  practiceMessage, dailyMessage, inactivityMessage, weeklySummary, weeklyMessage,
  normalizePrefs, maskChatId, WEEKDAYS,
} from "../telegram-logic.js";

test("zona horaria de Colombia: día, hora y día de la semana", () => {
  assert.equal(dayKey("2026-12-14T02:30:00Z"), "2026-12-13");
  assert.equal(timeKey("2026-12-14T02:30:00Z"), "21:30");
  assert.equal(weekday("2026-12-13T12:00:00Z"), 0);
  assert.equal(BOGOTA_TZ, "America/Bogota");
  assert.equal(WEEKDAYS[0], "Domingo");
});

test("ventana horaria del recordatorio (una hora)", () => {
  assert.equal(inTimeWindow("18:00", "18:00"), true);
  assert.equal(inTimeWindow("18:59", "18:00"), true);
  assert.equal(inTimeWindow("17:59", "18:00"), false);
  assert.equal(inTimeWindow("19:00", "18:00"), false);
  assert.equal(inTimeWindow("06:01", "06:00"), true);
});

test("código de vinculación: solo 12 hexadecimales", () => {
  assert.equal(isLinkCode("a1b2c3d4e5f6"), true);
  assert.equal(isLinkCode(" A1B2C3D4E5F6 "), true);
  assert.equal(isLinkCode("abc"), false);
  assert.equal(isLinkCode("a1b2c3d4e5fz"), false);
});

test("claves de idempotencia estables y distintas por día/intento", () => {
  assert.equal(idempotencyKey("daily", "u1", "2026-12-14"), "daily:u1:2026-12-14");
  assert.notEqual(idempotencyKey("daily", "u1", "2026-12-14"), idempotencyKey("daily", "u1", "2026-12-15"));
  assert.notEqual(idempotencyKey("practice", "u1", "a1"), idempotencyKey("practice", "u1", "a2"));
});

test("mensaje de práctica contiene todos los datos y no dice puntaje oficial", () => {
  const m = practiceMessage({ studentName: "Jero", area: "Matemáticas", total: 12, correct: 9, seconds: 1080, completedAt: "2026-12-13T23:00:00Z" });
  for (const s of ["Jero", "Matemáticas", "9/12", "75 %", "18 min", "13/12/26"]) assert.ok(m.includes(s), m);
  assert.ok(!/puntaje oficial/i.test(m));
  assert.ok(m.includes("no es puntaje ICFES"));
});

test("recordatorios diario y de inactividad", () => {
  assert.ok(dailyMessage("Jero").includes("Jero, todavía no has realizado tu práctica de hoy."));
  const m = inactivityMessage("Jero", 3);
  assert.ok(m.includes("3 días"));
  assert.ok(m.includes("ICFES Coach AI"));
});

const attempts = [
  { completed_at: "2026-12-08T15:00:00Z", total_questions: 10, correct_count: 6, percent_score: 60 },
  { completed_at: "2026-12-11T15:00:00Z", total_questions: 10, correct_count: 8, percent_score: 80 },
  { completed_at: "2026-12-02T15:00:00Z", total_questions: 10, correct_count: 5, percent_score: 50 },
];
const answers = [
  { created_at: "2026-12-08T15:00:00Z", subject_id: "math", is_correct: false },
  { created_at: "2026-12-08T15:00:01Z", subject_id: "math", is_correct: true },
  { created_at: "2026-12-11T15:00:00Z", subject_id: "reading", is_correct: true },
  { created_at: "2026-12-11T15:00:01Z", subject_id: "reading", is_correct: true },
];

test("resumen semanal usa solo datos de la semana y compara con la anterior", () => {
  const s = weeklySummary(attempts, answers, { now: new Date("2026-12-13T12:00:00Z") });
  assert.equal(s.weekStart, "2026-12-07");
  assert.equal(s.weekEnd, "2026-12-13");
  assert.equal(s.practices, 2);
  assert.equal(s.answered, 4);
  assert.equal(s.percent, 75);
  assert.equal(s.previousPractices, 1);
  assert.equal(s.previousPercent, 50);
  assert.equal(s.delta, 25);
  assert.equal(s.weak[0].area, "math");
  assert.ok(s.enough);
});

test("resumen semanal con pocos datos lo indica claramente", () => {
  const s = weeklySummary([], [], { now: new Date("2026-12-13T12:00:00Z") });
  assert.equal(s.enough, false);
  assert.match(weeklyMessage(s, "Jero"), /Aún no hay suficientes datos/);
});

test("mensaje semanal incluye áreas, recomendación y comparación", () => {
  const s = weeklySummary(attempts, answers, { now: new Date("2026-12-13T12:00:00Z"), names: { math: "Matemáticas" } });
  const m = weeklyMessage(s, "jero");
  for (const part of ["RESUMEN SEMANAL — JERO", "Prácticas realizadas: 2", "Preguntas respondidas: 4", "Matemáticas", "Recomendación", "Cambio: +25 puntos"]) assert.ok(m.includes(part), m);
  assert.ok(!/puntaje oficial/i.test(m));
});

test("normalización de preferencias filtra claves desconocidas", () => {
  const p = normalizePrefs({ enabled: "true", daily_enabled: false, weekly_weekday: "9", reminder_local_time: "06:30:00", bot_token: "SECRETO" });
  assert.equal(p.enabled, true);
  assert.equal(p.daily_enabled, false);
  assert.equal(p.weekly_weekday, 6);
  assert.equal(p.reminder_local_time, "06:30");
  assert.ok(!("bot_token" in p));
});

test("chat_id se muestra enmascarado", () => {
  assert.equal(maskChatId(123456789), "••••6789");
  assert.equal(maskChatId(null), "—");
});
