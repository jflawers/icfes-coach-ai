// Genera supabase/seed_questions.sql a partir de questions.js (una sola fuente de verdad).
// Uso: node tools/generate-seed.mjs
import { writeFileSync } from "node:fs";
import { BANK } from "../questions.js";
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const rows = BANK.map((b) =>
  `(${q(b.id)},${q(b.area)},${q(b.competency)},${q(b.component)},${q(b.difficulty)},${b.secs},${q(b.q)},${q(JSON.stringify(b.opts))}::jsonb,${q("ABCD"[b.a])},${q(b.why)},${q(b.source_type)},${q(b.source_reference)},true)`);
const sql = `-- Banco de preguntas ORIGINALES (no oficiales). Generado por tools/generate-seed.mjs. Re-ejecutable (actualiza por external_id).
insert into public.questions (external_id, subject_id, competency, component, difficulty, expected_seconds, statement, options, correct_option, explanation, source_type, source_reference, is_published)
values
${rows.join(",\n")}
on conflict (external_id) do update set
  subject_id=excluded.subject_id, competency=excluded.competency, component=excluded.component, difficulty=excluded.difficulty,
  expected_seconds=excluded.expected_seconds, statement=excluded.statement, options=excluded.options,
  correct_option=excluded.correct_option, explanation=excluded.explanation, source_type=excluded.source_type,
  source_reference=excluded.source_reference;
`;
writeFileSync(new URL("../supabase/seed_questions.sql", import.meta.url), sql);
console.log(`seed_questions.sql: ${BANK.length} preguntas`);
