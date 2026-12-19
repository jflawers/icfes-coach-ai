-- ICFES Coach AI · esquema v2 para Supabase (PostgreSQL + RLS)
-- Ejecutar completo en Supabase > SQL Editor. Es re-ejecutable: sirve para instalar desde cero o actualizar desde la v1.
-- Luego ejecute supabase/seed_questions.sql para cargar el banco de preguntas.
--
-- Principios de seguridad de esta versión:
--  * El estudiante NO puede leer la tabla de preguntas (así no ve las claves). Recibe las preguntas por función
--    (start_attempt) sin la respuesta correcta y la calificación la hace el servidor (submit_attempt).
--  * El estudiante NO puede insertar/modificar intentos ni respuestas directamente: solo mediante funciones.
--  * Nadie puede cambiarse el rol: el rol 'admin' solo se asigna a mano desde el SQL Editor.
--  * El padre/administrador solo ve a los estudiantes que se vincularon con él mediante un código (tabla guardianships).

-- ───────────────────────── Tablas ─────────────────────────
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Estudiante',
  email text,
  role text not null default 'student' check (role in ('admin','student')),
  family boolean not null default false,   -- true = pertenece al grupo familiar (Jero, Gina, Jose): se ven los resultados entre sí
  created_at timestamptz not null default now()
);
alter table public.profiles add column if not exists family boolean not null default false;

-- Lista de correos del grupo familiar. Quien se registre con uno de estos correos entra al grupo automáticamente.
create table if not exists public.family_emails (email text primary key);

create table if not exists public.guardianships (
  guardian_id uuid not null references public.profiles(id) on delete cascade,
  student_id  uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (guardian_id, student_id),
  check (guardian_id <> student_id)
);

create table if not exists public.link_codes (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  code text not null unique,
  expires_at timestamptz not null
);

create table if not exists public.subjects (id text primary key, name text not null, description text);
insert into public.subjects(id,name) values
 ('math','Matemáticas'),('reading','Lectura crítica'),('social','Sociales y ciudadanas'),('science','Ciencias naturales'),('english','Inglés')
on conflict (id) do nothing;

create table if not exists public.competencies (
  id uuid primary key default gen_random_uuid(),
  subject_id text not null references public.subjects(id),
  name text not null, description text
);

create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  external_id text unique,
  subject_id text not null references public.subjects(id),
  competency text, component text, skill text,
  difficulty text check (difficulty in ('Baja','Media','Alta')),
  expected_seconds integer not null default 90,
  statement text not null,
  options jsonb not null,
  correct_option text not null check (correct_option in ('A','B','C','D')),
  explanation text not null,
  source_type text not null default 'original' check (source_type in ('official_public','original','ai_validated')),
  source_reference text,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  check (jsonb_typeof(options)='array' and jsonb_array_length(options)=4)
);
-- Actualización desde v1 (no hace nada si ya existen)
alter table public.questions add column if not exists external_id text;
alter table public.questions add column if not exists competency text;
alter table public.questions add column if not exists component text;
alter table public.questions add column if not exists expected_seconds integer not null default 90;
do $$ begin
  if not exists (select 1 from pg_constraint where conname='questions_external_id_key') then
    alter table public.questions add constraint questions_external_id_key unique (external_id);
  end if;
end $$;

