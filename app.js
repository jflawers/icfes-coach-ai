import { CONFIG } from "./config.js";
import { SUBJECTS, BANK, SOURCE_LABELS } from "./questions.js";
import { EXAM_STRUCTURE, SCALE_OPTIONS } from "./exam-structure.js";
import * as E from "./engine.js";
import { createDemoApi, DEMO_USERS } from "./demo-api.js";
import { createCloudApi } from "./cloud-api.js";

const $ = (s) => document.querySelector(s);
const view = $("#view"), sessionArea = $("#session-area");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sname = (id) => SUBJECTS.find((s) => s.id === id)?.name || "Mixta";
const NAMES = Object.fromEntries(SUBJECTS.map((s) => [s.id, s.name]));
const fmtDate = (s) => (s ? new Date(s).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" }) : "—");
const localDay = (s) => new Date(s).toLocaleDateString("sv-SE");
const pct = (n) => `${Number(n || 0).toLocaleString("es-CO", { maximumFractionDigits: 1 })} %`;
const NOTE = "Porcentaje de aciertos en prácticas propias. No es un puntaje oficial del ICFES.";

// ───────── Modo (nube o demostración) ─────────
let sb = null, api = null, mode = "demo", cloudProblem = "";
const configured = CONFIG.supabaseUrl.startsWith("https://") && !CONFIG.supabaseUrl.includes("TU-PROYECTO") && CONFIG.supabaseAnonKey.length > 20 && !CONFIG.supabaseAnonKey.startsWith("TU_");
if (configured) {
  try {
    const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
    sb = createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey); api = createCloudApi(sb); mode = "cloud";
  } catch (e) { console.warn(e); cloudProblem = "No se pudo cargar Supabase; se muestra el modo demostración."; }
}
if (!api) api = createDemoApi(localStorage);

let user = null, profile = null, ex = null, startingExam = false, finishingExam = false;
const ctx = { studentId: null, filters: { from: "", to: "", subject: "" } };

// ───────── Utilidades de interfaz ─────────
function toast(msg, type = "info") {
  const t = $("#toast"); const el = document.createElement("div");
  el.className = `toast ${type}`; el.textContent = msg; t.appendChild(el); setTimeout(() => el.remove(), type === "warn" ? 7000 : 3500);
}
const setHero = (show) => $(".hero")?.classList.toggle("hidden", !show);
const loading = (m = "Cargando…") => (view.innerHTML = `<div class="card muted" role="status">${m}</div>`);
function mdLite(s) {
  const lines = esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").split(/\r?\n/); let out = "", list = false;
  for (const l of lines) {
    const m = l.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
    if (m) { if (!list) { out += "<ul>"; list = true; } out += `<li>${m[1]}</li>`; }
    else { if (list) { out += "</ul>"; list = false; } if (l.trim()) out += `<p>${l}</p>`; }
  }
  return out + (list ? "</ul>" : "");
}
function setSession() {
  sessionArea.innerHTML = user
    ? `<span class="small muted">${esc(profile?.display_name || user.email || "Usuario")} · ${profile?.role === "admin" ? "Acudiente" : "Estudiante"}</span> <button class="btn secondary" data-act="logout">Salir</button>`
    : `<span class="pill">${mode === "cloud" ? "Modo conectado" : "Modo demostración"}</span>`;
}
async function safe(fn) { try { return await fn(); } catch (e) { console.error(e); toast(e.message || "Ocurrió un error", "warn"); } }

// ───────── Autenticación ─────────
function renderLogin(msg = "") {
  user = null; profile = null; setSession(); setHero(true);
  view.innerHTML = `<div class="card form-card"><span class="pill">ACCESO</span><h2>Iniciar sesión</h2>
  <p class="muted">Ingresa con tu cuenta de estudiante o de acudiente.</p>
  ${cloudProblem ? `<div class="notice warn">${esc(cloudProblem)}</div>` : ""}
  <div class="field"><label for="email">Correo electrónico</label><input id="email" type="email" autocomplete="email" placeholder="correo@ejemplo.com"></div>
  <div class="field"><label for="password">Contraseña</label><input id="password" type="password" autocomplete="current-password" placeholder="Tu contraseña"></div>
  <div class="field signup-only hidden"><label for="dname">Nombre o alias (opcional)</label><input id="dname" maxlength="40" placeholder="Evita apellidos o documentos"></div>
  <div id="login-error" class="notice ${msg ? "" : "hidden"}" role="alert">${esc(msg)}</div>
  <button class="btn" style="width:100%;margin-top:10px" data-act="login">Ingresar</button>
  <p class="small muted">¿Primera vez? <button class="btn ghost" data-act="signup">Crear cuenta</button>${mode === "cloud" ? ` · <button class="btn ghost" data-act="forgot">Olvidé mi contraseña</button>` : ""}</p>
  ${mode === "demo" ? `<div class="notice">Modo demostración (sin Supabase): <b>jero@demo.co</b> / <b>jero123</b> · <b>gina@demo.co</b> / <b>gina123</b> · <b>jose@demo.co</b> / <b>jose123</b>. Los datos quedan solo en este navegador.</div>` : ""}</div>`;
}
const loginErr = (m) => { const e = $("#login-error"); if (e) { e.textContent = m; e.classList.remove("hidden"); } };
async function login() {
  const email = $("#email").value.trim().toLowerCase(), pass = $("#password").value;
  if (!email || !pass) return loginErr("Escribe tu correo y contraseña.");
  if (mode === "cloud") {
    const { data, error } = await sb.auth.signInWithPassword({ email, password: pass });
    if (error) return loginErr(/Invalid login/i.test(error.message) ? "Correo o contraseña incorrectos (o el correo aún no está confirmado)." : error.message);
    user = data.user; await loadProfile(); return route();
  }
  const du = DEMO_USERS.find((u) => u.email === email && u.password === pass);
  if (!du) return loginErr("Credenciales incorrectas. Usa una de las cuentas de demostración indicadas.");
  user = { id: du.id, email: du.email }; api = createDemoApi(localStorage, Date.now, du.id);
  profile = { role: "student", family: true, display_name: du.display_name };
  route();
}
async function signup() {
  if (mode !== "cloud") return loginErr("Para crear cuentas reales, configura primero Supabase (ver manual).");
  const email = $("#email").value.trim(), password = $("#password").value;
  $(".signup-only")?.classList.remove("hidden");
  if (!email) return loginErr("Escribe un correo y una contraseña de al menos 8 caracteres; luego pulsa «Crear cuenta» otra vez.");
  if (password.length < 8) return loginErr("La contraseña debe tener al menos 8 caracteres.");
  const display_name = ($("#dname").value.trim() || email.split("@")[0]).slice(0, 40);
  const { data, error } = await sb.auth.signUp({ email, password, options: { data: { display_name }, emailRedirectTo: location.origin + location.pathname } });
  if (error) return loginErr(error.message);
  loginErr(data.session ? "Cuenta creada. Ya puedes ingresar." : "Cuenta creada. Revisa tu correo para confirmarla y luego ingresa.");
}
async function forgot() {
  const email = $("#email").value.trim(); if (!email) return loginErr("Escribe tu correo y pulsa de nuevo «Olvidé mi contraseña».");
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  loginErr(error ? error.message : "Si el correo existe, recibirás un enlace para crear una nueva contraseña.");
}
function renderRecovery() {
  setHero(false);
  view.innerHTML = `<div class="card form-card"><h2>Nueva contraseña</h2><div class="field"><label for="np">Nueva contraseña (mínimo 8 caracteres)</label><input id="np" type="password" autocomplete="new-password"></div><button class="btn" data-act="setpass">Guardar</button></div>`;
}
async function loadProfile() {
  const { data, error } = await sb.from("profiles").select("*").eq("id", user.id).single();
  if (error || !data) {
    profile = { role: "student", display_name: user.email, family: false };
    toast("No se pudo cargar tu perfil; se aplicaron permisos mínimos de estudiante.", "warn");
    return;
  }
  profile = data;
}
async function logout() { if (mode === "cloud") await sb.auth.signOut(); cleanupExam(); user = null; profile = null; ctx.studentId = null; renderLogin(); }
function route() { setSession(); return profile?.role === "admin" ? renderAdmin() : renderStudent(); }

