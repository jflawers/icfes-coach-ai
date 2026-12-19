import test from "node:test";
import assert from "node:assert/strict";
import { createDemoApi } from "../demo-api.js";
import { BANK, SUBJECTS } from "../questions.js";
import { EXAM_STRUCTURE } from "../exam-structure.js";
import * as E from "../engine.js";

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };

test("demo V3: el estudiante no puede leer datos de otro usuario", async () => {
  const storage = mem();
  const jero = createDemoApi(storage, () => Date.parse("2026-12-13T12:00:00Z"), "jero");
  const gina = createDemoApi(storage, () => Date.parse("2026-12-13T12:00:00Z"), "gina");
  const p = await jero.start({ kind: "daily", subject: "math" });
  const answers = {};
  for (const q of p.questions) answers[q.id] = E.correctLetter(BANK.find((b) => b.id === q.id));
  await jero.submit(p.attempt_id, { answers, times: {}, marked: [], current: 0 });
  assert.equal((await jero.attempts()).length, 1);
  await assert.rejects(jero.attempts("gina"), /permiso/);
  await assert.rejects(jero.answers("gina"), /permiso/);
  await assert.rejects(gina.review(p.attempt_id), /permiso/);
  assert.ok(await gina.attempts("gina"));
});

test("demo V3: interfaz de Telegram deshabilitada sin Supabase", async () => {
  const api = createDemoApi(mem(), () => Date.now(), "jero");
  const st = await api.telegramStatus();
  assert.equal(st.linked, false);
  assert.ok(st.reason.includes("Supabase"));
  assert.deepEqual(await api.telegramHistory(), []);
  await assert.rejects(api.telegramTest(), /Supabase/);
  assert.equal((await api.flushTelegram()).sent, 0);
});

test("demo V3: entrega idempotente y reanudación conservan el resultado", async () => {
  let now = Date.parse("2026-12-13T12:00:00Z");
  const api = createDemoApi(mem(), () => now, "jero");
  const p = await api.start({ kind: "daily", subject: "reading" });
  await api.save(p.attempt_id, { answers: { [p.questions[0].id]: "A" }, times: {}, marked: [1], current: 1 });
  now += 30_000;
  const active = await api.getActive();
  assert.equal(active.state.answers[p.questions[0].id], "A");
  assert.deepEqual(active.state.marked, [1]);
  const first = await api.submit(p.attempt_id, active.state);
  const second = await api.submit(p.attempt_id, { answers: {} });
  assert.equal(first.attempt.percent_score, second.attempt.percent_score);
  assert.equal((await api.attempts()).length, 1);
});

test("motor V3: simulacro parcial usa la misma lógica que el servidor", () => {
  const avail = { math: 3, reading: 8, social: 8, science: 8, english: 8 };
  const p = E.partialPlan(EXAM_STRUCTURE, avail, "math", 0.25);
  assert.equal(p.count, 3);
  assert.equal(p.minutes, 7);
  assert.deepEqual(E.partialPlan(EXAM_STRUCTURE, avail, "english", 99).count, 8);
});

test("motor V3: aciertos globales, racha y clamp seguro", () => {
  const attempts = [
    { completed_at: "2026-12-13T12:00:00Z", total_questions: 10, correct_count: 5 },
    { completed_at: "2026-12-12T12:00:00Z", total_questions: 100, correct_count: 90 },
    { completed_at: "2026-12-10T12:00:00Z", total_questions: 4, correct_count: 4 },
  ];
  const o = E.overallPercent(attempts);
  assert.deepEqual([o.total, o.correct, o.percent], [114, 99, 86.8]);
  assert.equal(E.streakDays(attempts.map((a) => a.completed_at), new Date("2026-12-13T20:00:00Z")), 2);
  assert.equal(E.clamp(Number.NaN, 5, 120), 5);
  assert.equal(SUBJECTS.length, 5);
});