-- Reservadas para exámenes predefinidos por el administrador (versiones futuras). Los intentos ya no crean filas aquí.
create table if not exists public.exams (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  subject_id text references public.subjects(id),
  exam_type text not null default 'daily' check (exam_type in ('daily','partial','full')),
  duration_minutes integer not null default 20,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create table if not exists public.exam_questions (
  exam_id uuid references public.exams(id) on delete cascade,
  question_id uuid references public.questions(id),
  position integer not null,
  primary key (exam_id, position)
);

create table if not exists public.attempts (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references auth.users(id) on delete cascade,
  exam_id uuid references public.exams(id),
  exam_title text,
  kind text not null default 'daily' check (kind in ('daily','review','partial','full')),
  subject_id text references public.subjects(id),
  status text not null default 'in_progress' check (status in ('in_progress','completed','abandoned')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  limit_seconds integer not null default 1200,
  duration_seconds integer not null default 0,
  total_questions integer not null default 0,
  correct_count integer not null default 0,
  percent_score numeric(5,2),               -- PORCENTAJE DE ACIERTOS. No es un puntaje oficial ICFES.
  draft jsonb not null default '{}'::jsonb, -- respuestas guardadas, tiempos y marcas (reanudación)
  created_at timestamptz not null default now()
);
alter table public.attempts add column if not exists kind text not null default 'daily';
alter table public.attempts add column if not exists subject_id text references public.subjects(id);
alter table public.attempts add column if not exists limit_seconds integer not null default 1200;
alter table public.attempts add column if not exists draft jsonb not null default '{}'::jsonb;
create index if not exists attempts_student_idx on public.attempts(student_id, created_at desc);

create table if not exists public.attempt_questions (
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  question_id uuid not null references public.questions(id),
  position integer not null,
  primary key (attempt_id, position)
);

create table if not exists public.answers (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.attempts(id) on delete cascade,
  student_id uuid references auth.users(id) on delete cascade,
  question_id uuid references public.questions(id),
  question_snapshot text,
  selected_option text,
  correct_option text,
  is_correct boolean not null default false,
  subject_id text, competency text, component text, difficulty text,
  seconds_spent integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.answers add column if not exists student_id uuid references auth.users(id) on delete cascade;
alter table public.answers add column if not exists subject_id text;
alter table public.answers add column if not exists competency text;
alter table public.answers add column if not exists component text;
alter table public.answers add column if not exists difficulty text;
alter table public.answers add column if not exists seconds_spent integer not null default 0;
create index if not exists answers_student_idx on public.answers(student_id, created_at desc);

-- Repetición espaciada (cajas de Leitner 1..5 → 1, 3, 7, 14 y 30 días)
create table if not exists public.question_progress (
  student_id uuid not null references auth.users(id) on delete cascade,
  question_id uuid not null references public.questions(id) on delete cascade,
  box integer not null default 1,
  next_review timestamptz not null default now(),
  times_seen integer not null default 0,
  times_wrong integer not null default 0,
  last_answered timestamptz,
  primary key (student_id, question_id)
);

create table if not exists public.study_plans (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references auth.users(id) on delete cascade,
  plan_date date not null default current_date,
  subject_id text references public.subjects(id),
  focus text, activity text,
  completed boolean not null default false
);

create table if not exists public.ai_feedback (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references auth.users(id) on delete cascade,
  attempt_id uuid references public.attempts(id) on delete cascade,
  kind text not null default 'review',
  requested_by uuid references auth.users(id),
  feedback text not null,
  created_at timestamptz not null default now()
);
alter table public.ai_feedback add column if not exists kind text not null default 'review';
alter table public.ai_feedback add column if not exists requested_by uuid references auth.users(id);

-- ───────────────────────── Perfil automático ─────────────────────────
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, display_name, email, role, family)
  values (new.id, left(coalesce(nullif(new.raw_user_meta_data->>'display_name',''),'Estudiante'),60), new.email, 'student', -- el rol SIEMPRE nace como student
          exists(select 1 from public.family_emails f where lower(f.email) = lower(new.email)));
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute procedure public.handle_new_user();

-- ───────────────────────── Funciones auxiliares ─────────────────────────
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- ¿Puede el usuario actual ver los datos de este estudiante? (él mismo, o un admin vinculado a él)
create or replace function public.can_view_student(sid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() = sid
    or exists(select 1 from public.profiles me join public.profiles t on t.id = sid
              where me.id = auth.uid() and me.family and t.family)          -- grupo familiar: se ven entre sí
    or exists(
    select 1 from public.guardianships g join public.profiles p on p.id = g.guardian_id
    where g.guardian_id = auth.uid() and g.student_id = sid and p.role = 'admin');
$$;

-- ───────────────────────── RLS ─────────────────────────
alter table public.profiles enable row level security;
alter table public.guardianships enable row level security;
alter table public.family_emails enable row level security;       -- sin políticas: solo se edita desde el SQL Editor
alter table public.link_codes enable row level security;          -- sin políticas: solo vía funciones
alter table public.subjects enable row level security;
alter table public.competencies enable row level security;
alter table public.questions enable row level security;
alter table public.exams enable row level security;
alter table public.exam_questions enable row level security;
alter table public.attempts enable row level security;
alter table public.attempt_questions enable row level security;   -- sin políticas: solo vía funciones
alter table public.answers enable row level security;
alter table public.question_progress enable row level security;
alter table public.study_plans enable row level security;
alter table public.ai_feedback enable row level security;

-- Limpia políticas de la v1 y de ejecuciones previas
do $$ declare r record; begin
  for r in select schemaname, tablename, policyname from pg_policies where schemaname='public' loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

create policy profiles_select on public.profiles for select to authenticated using (
  id = auth.uid() or public.can_view_student(id)
  or exists(select 1 from public.guardianships g where g.student_id = auth.uid() and g.guardian_id = profiles.id));
create policy profiles_update_self on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
-- Blindaje del rol: solo la columna display_name es editable por el usuario.
revoke update on public.profiles from authenticated, anon;
grant update (display_name) on public.profiles to authenticated;

create policy guardianships_select on public.guardianships for select to authenticated using (guardian_id = auth.uid() or student_id = auth.uid());
create policy guardianships_delete on public.guardianships for delete to authenticated using (guardian_id = auth.uid() or student_id = auth.uid());

create policy subjects_read on public.subjects for select to authenticated using (true);
create policy competencies_read on public.competencies for select to authenticated using (true);
create policy questions_admin_all on public.questions for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy exams_read on public.exams for select to authenticated using (true);
create policy exams_admin_all on public.exams for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy exam_questions_admin on public.exam_questions for all to authenticated using (public.is_admin()) with check (public.is_admin());

create policy attempts_select on public.attempts for select to authenticated using (public.can_view_student(student_id));
create policy answers_select on public.answers for select to authenticated using (public.can_view_student(student_id));
create policy progress_select on public.question_progress for select to authenticated using (public.can_view_student(student_id));
create policy plans_select on public.study_plans for select to authenticated using (public.can_view_student(student_id));
create policy plans_write on public.study_plans for all to authenticated using (student_id = auth.uid()) with check (student_id = auth.uid());
create policy feedback_select on public.ai_feedback for select to authenticated using (public.can_view_student(student_id));
create policy feedback_insert on public.ai_feedback for insert to authenticated
  with check (requested_by = auth.uid() and public.can_view_student(student_id));
-- (attempts, answers, question_progress: sin políticas de escritura => solo las funciones de abajo pueden escribir)

-- ───────────────────────── Funciones internas (no expuestas) ─────────────────────────
create or replace function public._attempt_payload(p_attempt uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'attempt_id', a.id, 'started_at', a.started_at, 'limit_seconds', a.limit_seconds,
    'title', a.exam_title, 'kind', a.kind, 'state', a.draft,
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id, 'position', aq.position, 'area', q.subject_id, 'competency', q.competency, 'component', q.component,
        'difficulty', q.difficulty, 'secs', q.expected_seconds, 'q', q.statement, 'opts', q.options) order by aq.position)
      from public.attempt_questions aq join public.questions q on q.id = aq.question_id where aq.attempt_id = a.id), '[]'::jsonb))
  from public.attempts a where a.id = p_attempt;