// ───────── Bloques de reporte (compartidos entre estudiante y acudiente) ─────────
function chart(attempts) {
  const pts = [...attempts].sort((a, b) => a.completed_at.localeCompare(b.completed_at)).slice(-30);
  if (pts.length < 2) return `<p class="muted small">Se necesitan al menos 2 intentos para ver la evolución.</p>`;
  const W = 600, H = 190, p = 30, x = (i) => p + (i * (W - 2 * p)) / (pts.length - 1), y = (v) => H - p - (v / 100) * (H - 2 * p);
  const grid = [0, 50, 100].map((v) => `<line x1="${p}" x2="${W - p}" y1="${y(v)}" y2="${y(v)}" class="grid-line"/><text x="2" y="${y(v) + 4}" class="axis">${v}</text>`).join("");
  const line = pts.map((a, i) => `${x(i)},${y(Number(a.percent_score || 0))}`).join(" ");
  const dots = pts.map((a, i) => `<circle cx="${x(i)}" cy="${y(Number(a.percent_score || 0))}" r="4" class="dot"><title>${esc(fmtDate(a.completed_at))} · ${esc(a.title)} · ${pct(a.percent_score)}</title></circle>`).join("");
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Evolución del porcentaje de aciertos">${grid}<polyline points="${line}" class="line"/>${dots}</svg>`;
}
function attemptsTable(rows) {
  return rows.length ? `<div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Tipo</th><th>Examen</th><th>Aciertos</th><th>Resultado</th><th>Tiempo</th><th class="no-print"></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${fmtDate(r.completed_at)}</td><td>${esc(E.KIND_LABELS[r.kind] || r.kind)}</td><td>${esc(r.title)}</td><td>${r.correct_count}/${r.total_questions}</td><td><b>${pct(r.percent_score)}</b></td><td>${Math.max(1, Math.round(r.duration_seconds / 60))} min</td><td class="no-print"><button class="btn ghost" data-act="review" data-id="${esc(r.id)}">Ver revisión</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="muted">Aún no hay intentos en este periodo.</p>`;
}
function reportBlock(attempts, answers) {
  const n = attempts.length, avg = n ? attempts.reduce((s, a) => s + Number(a.percent_score || 0), 0) / n : 0;
  const overall = E.overallPercent(attempts), streak = E.streakDays(attempts.map((a) => a.completed_at));
  const mins = Math.round(attempts.reduce((s, a) => s + (a.duration_seconds || 0), 0) / 60);
  const byArea = E.aggregateBy(answers, (a) => a.subject_id), byComp = E.aggregateBy(answers, (a) => (a.competency ? `${a.subject_id}||${a.competency}` : null));
  const bars = byArea.length ? byArea.map((a) => `<div class="bar-row"><span>${esc(sname(a.key))}</span><div class="progress" role="img" aria-label="${a.percent} % de aciertos"><span style="width:${a.percent}%"></span></div><b>${pct(a.percent)}</b></div>`).join("") : `<p class="muted small">Sin respuestas todavía.</p>`;
  const weak = byArea.slice(0, 3).map((a) => `<li>${esc(sname(a.key))}: ${pct(a.percent)} (${a.correct}/${a.total})</li>`).join("");
  const comp = byComp.length ? `<div class="table-wrap"><table><thead><tr><th>Área</th><th>Competencia</th><th>Respuestas</th><th>Aciertos</th></tr></thead><tbody>${byComp.map((c) => { const [s, k] = c.key.split("||"); return `<tr><td>${esc(sname(s))}</td><td style="white-space:normal">${esc(k)}</td><td>${c.total}</td><td><b>${pct(c.percent)}</b></td></tr>`; }).join("")}</tbody></table></div><p class="small muted">Ordenado de menor a mayor porcentaje: arriba están las competencias por reforzar. Con pocas respuestas (menos de 5) el dato es poco confiable.</p>` : "";
  return `<div class="grid six"><div class="card"><div class="stat">${n}</div><div class="stat-label">Prácticas completadas</div></div><div class="card"><div class="stat">${pct(avg)}</div><div class="stat-label">Promedio por práctica</div></div><div class="card"><div class="stat">${pct(overall.percent)}</div><div class="stat-label">Aciertos globales (${overall.correct}/${overall.total})</div></div><div class="card"><div class="stat">${streak}</div><div class="stat-label">Racha de días</div></div><div class="card"><div class="stat">${answers.length}</div><div class="stat-label">Respuestas registradas</div></div><div class="card"><div class="stat">${mins} min</div><div class="stat-label">Tiempo de práctica</div></div></div>
  <div class="grid two" style="margin-top:15px"><div class="card"><h3>Evolución</h3>${chart(attempts)}</div><div class="card"><h3>Desempeño por área</h3>${bars}${weak ? `<h4 style="margin-bottom:4px">Áreas a reforzar</h4><ul class="small">${weak}</ul>` : ""}</div></div>
  ${comp ? `<div class="card" style="margin-top:15px"><h3>Desempeño por competencia</h3>${comp}</div>` : ""}
  <p class="small muted" style="margin-top:10px">${NOTE} El promedio por práctica y los aciertos globales son medidas distintas.</p>`;
}
function downloadCSV(name, rows, cols) {
  const blob = new Blob(["\ufeff" + E.toCSV(rows, cols)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
let lastReport = { attempts: [], answers: [], who: "estudiante" };
const slug = (s) => String(s).normalize("NFD").replace(/[^\w]+/g, "_").toLowerCase().slice(0, 30) || "estudiante";
const TG_LABELS = { practice: "Práctica terminada", daily: "Recordatorio diario", inactivity: "Inactividad", weekly: "Resumen semanal", test: "Mensaje de prueba" };
const hhmm = (v) => String(v || "18:00").slice(0, 5);
const tgCheck = (v) => (v ? "checked" : "");

function telegramPanel(status = {}, history = [], studentId = "") {
  if (mode !== "cloud") return `<div class="card" style="margin-top:15px"><h3>Notificaciones de Telegram</h3><p class="small muted">${esc(status.reason || "Las notificaciones reales requieren Supabase y un bot de Telegram. El modo demostración sigue funcionando sin ellas.")}</p></div>`;
  const p = status.prefs || {};
  const sidAttr = esc(studentId || "");
  const rows = history.length ? history.map((h) => `<tr><td>${esc(TG_LABELS[h.kind] || h.kind)}</td><td><span class="pill ${h.status === "sent" ? "ok" : h.status === "failed" ? "warn" : ""}">${esc(h.status)}</span></td><td>${fmtDate(h.sent_at || h.created_at)}</td><td class="tg-msg">${esc(String(h.content || "").slice(0, 140))}${String(h.content || "").length > 140 ? "…" : ""}</td></tr>`).join("") : `<tr><td colspan="4" class="muted">Aún no hay mensajes registrados.</td></tr>`;
  return `<div class="card" style="margin-top:15px" id="tg-panel" data-student="${sidAttr}">
    <div class="between"><div><h3>Notificaciones por Telegram</h3><p class="small muted">Configuración real enviada desde Supabase. La clave del bot nunca se envía al navegador.</p></div>
    <span class="pill ${status.linked ? "ok" : "warn"}">${status.linked ? `Vinculado ${esc(status.chat_hint || "")}` : "Sin vincular"}</span></div>
    <div class="tg-grid">
      <div><label><input type="checkbox" id="tg-enabled" ${tgCheck(p.enabled)}> Activar notificaciones</label></div>
      <div><label><input type="checkbox" id="tg-practice" ${tgCheck(p.practice_enabled)}> Aviso al terminar práctica</label></div>
      <div><label><input type="checkbox" id="tg-daily" ${tgCheck(p.daily_enabled)}> Recordatorio diario</label></div>
      <div><label><input type="checkbox" id="tg-inactivity" ${tgCheck(p.inactivity_enabled)}> Alerta de 3 días de inactividad</label></div>
      <div><label><input type="checkbox" id="tg-weekly" ${tgCheck(p.weekly_enabled)}> Resumen semanal</label></div>
      <div class="field"><label for="tg-time">Hora recordatorio (Bogotá)</label><input id="tg-time" type="time" value="${esc(hhmm(p.reminder_local_time))}"></div>
      <div class="field"><label for="tg-weekly-time">Hora resumen semanal</label><input id="tg-weekly-time" type="time" value="${esc(hhmm(p.weekly_local_time))}"></div>
      <div class="field"><label for="tg-weekday">Día del resumen</label><select id="tg-weekday">${["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"].map((d, i) => `<option value="${i}" ${Number(p.weekly_weekday) === i ? "selected" : ""}>${d}</option>`).join("")}</select></div>
    </div>
    <div class="row no-print" style="margin-top:12px"><button class="btn secondary" data-act="tg-save-prefs" data-student="${sidAttr}">Guardar preferencias</button>
      <button class="btn secondary" data-act="tg-link-code" data-student="${sidAttr}">Generar código de vinculación</button>
      ${status.linked ? `<button class="btn danger" data-act="tg-unlink" data-student="${sidAttr}">Desvincular Telegram</button>` : ""}
      <button class="btn secondary" data-act="tg-test" data-student="${sidAttr}" ${status.linked ? "" : "disabled"}>Enviar mensaje de prueba</button></div>
    <div id="tg-code-box"></div>
    <p class="small muted" style="margin-top:10px">Zona horaria fija: America/Bogota. ${status.linked && status.username ? `Usuario de Telegram: @${esc(status.username)}.` : "Vincula tu cuenta enviando el código al bot."}</p>
    <h4 style="margin-top:16px"> Historial de notificaciones</h4>
    <div class="table-wrap"><table><thead><tr><th>Tipo</th><th>Estado</th><th>Fecha</th><th>Contenido</th></tr></thead><tbody>${rows}</tbody></table></div>
  </div>`;
}

// ───────── Panel del estudiante ─────────
async function renderStudent() {
  setHero(true); loading();
  try {
    const [active, attempts, answers, due, avail, guardians, fam, tgStatus, tgHistory] = await Promise.all([api.getActive(), api.attempts(user.id), api.answers(user.id), api.dueCount(user.id), api.bankCounts(), api.guardians(), api.family(), api.telegramStatus?.(user.id) || { linked: false }, api.telegramHistory?.(user.id, 10) || []]);
    const famData = fam.length > 1 ? await Promise.all(fam.map(async (m) => ({ m, at: await api.attempts(m.id) }))) : [];
    lastReport = { attempts, answers, who: profile?.display_name || "estudiante" };
    const rec = E.recommend({ bySubject: E.aggregateBy(answers.slice(0, 300), (a) => a.subject_id), dueCount: due, subjectIds: SUBJECTS.map((s) => s.id), names: NAMES });
    const recLabel = rec.kind === "review" ? "Refuerzo de errores" : `Práctica diaria · ${sname(rec.subject)}`;
    const avgSim = (k) => E.scaledCounts(EXAM_STRUCTURE, avail, k);
    view.innerHTML = `
    ${active ? `<div class="card banner"><div><b>Tienes un examen en curso:</b> ${esc(active.title)}<br><span class="small muted">Se guardó tu avance. Puedes continuar o entregarlo tal como está.</span></div><div class="row"><button class="btn" data-act="resume">Continuar</button><button class="btn secondary" data-act="submit-active">Entregar ahora</button></div></div>` : ""}
    <div class="section-head"><div><h2>¡Hola, ${esc(profile?.display_name || "estudiante")}!</h2><p class="muted">Tu objetivo: aprender un poco cada día. Una práctica diaria dura 20 minutos.</p></div></div>
    <div class="card reco"><div><span class="pill">RECOMENDADA PARA HOY</span><h3>${esc(recLabel)}</h3><p>${esc(rec.reason)}</p></div><button class="btn" data-act="${rec.kind === "review" ? "start-review" : "start-daily"}" ${rec.subject ? `data-subject="${esc(rec.subject)}"` : ""} ${active ? "disabled" : ""}>Empezar (20 min)</button></div>
    <div class="section-head"><div><h2>Práctica diaria · 20 minutos</h2><p class="muted">Entre 6 y 12 preguntas según su dificultad y tiempo esperado.</p></div><div class="row"><button class="btn secondary" data-act="start-daily" ${active ? "disabled" : ""}>Práctica mixta</button><button class="btn secondary" data-act="start-review" ${active || !due ? "disabled" : ""} title="Preguntas que toca repasar según la repetición espaciada">Refuerzo de errores${due ? ` (${due})` : ""}</button></div></div>
    <div class="grid">${SUBJECTS.map((s) => `<article class="card"><div class="area-icon">${s.icon}</div><h3>${s.name}</h3><p>${s.desc}</p><button class="btn" data-act="start-daily" data-subject="${s.id}" ${active ? "disabled" : ""}>Iniciar 20 min</button></article>`).join("")}</div>
    <div class="section-head"><div><h2>Simulacros</h2><p class="muted">Más largos que la práctica diaria. Su tamaño depende del banco de preguntas disponible.</p></div></div>
    <div class="grid two">
      <div class="card"><h3>Simulacro parcial (un área)</h3><div class="field"><label for="sim-area">Área</label><select id="sim-area">${SUBJECTS.map((s) => `<option value="${s.id}">${s.name}</option>`).join("")}</select></div><div class="field"><label for="sim-scale">Tamaño</label><select id="sim-scale">${SCALE_OPTIONS.map((o) => `<option value="${o.value}">${o.label}</option>`).join("")}</select></div><p class="small muted" id="sim-info"></p><button class="btn" data-act="start-partial" ${active ? "disabled" : ""}>Iniciar simulacro parcial</button></div>
      <div class="card"><h3>Simulacro completo (cinco áreas)</h3><div class="field"><label for="full-scale">Tamaño</label><select id="full-scale">${SCALE_OPTIONS.map((o) => `<option value="${o.value}">${o.label}</option>`).join("")}</select></div><p class="small muted" id="full-info"></p><p class="small muted">${esc(EXAM_STRUCTURE.reference)}</p><button class="btn" data-act="start-full" ${active ? "disabled" : ""}>Iniciar simulacro completo</button></div>
    </div>
    <div class="section-head"><h2>Mi progreso</h2><div class="row"><button class="btn secondary" data-act="ai-plan">Plan semanal con IA</button><button class="btn ghost" data-act="csv-attempts">CSV</button><button class="btn ghost" data-act="pdf">PDF</button></div></div>
    <div id="ai-result"></div>
    ${reportBlock(attempts, answers)}
    <div class="section-head"><h2>Historial reciente</h2></div><div class="card">${attemptsTable(attempts.slice(0, 8))}</div>
    ${famData.length ? `<div class="section-head"><div><h2>Resultados de todos</h2><p class="muted">Jero, Gina y Jose pueden consultar los resultados de los demás.</p></div></div><div class="card"><div class="table-wrap"><table><thead><tr><th>Persona</th><th>Intentos</th><th>Promedio de aciertos</th><th>Último intento</th><th></th></tr></thead><tbody>${famData.map(({ m, at }) => `<tr><td><b>${esc(m.display_name)}</b>${m.id === user.id ? " (tú)" : ""}</td><td>${at.length}</td><td>${at.length ? pct(at.reduce((s, a) => s + Number(a.percent_score || 0), 0) / at.length) : "—"}</td><td>${at[0] ? `${esc(at[0].title)} · ${pct(at[0].percent_score)}<br><span class="small muted">${fmtDate(at[0].completed_at)}</span>` : "—"}</td><td><button class="btn secondary" data-act="family-view" data-id="${esc(m.id)}">Ver detalle</button></td></tr>`).join("")}</tbody></table></div></div>` : ""}
    ${mode === "cloud" ? `<div class="section-head"><h2>Compartir con mi acudiente</h2></div><div class="card"><p class="muted">Tu acudiente solo verá tus resultados si tú le compartes un código. Puedes dejar de compartir cuando quieras.</p>${guardians.length ? guardians.map((g) => `<p>Acudiente vinculado: <b>${esc(g.display_name)}</b> <button class="btn danger" data-act="unlink" data-g="${esc(g.id)}">Dejar de compartir</button></p>`).join("") : `<p class="small muted">Aún no has vinculado a nadie.</p>`}<button class="btn secondary" data-act="link-code">Generar código para mi acudiente</button><div id="code-box"></div></div>` : ""}
    <div class="section-head"><h2>Notificaciones</h2></div>
    ${telegramPanel(tgStatus, tgHistory, user.id)}`;
    const upd = () => {
      const a = $("#sim-area"), s = $("#sim-scale"), f = $("#full-scale"); if (!a) return;
      const pc = Math.min(Math.round((EXAM_STRUCTURE.questions[a.value] || 0) * Number(s.value)), avail[a.value] || 0);
      $("#sim-info").textContent = pc ? `${pc} preguntas · ${Math.ceil((pc * EXAM_STRUCTURE.totalMinutes) / Object.values(EXAM_STRUCTURE.questions).reduce((x, y) => x + y, 0))} min (limitado por el banco: ${avail[a.value] || 0} disponibles).` : "No hay preguntas disponibles en esta área.";
      const t = avgSim(Number(f.value)); $("#full-info").textContent = t.total ? `${t.total} preguntas · ${t.minutes} min (limitado por el banco).` : "No hay preguntas disponibles.";
    };
    view.onchange = (e) => { if (["sim-area", "sim-scale", "full-scale"].includes(e.target.id)) upd(); }; upd();
    window.__active = active;
  } catch (e) { view.innerHTML = `<div class="notice warn">${esc(e.message)}</div><p><button class="btn" data-act="home">Reintentar</button></p>`; }
}

// ───────── Resultados de otra persona del grupo familiar ─────────
async function renderMember(id) {
  setHero(false); loading();
  const fam = await api.family(), m = fam.find((x) => x.id === id) || { display_name: "Estudiante" };
  const [attempts, answers] = await Promise.all([api.attempts(id), api.answers(id)]);
  lastReport = { attempts, answers, who: m.display_name };
  view.innerHTML = `<div class="section-head"><div><span class="eyebrow" style="color:var(--blue)">RESULTADOS</span><h2>${esc(m.display_name)}${id === user.id ? " (tú)" : ""}</h2><p class="muted">Solo lectura: puedes consultar, no modificar.</p></div><div class="row no-print"><button class="btn ghost" data-act="csv-attempts">CSV</button><button class="btn ghost" data-act="pdf">PDF</button><button class="btn" data-act="home">Volver</button></div></div>${reportBlock(attempts, answers)}<div class="section-head"><h2>Intentos</h2></div><div class="card">${attemptsTable(attempts)}</div>`;
}

// ───────── Panel del acudiente (admin) ─────────
async function renderAdmin() {
  setHero(false); loading();
  try {
    const students = await api.students();
    const redeemBox = mode === "cloud" ? `<div class="card" style="margin-bottom:15px"><h3>Vincular un estudiante</h3><p class="muted small">Pídele al estudiante que genere un código en su panel («Compartir con mi acudiente») y escríbelo aquí.</p><div class="row"><input id="code" maxlength="8" placeholder="Código de 8 caracteres" style="padding:11px;border:1px solid var(--line);border-radius:10px;text-transform:uppercase"><button class="btn" data-act="redeem">Vincular</button></div></div>` : "";
    if (!students.length) { view.innerHTML = `<div class="section-head"><div><h2>Seguimiento académico</h2></div></div>${redeemBox}<div class="notice">Todavía no tienes estudiantes vinculados.</div>`; return; }
    if (!students.some((s) => s.id === ctx.studentId)) ctx.studentId = students[0].id;
    const st = students.find((s) => s.id === ctx.studentId);
    const [at0, an0, tgStatus, tgHistory] = await Promise.all([api.attempts(ctx.studentId), api.answers(ctx.studentId), api.telegramStatus?.(ctx.studentId) || { linked: false }, api.telegramHistory?.(ctx.studentId, 10) || []]);
    const f = ctx.filters;
    const attempts = at0.filter((a) => (!f.from || localDay(a.completed_at) >= f.from) && (!f.to || localDay(a.completed_at) <= f.to) && (!f.subject || a.subject_id === f.subject));
    const answers = an0.filter((a) => (!f.from || localDay(a.created_at) >= f.from) && (!f.to || localDay(a.created_at) <= f.to) && (!f.subject || a.subject_id === f.subject));
    lastReport = { attempts, answers, who: st.display_name };
    view.innerHTML = `<div class="section-head"><div><span class="eyebrow" style="color:var(--blue)">PANEL DEL ACUDIENTE</span><h2>Seguimiento de ${esc(st.display_name)}</h2><p class="muted">Solo ves a los estudiantes que se vincularon contigo.</p></div><div class="row no-print"><button class="btn secondary" data-act="ai-plan">Plan semanal con IA</button><button class="btn ghost" data-act="csv-attempts">CSV intentos</button><button class="btn ghost" data-act="csv-detail">CSV detalle</button><button class="btn ghost" data-act="pdf">Informe PDF</button></div></div>
    <div class="print-only"><p><b>Informe de ${esc(st.display_name)}</b> · generado el ${fmtDate(new Date())}</p></div>
    <div class="card no-print" style="margin-bottom:15px"><div class="filters">
      <div class="field"><label for="f-student">Estudiante</label><select id="f-student">${students.map((s) => `<option value="${esc(s.id)}" ${s.id === ctx.studentId ? "selected" : ""}>${esc(s.display_name)}</option>`).join("")}</select></div>
      <div class="field"><label for="f-from">Desde</label><input id="f-from" type="date" value="${esc(f.from)}"></div>
      <div class="field"><label for="f-to">Hasta</label><input id="f-to" type="date" value="${esc(f.to)}"></div>
      <div class="field"><label for="f-subject">Área</label><select id="f-subject"><option value="">Todas</option>${SUBJECTS.map((s) => `<option value="${s.id}" ${f.subject === s.id ? "selected" : ""}>${s.name}</option>`).join("")}</select></div></div>
      <p class="small muted">El filtro por área incluye prácticas de esa área y, en el detalle por competencia, las preguntas de esa área dentro de prácticas mixtas.</p></div>
    <div id="ai-result"></div>
    ${reportBlock(attempts, answers)}
    <div class="section-head"><h2>Intentos</h2></div><div class="card">${attemptsTable(attempts)}</div>
    <div class="no-print" style="margin-top:20px">${redeemBox}</div>
    <div class="section-head"><h2>Notificaciones de ${esc(st.display_name)}</h2></div>
    ${telegramPanel(tgStatus, tgHistory, ctx.studentId)}`;
    view.onchange = (e) => {
      const id = e.target.id; if (!id?.startsWith("f-")) return;
      if (id === "f-student") ctx.studentId = e.target.value; else ctx.filters = { ...ctx.filters, [{ "f-from": "from", "f-to": "to", "f-subject": "subject" }[id]]: e.target.value };
      renderAdmin();
    };
  } catch (e) { view.innerHTML = `<div class="notice warn">${esc(e.message)}</div><p><button class="btn" data-act="home">Reintentar</button></p>`; }
}

// ───────── Examen ─────────
const stateObj = () => ({ answers: ex.answers, times: ex.times, marked: [...ex.marked], current: ex.current });
async function startExam(o) {
  if (startingExam) return;
  startingExam = true;
  try { const p = await api.start(o); if (p) runExam(p); }
  catch (e) { toast(e.message || "No se pudo iniciar la práctica", "warn"); }
  finally { startingExam = false; }
}
function runExam(p) {
  cleanupExam();
  ex = { id: p.attempt_id, title: p.title, kind: p.kind, questions: p.questions, limit: p.limit_seconds, deadline: new Date(p.started_at).getTime() + p.limit_seconds * 1000,
    answers: { ...(p.state?.answers || {}) }, times: { ...(p.state?.times || {}) }, marked: new Set(p.state?.marked || []),
    current: Math.min(Math.max(p.state?.current || 0, 0), p.questions.length - 1), submitting: false, ticks: 0, saveTimer: null, dirty: false };
  setHero(false); renderQuestion(); tick(false);
  ex.timer = setInterval(tick, 1000);
  window.addEventListener("beforeunload", warnLeave); window.addEventListener("pagehide", saveNow); document.addEventListener("keydown", onKey); document.addEventListener("visibilitychange", onVisible);
}
function cleanupExam() {
  if (ex) { clearInterval(ex.timer); clearTimeout(ex.saveTimer); }
  window.removeEventListener("beforeunload", warnLeave); window.removeEventListener("pagehide", saveNow); document.removeEventListener("keydown", onKey); document.removeEventListener("visibilitychange", onVisible); ex = null;
}
const warnLeave = (e) => { if (ex && !ex.submitting) { e.preventDefault(); e.returnValue = ""; } };
const onVisible = () => { if (!document.hidden) tick(false); };
function onKey(e) {
  if (!ex || ex.submitting || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  const k = e.key.toLowerCase(), i = "abcd".indexOf(k) >= 0 ? "abcd".indexOf(k) : "1234".indexOf(k);
  if (i >= 0) { pick(E.LETTERS[i]); }
  else if (e.key === "ArrowRight" && ex.current < ex.questions.length - 1) { ex.current++; renderQuestion(); queueSave(); }
  else if (e.key === "ArrowLeft" && ex.current > 0) { ex.current--; renderQuestion(); queueSave(); }
}
function tick(count = true) {
  if (!ex || ex.submitting) return;
  const rem = E.remainingSeconds(ex.deadline, Date.now()), t = $("#timer");
  if (t) { t.textContent = E.clock(rem); t.classList.toggle("danger", rem <= 60); }
  if (count) { const q = ex.questions[ex.current]; ex.times[q.id] = (ex.times[q.id] || 0) + 1; if (++ex.ticks % 20 === 0) saveNow(); }
  if (rem <= 0) finishExam(true);
}
function queueSave() { if (!ex) return; ex.dirty = true; clearTimeout(ex.saveTimer); ex.saveTimer = setTimeout(saveNow, 700); }
async function saveNow() {
  if (!ex || ex.submitting) return;
  const ind = $("#save-ind");
  try { await api.save(ex.id, stateObj()); ex.dirty = false; if (ind) ind.textContent = "Avance guardado"; }
  catch { if (ind) ind.textContent = "Sin conexión: se reintentará"; }
}
function pick(letter) { const q = ex.questions[ex.current]; ex.answers[q.id] = letter; queueSave(); renderQuestion(); }
function renderQuestion() {
  const q = ex.questions[ex.current], n = ex.questions.length, rem = E.remainingSeconds(ex.deadline, Date.now());
  const answered = Object.keys(ex.answers).filter((id) => ex.questions.some((x) => x.id === id)).length;
  view.innerHTML = `<div class="between" style="margin-bottom:15px"><div><span class="eyebrow" style="color:var(--blue)">${esc(ex.title)}</span><h2 style="margin:5px 0">Pregunta ${ex.current + 1} de ${n}</h2></div><div class="card" style="padding:10px 16px;text-align:center"><div class="tag">TIEMPO RESTANTE</div><div class="timer ${rem <= 60 ? "danger" : ""}" id="timer" role="timer">${E.clock(rem)}</div></div></div>
  <div class="question-layout"><div class="card"><div class="between"><span class="pill">${esc(sname(q.area))} · ${esc(q.competency || "")}</span><span class="tag">Dificultad ${esc(q.difficulty || "")}</span></div>
  <div class="question-text">${esc(q.q)}</div>
  <div role="radiogroup" aria-label="Opciones de respuesta">${q.opts.map((o, i) => `<button type="button" role="radio" aria-checked="${ex.answers[q.id] === E.LETTERS[i]}" class="option ${ex.answers[q.id] === E.LETTERS[i] ? "selected" : ""}" data-act="pick" data-l="${E.LETTERS[i]}"><span class="letter">${E.LETTERS[i]}</span><span>${esc(o)}</span></button>`).join("")}</div>
  <div class="between" style="margin-top:20px"><button class="btn secondary" data-act="prev" ${ex.current === 0 ? "disabled" : ""}>Anterior</button><div class="row"><button class="btn ghost" data-act="mark">${ex.marked.has(ex.current) ? "Quitar marca" : "Marcar para revisar"}</button><button class="btn" data-act="${ex.current === n - 1 ? "finish" : "next"}">${ex.current === n - 1 ? "Revisar y entregar" : "Siguiente"}</button></div></div>
  <p class="small muted" style="margin-top:12px">Atajos: A–D (o 1–4) para responder · ← → para navegar.</p></div>
  <aside class="card"><b>Hoja de respuestas</b><p class="small muted">Selecciona un número para volver a esa pregunta.</p><div class="qnav ${n > 30 ? "dense" : ""}">${ex.questions.map((x, i) => `<button data-act="goto" data-q="${i}" aria-label="Pregunta ${i + 1}" class="${ex.answers[x.id] ? "done" : ""} ${i === ex.current ? "current" : ""}">${i + 1}${ex.marked.has(i) ? "⚑" : ""}</button>`).join("")}</div>
  <p class="small muted">${answered} respondidas · ${n - answered} pendientes</p><p class="small muted" id="save-ind"></p><button class="btn secondary" style="width:100%" data-act="finish">Entregar examen</button><div class="notice" style="margin-top:10px">El resultado y las explicaciones aparecen al entregar. Si se acaba el tiempo, se entrega solo.</div></aside></div>`;
}
function confirmFinish() {
  const pending = ex.questions.length - Object.keys(ex.answers).filter((id) => ex.questions.some((x) => x.id === id)).length;
  if (confirm(`¿Entregar el examen? ${pending ? `Tienes ${pending} pregunta(s) sin responder (contarán como incorrectas).` : "Respondiste todas las preguntas."}`)) finishExam(false);
}
async function finishExam(auto) {
  if (!ex || ex.submitting || finishingExam) return;
  finishingExam = true; ex.submitting = true; clearInterval(ex.timer); clearTimeout(ex.saveTimer);
  loading("Guardando, entregando y calificando…");
  try {
    const state = stateObj();
    try { await api.save(ex.id, state); } catch { /* el servidor puede rechazar guardados fuera de plazo; se entrega de todos modos */ }
    const res = await api.submit(ex.id, state);
    cleanupExam(); finishingExam = false; showReview(res, { auto });
    if (mode === "cloud") api.flushTelegram?.().catch(() => {});
  } catch (e) {
    ex.submitting = false; finishingExam = false;
    ex.timer = setInterval(tick, 1000);
    view.innerHTML = `<div class="notice warn">No se pudo entregar: ${esc(e.message)}<br>Tus respuestas siguen guardadas en esta pantalla. Revisa tu conexión y reintenta.</div><p><button class="btn" data-act="retry-submit">Reintentar entrega</button></p>`;
    window.__retryAuto = auto;
  }
}

// ───────── Revisión ─────────
function showReview({ attempt: a, review }, opts = {}) {
  setHero(false); window.__review = { a, review };
  const byComp = E.aggregateBy(review, (r) => r.competency);
  const wrong = review.filter((r) => !r.is_correct);
  const byAreaWrong = E.aggregateBy(wrong, (r) => r.area);
  const pending = wrong.slice(0, 12).map((r) => `#${r.position} ${sname(r.area)}${r.competency ? ` · ${r.competency}` : ""}`).join(" · ");
  view.innerHTML = `<div class="card" style="text-align:center;padding:30px"><span class="pill">${esc(a.title)}</span><h2 style="font:800 28px Manrope">${opts.fromHistory ? "Revisión del intento" : "¡Examen entregado!"}</h2>
  <div class="stat" style="font-size:54px">${pct(a.percent_score)}</div><p class="muted">${a.correct_count} respuestas correctas de ${a.total_questions} · porcentaje de aciertos</p>
  <p class="small muted">${NOTE}</p>${opts.auto ? '<p class="notice warn">El tiempo terminó y el examen se entregó automáticamente.</p>' : ""}
  <div class="grid three-fixed" style="text-align:left;margin-top:20px"><div class="card"><div class="stat">${a.correct_count}</div><div class="stat-label">Aciertos</div></div><div class="card"><div class="stat">${a.total_questions - a.correct_count}</div><div class="stat-label">Por mejorar (incluye sin responder)</div></div><div class="card"><div class="stat">${Math.max(1, Math.round(a.duration_seconds / 60))} min</div><div class="stat-label">Tiempo utilizado</div></div></div></div>
  ${byComp.length > 1 ? `<div class="card" style="margin-top:12px"><h3>Por competencia (este intento)</h3>${byComp.map((c) => `<div class="bar-row"><span style="font-size:11px">${esc(c.key)}</span><div class="progress"><span style="width:${c.percent}%"></span></div><b>${c.correct}/${c.total}</b></div>`).join("")}</div>` : ""}
  ${wrong.length ? `<div class="card" style="margin-top:12px"><h3>Análisis de errores</h3><p class="small muted">${wrong.length} pregunta(s) para repasar. El refuerzo aparecerá en tu próxima sesión recomendada.</p><ul class="small">${byAreaWrong.map((a) => `<li>${esc(sname(a.key))}: ${a.total} error(es)</li>`).join("")}</ul><p class="small">${esc(pending)}${wrong.length > 12 ? " …" : ""}</p></div>` : `<div class="card" style="margin-top:12px"><h3>Análisis de errores</h3><p class="small muted">No hay errores en este intento. ¡Excelente trabajo!</p></div>`}
  <div class="section-head"><h2>Revisión de respuestas</h2><span class="muted small">Lee las explicaciones</span></div>
  ${review.map((q, i) => `<div class="card" style="margin-bottom:10px"><div class="between"><span class="pill">${esc(sname(q.area))} · ${esc(q.competency || "")}</span><b style="color:${q.is_correct ? "var(--green)" : "var(--red)"}">${q.is_correct ? "Correcta" : q.selected ? "Incorrecta" : "Sin responder"}</b></div>
  <p class="question-text" style="font-size:15px"><b>${i + 1}.</b> ${esc(q.q)}</p>${q.opts.map((o, j) => { const L = E.LETTERS[j]; return `<div class="small review-opt" style="color:${L === q.correct ? "var(--green)" : L === q.selected ? "var(--red)" : "var(--muted)"}">${L}. ${esc(o)} ${L === q.correct ? "✓ Correcta" : L === q.selected ? "← Tu respuesta" : ""}</div>`; }).join("")}
  <div class="feedback">${esc(q.why)}</div><p class="small muted" style="margin:8px 0 0">${esc(SOURCE_LABELS[q.source_type] || q.source_type)} · ${esc(q.component || "")} · Dificultad ${esc(q.difficulty || "")}</p></div>`).join("")}
  <div class="row no-print"><button class="btn" data-act="home">Volver al panel</button>${mode === "cloud" ? `<button class="btn secondary" data-act="ai-review">Pedir análisis a la IA</button>` : ""}<button class="btn ghost" data-act="pdf">Imprimir / PDF</button></div><div id="ai-result"></div>`;
  window.scrollTo({ top: 0 });
}
async function openReview(id) { await safe(async () => { loading(); showReview(await api.review(id), { fromHistory: true }); }); }

async function runAI(body, label) {
  const box = $("#ai-result"); if (!box) return;
  box.innerHTML = `<div class="notice" role="status">Consultando a la IA…</div>`;
  try {
    const r = await api.ai(body);
    box.innerHTML = `<div class="card ai-card"><h3>${label}</h3>${mdLite(r.feedback)}<p class="small muted">Generado con IA (${esc(r.model || "Gemini")}). Es una guía de estudio, no una evaluación oficial; verifica los contenidos con tu docente.</p></div>`;
  } catch (e) { box.innerHTML = `<div class="notice warn">${esc(e.message)}</div>`; }
}

// ───────── Acciones (delegación de eventos) ─────────
const actions = {
  login, signup, forgot, logout,
  home: () => route(),
  "family-view": (b) => renderMember(b.dataset.id),
  async setpass() { const p = $("#np").value; if (p.length < 8) return toast("Mínimo 8 caracteres", "warn"); const { error } = await sb.auth.updateUser({ password: p }); if (error) return toast(error.message, "warn"); toast("Contraseña actualizada"); route(); },
  "start-daily": (b) => startExam({ kind: "daily", subject: b.dataset.subject || null, count: 12 }),
  "start-review": () => startExam({ kind: "review", count: 12 }),
  async "start-partial"() {
    const area = $("#sim-area").value, scale = Number($("#sim-scale").value), avail = await api.bankCounts();
    const plan = E.partialPlan(EXAM_STRUCTURE, avail, area, scale);
    if (!plan.count) return toast("No hay preguntas disponibles en esta área.", "warn");
    startExam({ kind: "partial", subject: area, count: plan.count, minutes: plan.minutes });
  },
  async "start-full"() { const s = E.scaledCounts(EXAM_STRUCTURE, await api.bankCounts(), Number($("#full-scale").value)); if (!s.total) return toast("No hay preguntas disponibles para el simulacro completo.", "warn"); startExam({ kind: "full", counts: s.counts, minutes: s.minutes }); },
  resume: () => safe(async () => { const a = await api.getActive(); if (a) runExam(a); else route(); }),
  "submit-active": () => safe(async () => {
    if (finishingExam) return;
    finishingExam = true;
    try {
      const a = await api.getActive(); if (!a) return route();
      if (!confirm("¿Entregar el examen con las respuestas guardadas?")) return;
      loading("Calificando…");
      const res = await api.submit(a.attempt_id, a.state || {});
      showReview(res, {});
      if (mode === "cloud") api.flushTelegram?.().catch(() => {});
    } finally { finishingExam = false; }
  }),
  pick: (b) => pick(b.dataset.l),
  prev: () => { ex.current--; renderQuestion(); queueSave(); },
  next: () => { ex.current++; renderQuestion(); queueSave(); },
  goto: (b) => { ex.current = Number(b.dataset.q); renderQuestion(); queueSave(); },
  mark: () => { ex.marked.has(ex.current) ? ex.marked.delete(ex.current) : ex.marked.add(ex.current); renderQuestion(); queueSave(); },
  finish: () => confirmFinish(),
  "retry-submit": () => finishExam(window.__retryAuto),
  review: (b) => openReview(b.dataset.id),
  "ai-review": () => runAI({ kind: "review", attempt_id: window.__review.a.id }, "Entrenador IA · análisis de este intento"),
  "ai-plan": () => runAI(mode === "cloud" ? { kind: "plan", student_id: profile?.role === "admin" ? ctx.studentId : undefined } : { kind: "plan" }, "Entrenador IA · plan de 7 días"),
  pdf: () => { toast("En el cuadro de impresión elige «Guardar como PDF»."); setTimeout(() => window.print(), 300); },
  "csv-attempts": () => downloadCSV(`intentos_${slug(lastReport.who)}_${localDay(new Date())}.csv`, lastReport.attempts.map((a) => ({ fecha: fmtDate(a.completed_at), tipo: E.KIND_LABELS[a.kind] || a.kind, examen: a.title, area: a.subject_id ? sname(a.subject_id) : "Mixta", correctas: a.correct_count, total: a.total_questions, porcentaje_aciertos: a.percent_score, minutos: Math.round(a.duration_seconds / 60) })),
    [["fecha", "Fecha"], ["tipo", "Tipo"], ["examen", "Examen"], ["area", "Área"], ["correctas", "Correctas"], ["total", "Total"], ["porcentaje_aciertos", "Porcentaje de aciertos (no oficial)"], ["minutos", "Minutos"]].map(([key, label]) => ({ key, label }))),
  "csv-detail": () => downloadCSV(`detalle_${slug(lastReport.who)}_${localDay(new Date())}.csv`, lastReport.answers.map((a) => ({ fecha: fmtDate(a.created_at), area: sname(a.subject_id), competencia: a.competency, componente: a.component, dificultad: a.difficulty, correcta: a.is_correct ? "Sí" : "No", segundos: a.seconds_spent })),
    [["fecha", "Fecha"], ["area", "Área"], ["competencia", "Competencia"], ["componente", "Componente"], ["dificultad", "Dificultad"], ["correcta", "Correcta"], ["segundos", "Segundos"]].map(([key, label]) => ({ key, label }))),
  "link-code": () => safe(async () => { const c = await api.myLinkCode(); $("#code-box").innerHTML = `<div class="notice success" style="margin-top:10px">Código: <b style="font-size:20px;letter-spacing:3px">${esc(c.code)}</b><br>Válido 48 horas y de un solo uso. Dáselo a tu acudiente.</div>`; }),
  unlink: (b) => safe(async () => { if (!confirm("¿Dejar de compartir tus resultados con este acudiente?")) return; await api.unlink(b.dataset.g, user.id); toast("Vínculo eliminado"); renderStudent(); }),
  redeem: () => safe(async () => { const r = await api.redeem($("#code").value); toast(`Vinculado: ${r.display_name}`); ctx.studentId = r.student_id; renderAdmin(); }),
  "tg-save-prefs": (b) => safe(async () => {
    const studentId = b.dataset.student || null;
    await api.telegramPrefs(studentId, {
      enabled: $("#tg-enabled").checked, practice_enabled: $("#tg-practice").checked,
      daily_enabled: $("#tg-daily").checked, inactivity_enabled: $("#tg-inactivity").checked,
      weekly_enabled: $("#tg-weekly").checked, reminder_local_time: $("#tg-time").value || "18:00",
      weekly_local_time: $("#tg-weekly-time").value || "18:00", weekly_weekday: Number($("#tg-weekday").value),
    });
    toast("Preferencias de Telegram guardadas");
    profile?.role === "admin" ? renderAdmin() : renderStudent();
  }),
  "tg-link-code": (b) => safe(async () => {
    const c = await api.telegramLinkCode(b.dataset.student || null);
    const bot = String(CONFIG.telegramBotUsername || "").replace(/[^A-Za-z0-9_]/g, "");
    const deep = bot ? `https://t.me/${bot}?start=${encodeURIComponent(c.code)}` : "";
    $("#tg-code-box").innerHTML = `<div class="notice success" style="margin-top:10px">Código: <b style="font-size:19px;letter-spacing:2px">${esc(c.code)}</b><br>Válido 15 minutos y de un solo uso. Envíalo al bot en un chat privado.${deep ? ` <a href="${esc(deep)}" target="_blank" rel="noopener noreferrer">Abrir bot</a>` : ""}</div>`;
  }),
  "tg-unlink": (b) => safe(async () => {
    if (!confirm("¿Desvincular esta cuenta de Telegram?")) return;
    await api.telegramUnlink(b.dataset.student || null);
    toast("Cuenta de Telegram desvinculada");
    profile?.role === "admin" ? renderAdmin() : renderStudent();
  }),
  "tg-test": (b) => safe(async () => {
    const r = await api.telegramTest(b.dataset.student || null);
    toast(`Mensaje de prueba: ${r?.sent ? "enviado" : "no enviado"}`);
    profile?.role === "admin" ? renderAdmin() : renderStudent();
  }),
};
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]"); if (!b || b.disabled) return;
  const fn = actions[b.dataset.act]; if (fn) { e.preventDefault(); safe(() => fn(b)); }
});
document.addEventListener("keydown", (e) => { if (e.key === "Enter" && !ex && ($("#password") === document.activeElement || $("#email") === document.activeElement)) { e.preventDefault(); safe(() => actions.login()); } });

// ───────── Arranque ─────────
async function boot() {
  if (mode === "cloud") {
    sb.auth.onAuthStateChange((evt) => {
      if (evt === "PASSWORD_RECOVERY") renderRecovery();
      else if (evt === "SIGNED_OUT" && user) { cleanupExam(); user = null; profile = null; ctx.studentId = null; renderLogin(); }
    });
    const { data } = await sb.auth.getSession();
    if (data.session && !location.hash.includes("type=recovery")) { user = data.session.user; await loadProfile(); return route(); }
  }
  renderLogin();
}
boot();
