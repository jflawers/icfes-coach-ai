import test from "node:test";
import assert from "node:assert/strict";
import { BANK, SUBJECTS } from "../questions.js";
import { EXAM_STRUCTURE } from "../exam-structure.js";
import * as E from "../engine.js";
import { createDemoApi } from "../demo-api.js";

const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
const seeded = (seed = 1) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test("banco: 4 opciones, clave válida, ids únicos, campos completos", () => {
  assert.equal(new Set(BANK.map((q) => q.id)).size, BANK.length);
  for (const q of BANK) {
    assert.equal(q.opts.length, 4, q.id); assert.ok(q.a >= 0 && q.a <= 3, q.id);
    assert.equal(new Set(q.opts).size, 4, `opciones repetidas en ${q.id}`);
    for (const f of ["competency", "component", "difficulty", "why", "q"]) assert.ok(q[f], `${q.id}.${f}`);
    assert.ok(SUBJECTS.some((s) => s.id === q.area), q.id);
  }
});

test("calificación: aciertos, sin responder y respuestas inválidas", () => {
  const qs = BANK.slice(0, 4);
  const ans = { [qs[0].id]: E.correctLetter(qs[0]), [qs[1].id]: "Z", [qs[2].id]: E.LETTERS[(qs[2].a + 1) % 4] };
  const g = E.grade(qs, ans);
  assert.equal(g.correct, 1); assert.equal(g.total, 4); assert.equal(g.answered, 2); assert.equal(g.unanswered, 2); assert.equal(g.percent, 25);
});
test("porcentaje: redondeo a un decimal y total cero", () => {
  assert.equal(E.percent(2, 3), 66.7); assert.equal(E.percent(0, 0), 0); assert.equal(E.percent(10, 10), 100);
});

test("Leitner: acierto sube de caja (máx 5), fallo vuelve a 1", () => {
  assert.equal(E.nextBox(undefined, true), 1); assert.equal(E.nextBox(3, true), 4); assert.equal(E.nextBox(5, true), 5); assert.equal(E.nextBox(4, false), 1);
  const now = new Date("2026-12-01T10:00:00Z");
  assert.equal(E.nextReview(1, now).toISOString().slice(0, 10), "2026-12-02");
  assert.equal(E.nextReview(5, now).toISOString().slice(0, 10), "2026-12-31");
  const p = E.updateProgress({ box: 2, times_seen: 3, times_wrong: 1 }, false, now);
  assert.deepEqual([p.box, p.times_seen, p.times_wrong], [1, 4, 2]);
});

test("límites de tiempo y cantidad", () => {
  assert.equal(E.limitSeconds("daily"), 1200); assert.equal(E.limitSeconds("review", 999), 1200);
  assert.equal(E.limitSeconds("partial", 500), 7200); assert.equal(E.limitSeconds("full", 5), 1800);
  assert.equal(E.countFor("daily", 99), 12); assert.equal(E.countFor("partial", 1), 5);
  assert.throws(() => E.limitSeconds("x"));
});

test("selección diaria: respeta área, tope de 12 y presupuesto de 20 min", () => {
  const qs = E.pickQuestions(BANK, { kind: "daily", subject: "math", count: 12, budgetSeconds: 1200, minQuestions: 6, rng: seeded() });
  assert.ok(qs.length >= 6 && qs.length <= 8); assert.ok(qs.every((q) => q.area === "math"));
  assert.ok(qs.reduce((a, q) => a + q.secs, 0) <= 1200);
});
test("selección mixta: reparte entre las cinco áreas", () => {
  const qs = E.pickQuestions(BANK, { kind: "daily", count: 10, rng: seeded(3) });
  assert.equal(qs.length, 10); assert.equal(new Set(qs.map((q) => q.area)).size, 5);
});
test("selección prioriza preguntas menos vistas", () => {
  const progress = {}; BANK.filter((q) => q.area === "math").slice(0, 5).forEach((q) => (progress[q.id] = { times_seen: 4 }));
  const qs = E.pickQuestions(BANK, { kind: "daily", subject: "math", count: 3, progress, rng: seeded(5) });
  assert.ok(qs.every((q) => !progress[q.id]));
});
test("refuerzo: solo preguntas vencidas, las más atrasadas primero", () => {
  const now = new Date("2026-12-10T00:00:00Z");
  const progress = { m1: { next_review: "2026-12-01T00:00:00Z" }, m2: { next_review: "2026-12-05T00:00:00Z" }, m3: { next_review: "2026-12-20T00:00:00Z" } };
  const qs = E.pickQuestions(BANK, { kind: "review", count: 10, progress, now });
  assert.deepEqual(qs.map((q) => q.id), ["m1", "m2"]);
});