$$;

create or replace function public._attempt_review(p_attempt uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'attempt', jsonb_build_object('id', a.id, 'student_id', a.student_id, 'title', a.exam_title, 'exam_title', a.exam_title, 'kind', a.kind, 'subject_id', a.subject_id,
      'status', a.status, 'started_at', a.started_at, 'completed_at', a.completed_at, 'duration_seconds', a.duration_seconds,
      'total_questions', a.total_questions, 'correct_count', a.correct_count, 'percent_score', a.percent_score),
    'review', coalesce((
      select jsonb_agg(jsonb_build_object(
        'question_id', q.id, 'position', aq.position, 'area', q.subject_id, 'competency', q.competency, 'component', q.component,
        'difficulty', q.difficulty, 'q', q.statement, 'opts', q.options, 'selected', an.selected_option, 'correct', an.correct_option,
        'is_correct', coalesce(an.is_correct, false), 'why', q.explanation, 'source_type', q.source_type,
        'source_reference', q.source_reference, 'seconds', an.seconds_spent) order by aq.position)
      from public.attempt_questions aq join public.questions q on q.id = aq.question_id
      left join public.answers an on an.attempt_id = aq.attempt_id and an.question_id = aq.question_id
      where aq.attempt_id = a.id), '[]'::jsonb))
  from public.attempts a where a.id = p_attempt;
$$;

-- Califica en el servidor. Sin responder = incorrecta. Actualiza la repetición espaciada.
create or replace function public._finalize_attempt(p_attempt uuid, p_state jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare
  a public.attempts; r record; sel text; ok boolean; tot int := 0; cor int := 0; secs int; nb int;
  ans jsonb := coalesce(p_state->'answers','{}'::jsonb); tms jsonb := coalesce(p_state->'times','{}'::jsonb);
begin
  select * into a from public.attempts where id = p_attempt for update;
  if not found or a.status <> 'in_progress' then return; end if;
  for r in
    select q.id as qid, q.subject_id, q.competency, q.component, q.difficulty, q.statement, q.correct_option
    from public.attempt_questions aq join public.questions q on q.id = aq.question_id
    where aq.attempt_id = p_attempt order by aq.position
  loop
    sel := upper(nullif(ans->>(r.qid::text), ''));
    if sel is null or sel not in ('A','B','C','D') then sel := null; end if;
    ok := sel is not null and sel = r.correct_option;
    tot := tot + 1; if ok then cor := cor + 1; end if;
    secs := case when (tms->>(r.qid::text)) ~ '^[0-9]{1,6}$' then least((tms->>(r.qid::text))::int, a.limit_seconds) else 0 end;
    insert into public.answers(attempt_id, student_id, question_id, question_snapshot, selected_option, correct_option, is_correct,
                               subject_id, competency, component, difficulty, seconds_spent)
    values (p_attempt, a.student_id, r.qid, left(r.statement, 500), sel, r.correct_option, ok,
            r.subject_id, r.competency, r.component, r.difficulty, secs);
    select case when ok then least(coalesce(qp.box, 0) + 1, 5) else 1 end into nb
      from (select 1) x left join public.question_progress qp on qp.student_id = a.student_id and qp.question_id = r.qid;
    insert into public.question_progress(student_id, question_id, box, next_review, times_seen, times_wrong, last_answered)
    values (a.student_id, r.qid, nb, now() + (array[1,3,7,14,30])[nb] * interval '1 day', 1, case when ok then 0 else 1 end, now())
    on conflict (student_id, question_id) do update set
      box = excluded.box, next_review = excluded.next_review,
      times_seen = public.question_progress.times_seen + 1,
      times_wrong = public.question_progress.times_wrong + excluded.times_wrong, last_answered = now();
  end loop;
  update public.attempts set status = 'completed', completed_at = now(),
    duration_seconds = least(greatest(extract(epoch from now() - started_at)::int, 0), limit_seconds),
    total_questions = tot, correct_count = cor,
    percent_score = case when tot > 0 then round(cor * 100.0 / tot, 1) else 0 end,
    draft = coalesce(p_state, '{}'::jsonb)
  where id = p_attempt;
end $$;

-- ───────────────────────── Funciones públicas (RPC) ─────────────────────────
create or replace function public.bank_counts() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(subject_id, n), '{}'::jsonb) from (select subject_id, count(*) n from public.questions where is_published group by 1) t;
$$;

create or replace function public.get_active_attempt() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); a public.attempts;
begin
  if uid is null then raise exception 'Debes iniciar sesión'; end if;
  select * into a from public.attempts where student_id = uid and status = 'in_progress' order by started_at desc limit 1;
  if not found then return null; end if;
  if now() > a.started_at + make_interval(secs => a.limit_seconds) then
    perform public._finalize_attempt(a.id, a.draft); return null;   -- se agotó el tiempo: se califica lo guardado
  end if;
  return public._attempt_payload(a.id);