test("simulacro: conteos escalados y topados por el banco", () => {
  const avail = { math: 8, reading: 8, social: 8, science: 8, english: 8 };
  const s = E.scaledCounts(EXAM_STRUCTURE, avail, 0.25);
  assert.equal(s.counts.math, 8); assert.equal(s.counts.reading, 8); assert.equal(s.total, 40);
  assert.ok(s.minutes > 0 && s.minutes <= 540);
  const full = E.pickQuestions(BANK, { kind: "full", counts: s.counts, rng: seeded() });
  assert.equal(full.length, 40);
});

test("agregación y recomendación", () => {
  const rows = [{ s: "math", is_correct: true }, { s: "math", is_correct: false }, { s: "reading", is_correct: true }];
  const agg = E.aggregateBy(rows, (r) => r.s);
  assert.equal(agg[0].key, "math"); assert.equal(agg[0].percent, 50);
  const ids = ["math", "reading"];
  assert.equal(E.recommend({ bySubject: [], dueCount: 6, subjectIds: ids }).kind, "review");
  assert.equal(E.recommend({ bySubject: [], dueCount: 0, subjectIds: ids }).kind, "daily");
  const full = [{ key: "math", total: 10, percent: 60 }, { key: "reading", total: 10, percent: 90 }];
  assert.equal(E.recommend({ bySubject: full, dueCount: 1, subjectIds: ids }).subject, "math");
  const great = [{ key: "math", total: 10, percent: 90 }, { key: "reading", total: 10, percent: 95 }];
  assert.equal(E.recommend({ bySubject: great, dueCount: 0, subjectIds: ids }).subject, null);
});

test("cronómetro: nunca negativo y formato", () => {
  assert.equal(E.remainingSeconds(10_000, 20_000), 0); assert.equal(E.remainingSeconds(10_500, 10_000), 1);
  assert.equal(E.clock(65), "01:05"); assert.equal(E.clock(3725), "1:02:05");
});

test("CSV: escapa comillas y bloquea inyección de fórmulas", () => {
  assert.equal(E.csvCell('a,"b"'), '"a,""b"""'); assert.equal(E.csvCell("=1+1"), "'=1+1"); assert.equal(E.csvCell("@x"), "'@x");
  assert.equal(E.toCSV([{ a: 1, b: "x" }], [{ key: "a", label: "A" }, { key: "b", label: "B" }]), "A,B\r\n1,x");
});

test("demo API: flujo completo, reanudación, entrega automática por tiempo y repaso", async () => {
  let now = Date.parse("2026-12-08T10:00:00Z"); const st = mem();
  const api = createDemoApi(st, () => now);
  const p = await api.start({ kind: "daily", subject: "math" });
  assert.ok(p.questions.length >= 6); assert.ok(p.questions.every((q) => q.a === undefined), "no debe exponer la clave");
  await assert.rejects(api.start({ kind: "daily" }), /en curso/);
  await api.save(p.attempt_id, { answers: { [p.questions[0].id]: "B" }, times: {} });
  now += 60_000;
  const resumed = await api.getActive(); assert.equal(resumed.state.answers[p.questions[0].id], "B");
  // todas correctas
  const answers = {}; for (const q of p.questions) answers[q.id] = E.correctLetter(BANK.find((b) => b.id === q.id));
  const res = await api.submit(p.attempt_id, { answers, times: {} });
  assert.equal(res.attempt.percent_score, 100); assert.equal(res.review.length, p.questions.length);
  assert.equal((await api.attempts()).length, 1); assert.equal((await api.answers()).length, p.questions.length);
  // entrega idempotente
  const again = await api.submit(p.attempt_id, { answers: {} }); assert.equal(again.attempt.percent_score, 100);
  // segundo intento: se agota el tiempo sin entregar → se califica solo con lo guardado
  const p2 = await api.start({ kind: "daily", subject: "reading" });
  await api.save(p2.attempt_id, { answers: {}, times: {} });
  now += 21 * 60_000;
  assert.equal(await api.getActive(), null);
  const att = await api.attempts(); assert.equal(att.length, 2); assert.equal(att[0].percent_score, 0);
  // repaso: nada vencido hoy; tras 2 días hay vencidas
  assert.equal(await api.dueCount(), 0);
  now += 2 * 86_400_000; assert.ok((await api.dueCount()) > 0);
  const r = await api.start({ kind: "review" }); assert.ok(r.questions.length > 0);
});

test("demo API: entrega tardía (>90 s) usa el borrador guardado, no lo enviado", async () => {
  let now = Date.parse("2026-12-08T10:00:00Z"); const api = createDemoApi(mem(), () => now);
  const p = await api.start({ kind: "daily", subject: "math" });
  now += 20 * 60_000 + 120_000;
  const answers = {}; for (const q of p.questions) answers[q.id] = E.correctLetter(BANK.find((b) => b.id === q.id));
  const res = await api.submit(p.attempt_id, { answers });
  assert.equal(res.attempt.percent_score, 0);
});