end $$;

create or replace function public.start_attempt(p_kind text, p_subject text default null, p_count int default 10, p_minutes int default 20, p_counts jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid(); aid uuid; lim int; n int; ids uuid[]; s record; cnt int; title text; sname text; minq int;
begin
  if uid is null then raise exception 'Debes iniciar sesión'; end if;
  if p_kind not in ('daily','review','partial','full') then raise exception 'Tipo de examen inválido'; end if;
  if p_subject is not null and not exists(select 1 from public.subjects where id = p_subject) then raise exception 'Área inválida'; end if;
  if p_kind = 'partial' and p_subject is null then raise exception 'El simulacro parcial requiere un área'; end if;
  -- cierra intentos vencidos y bloquea si hay uno vigente
  perform public._finalize_attempt(id, draft) from public.attempts
    where student_id = uid and status = 'in_progress' and now() > started_at + make_interval(secs => limit_seconds);
  if exists(select 1 from public.attempts where student_id = uid and status = 'in_progress') then
    raise exception 'Ya tienes un examen en curso. Reanúdalo o entrégalo.'; end if;

  lim := case p_kind when 'daily' then 1200 when 'review' then 1200
         when 'partial' then least(greatest(coalesce(p_minutes,20),5),120)*60
         else least(greatest(coalesce(p_minutes,60),30),540)*60 end;
  n := case when p_kind in ('daily','review') then least(greatest(coalesce(p_count,10),1),12)
            when p_kind = 'partial' then least(greatest(coalesce(p_count,10),5),60) else 260 end;
  minq := case when p_kind = 'partial' then n else least(6, n) end;

  if p_kind = 'full' then
    ids := '{}';
    for s in select id from public.subjects order by id loop
      cnt := least(greatest(coalesce((p_counts->>s.id)::int, 0), 0), 60);
      ids := ids || array(
        select q.id from public.questions q left join public.question_progress qp on qp.question_id = q.id and qp.student_id = uid
        where q.is_published and q.subject_id = s.id order by coalesce(qp.times_seen,0), random() limit cnt);
    end loop;
  else
    select coalesce(array_agg(id order by ord), '{}') into ids from (
      select id, ord, sum(expected_seconds) over (order by ord) as cum from (
        select id, expected_seconds, row_number() over (order by case when p_kind = 'review' then 0 else rn end, nr, random()) as ord from (
          select q.id, q.expected_seconds,
            row_number() over (partition by q.subject_id order by coalesce(qp.times_seen,0), random()) as rn,
            case when p_kind = 'review' then extract(epoch from qp.next_review) else 0 end as nr
          from public.questions q left join public.question_progress qp on qp.question_id = q.id and qp.student_id = uid
          where q.is_published
            and (p_subject is null or q.subject_id = p_subject)
            and (p_kind <> 'review' or (qp.next_review is not null and qp.next_review <= now()))
        ) b
      ) o where ord <= n
    ) t where ord <= minq or p_kind = 'partial' or cum <= lim;
  end if;
  if coalesce(array_length(ids,1),0) = 0 then
    raise exception '%', case when p_kind = 'review' then 'No tienes preguntas por repasar todavía.' else 'No hay preguntas disponibles para esta selección.' end;
  end if;

  select name into sname from public.subjects where id = p_subject;
  title := case p_kind when 'daily' then 'Práctica diaria · ' || coalesce(sname,'Mixta') when 'review' then 'Refuerzo de errores'
                when 'partial' then 'Simulacro parcial · ' || coalesce(sname,'Área') else 'Simulacro completo' end;
  insert into public.attempts(student_id, exam_title, kind, subject_id, status, limit_seconds)
    values (uid, title, p_kind, case when p_kind in ('daily','partial') then p_subject end, 'in_progress', lim) returning id into aid;
  insert into public.attempt_questions(attempt_id, question_id, position)
    select aid, t.id, t.ord from unnest(ids) with ordinality as t(id, ord);
  return public._attempt_payload(aid);
end $$;

create or replace function public.save_progress(p_attempt_id uuid, p_state jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if octet_length(p_state::text) > 60000 then raise exception 'Estado demasiado grande'; end if;
  update public.attempts set draft = p_state
   where id = p_attempt_id and student_id = auth.uid() and status = 'in_progress'
     and now() <= started_at + make_interval(secs => limit_seconds + 90);
end $$;

create or replace function public.submit_attempt(p_attempt_id uuid, p_state jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.attempts;
begin
  select * into a from public.attempts where id = p_attempt_id and student_id = auth.uid() for update;
  if not found then raise exception 'Intento no encontrado'; end if;
  if a.status = 'in_progress' then
    -- pasada la gracia de 90 s se ignora lo enviado y se usa el último borrador guardado
    if now() > a.started_at + make_interval(secs => a.limit_seconds + 90) then p_state := a.draft; end if;
    perform public._finalize_attempt(a.id, p_state);
  end if;
  return public._attempt_review(a.id);
end $$;

create or replace function public.get_attempt_review(p_attempt_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a public.attempts;
begin
  select * into a from public.attempts where id = p_attempt_id;
  if not found or a.status <> 'completed' or not public.can_view_student(a.student_id) then raise exception 'Intento no encontrado'; end if;
  return public._attempt_review(a.id);
end $$;

-- Vinculación padre ↔ estudiante mediante código (el estudiante decide compartir)
create or replace function public.generate_link_code() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); c text; exp timestamptz := now() + interval '48 hours';
begin
  if uid is null then raise exception 'Debes iniciar sesión'; end if;
  if public.is_admin() then raise exception 'Solo los estudiantes generan códigos'; end if;
  c := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.link_codes(student_id, code, expires_at) values (uid, c, exp)
    on conflict (student_id) do update set code = excluded.code, expires_at = excluded.expires_at;
  return jsonb_build_object('code', c, 'expires_at', exp);
end $$;

create or replace function public.redeem_link_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare sid uuid; nm text;
begin
  if not public.is_admin() then raise exception 'Solo el administrador puede vincular estudiantes'; end if;
  select student_id into sid from public.link_codes where code = upper(trim(p_code)) and expires_at > now();
  if sid is null then raise exception 'Código inválido o vencido'; end if;
  insert into public.guardianships(guardian_id, student_id) values (auth.uid(), sid) on conflict do nothing;
  delete from public.link_codes where student_id = sid;     -- el código es de un solo uso
  select display_name into nm from public.profiles where id = sid;
  return jsonb_build_object('student_id', sid, 'display_name', nm);
end $$;

-- ───────────────────────── Permisos de ejecución ─────────────────────────
revoke all on function public._attempt_payload(uuid), public._attempt_review(uuid), public._finalize_attempt(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.bank_counts(), public.get_active_attempt(), public.start_attempt(text,text,int,int,jsonb),
  public.save_progress(uuid,jsonb), public.submit_attempt(uuid,jsonb), public.get_attempt_review(uuid),
  public.generate_link_code(), public.redeem_link_code(text) from public, anon;
grant execute on function public.bank_counts(), public.get_active_attempt(), public.start_attempt(text,text,int,int,jsonb),
  public.save_progress(uuid,jsonb), public.submit_attempt(uuid,jsonb), public.get_attempt_review(uuid),
  public.generate_link_code(), public.redeem_link_code(text) to authenticated;

-- GRUPO FAMILIAR (Jero, Gina y Jose): reemplace por los correos reales y ejecute una vez:
--   insert into public.family_emails(email) values ('correo-de-jero'),('correo-de-gina'),('correo-de-jose') on conflict do nothing;
--   update public.profiles set family = true where lower(email) in (select lower(email) from public.family_emails);
-- IMPORTANTE (opcional, para un padre que supervise sin practicar): tras crear la cuenta del padre, conviértala en administrador (una sola vez, a mano):
--   update public.profiles set role = 'admin' where email = 'TU_CORREO';
