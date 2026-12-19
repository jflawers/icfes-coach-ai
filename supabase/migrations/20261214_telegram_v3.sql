-- ICFES Coach AI V3 · migración incremental de Telegram y endurecimiento
-- Ejecutar DESPUÉS de supabase/schema.sql y de supabase/seed_questions.sql.
-- Re-ejecutable: usa IF NOT EXISTS / CREATE OR REPLACE / DROP POLICY IF EXISTS.
-- No contiene credenciales. NUNCA pegue aquí el token del bot ni service_role.

-- ─────────────── Tablas ───────────────
create table if not exists public.telegram_prefs (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  enabled boolean not null default true,
  practice_enabled boolean not null default true,
  daily_enabled boolean not null default true,
  inactivity_enabled boolean not null default true,
  weekly_enabled boolean not null default true,
  reminder_local_time time not null default time '18:00',
  weekly_local_time time not null default time '18:00',
  weekly_weekday smallint not null default 0 check (weekly_weekday between 0 and 6),
  timezone text not null default 'America/Bogota',
  updated_at timestamptz not null default now()
);

create table if not exists public.telegram_link_codes (
  student_id uuid primary key references public.profiles(id) on delete cascade,
  code_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

create table if not exists public.telegram_links (
  chat_id bigint primary key,
  telegram_user_id bigint not null unique,
  student_id uuid not null unique references public.profiles(id) on delete cascade,
  username text,
  language_code text,
  linked_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists telegram_links_student_idx on public.telegram_links(student_id);

create table if not exists public.telegram_notifications (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  chat_id bigint not null,
  kind text not null check (kind in ('practice','daily','inactivity','weekly','test')),
  content text not null,
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text not null unique,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed')),
  telegram_message_id bigint,
  error text,
  attempts smallint not null default 0,
  scheduled_for timestamptz not null default now(),
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists telegram_notifications_queue_idx
  on public.telegram_notifications(status, scheduled_for) where status in ('pending','failed');
create index if not exists telegram_notifications_student_idx
  on public.telegram_notifications(student_id, created_at desc);
create index if not exists telegram_codes_expiry_idx
  on public.telegram_link_codes(expires_at) where used_at is null;

create table if not exists public.telegram_updates (
  update_id bigint primary key,
  chat_id bigint,
  telegram_user_id bigint,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists telegram_updates_pending_idx
  on public.telegram_updates(received_at) where processed_at is null;

create table if not exists public.ai_request_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create index if not exists ai_request_log_user_idx on public.ai_request_log(user_id, created_at desc);

-- Índices de apoyo para el motor existente (sin borrar datos).
create index if not exists attempts_active_due_idx
  on public.attempts(status, started_at) where status = 'in_progress';
create index if not exists question_progress_due_idx
  on public.question_progress(student_id, next_review);
create index if not exists answers_ai_idx
  on public.answers(student_id, created_at desc);

-- ─────────────── Seguridad de filas ───────────────
alter table public.telegram_prefs enable row level security;
alter table public.telegram_link_codes enable row level security;
alter table public.telegram_links enable row level security;
alter table public.telegram_notifications enable row level security;
alter table public.telegram_updates enable row level security;
alter table public.ai_request_log enable row level security;
-- Sin políticas: el cliente nunca lee chat_id, códigos ni historial directamente.
-- Todo acceso pasa por funciones SECURITY DEFINER o por service_role (Edge Functions).

-- ─────────────── Funciones auxiliares privadas ───────────────
create or replace function public.telegram_can_manage(p_student_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(p_student_id, auth.uid()) = auth.uid()
    or exists (
      select 1 from public.guardianships g join public.profiles p on p.id = g.guardian_id
      where g.guardian_id = auth.uid()
        and g.student_id = coalesce(p_student_id, auth.uid())
        and p.role = 'admin');
$$;

create or replace function public._telegram_get_prefs(p_student_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  insert into public.telegram_prefs(student_id) values (p_student_id) on conflict do nothing;
  select to_jsonb(p) into v from public.telegram_prefs p where p.student_id = p_student_id;
  return v;
end $$;

create or replace function public._telegram_enqueue(
  p_student_id uuid, p_kind text, p_content text, p_key text, p_payload jsonb default '{}'::jsonb
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_chat bigint; v_id uuid;
begin
  select chat_id into v_chat from public.telegram_links where student_id = p_student_id;
  if v_chat is null then
    return jsonb_build_object('queued', false, 'reason', 'sin_vinculo');
  end if;
  insert into public.telegram_notifications(student_id, chat_id, kind, content, payload, idempotency_key)
  values (p_student_id, v_chat, p_kind, left(p_content, 4000), coalesce(p_payload,'{}'::jsonb), p_key)
  on conflict (idempotency_key) do nothing returning id into v_id;
  if v_id is null then return jsonb_build_object('queued', false, 'reason', 'duplicado'); end if;
  return jsonb_build_object('queued', true, 'id', v_id);
end $$;

create or replace function public._telegram_practice_message(p_attempt_id uuid)
returns text language plpgsql stable security definer set search_path = public as $$
declare a public.attempts; v_name text; v_area text; v_min int; v_content text;
begin
  select * into a from public.attempts where id = p_attempt_id;
  if not found then return ''; end if;
  select display_name into v_name from public.profiles where id = a.student_id;
  select name into v_area from public.subjects where id = a.subject_id;
  v_min := greatest(1, round(coalesce(a.duration_seconds, 0) / 60.0));
  v_content := format(
    '📚 %s terminó %s.%s%s✅ Resultado: %s/%s%s📊 Aciertos: %s %% (no es puntaje ICFES)%s⏱️ Tiempo: %s min%s🗓️ %s%s%s¡Buen trabajo! Sigue practicando para mejorar.',
    coalesce(v_name, 'Estudiante'), coalesce(v_area, 'Matemáticas/Lectura mixtas'), E'\n\n',
    '', a.correct_count, a.total_questions, E'\n',
    round(a.percent_score::numeric, 1), E'\n',
    v_min, E'\n',
    to_char(a.completed_at at time zone 'America/Bogota', 'DD/MM/YYYY HH24:MI'), E'\n\n', E'\n');
  return v_content;
end $$;

create or replace function public._telegram_weekly_message(
  p_student_id uuid, p_from date, p_to date, p_prev_from date, p_prev_to date
) returns text language plpgsql stable security definer set search_path = public as $$
declare
  v_name text; v_practices int; v_answered int; v_correct int; v_pct numeric;
  v_prev int; v_prev_pct numeric; v_delta numeric; v_areas text; v_weak text; v_focus text;
begin
  select display_name into v_name from public.profiles where id = p_student_id;
  select count(*), coalesce(sum(total_questions),0), coalesce(sum(correct_count),0)
    into v_practices, v_answered, v_correct
    from public.attempts
    where student_id = p_student_id and status = 'completed'
      and (completed_at at time zone 'America/Bogota')::date between p_from and p_to;
  v_pct := case when v_answered > 0 then round(v_correct * 100.0 / v_answered, 1) else 0 end;

  select coalesce(sum(total_questions),0) into v_prev
    from public.attempts where student_id = p_student_id and status = 'completed'
      and (completed_at at time zone 'America/Bogota')::date between p_prev_from and p_prev_to;
  if coalesce(v_prev,0) > 0 then
    select round(sum(correct_count) * 100.0 / sum(total_questions), 1) into v_prev_pct
      from public.attempts where student_id = p_student_id and status = 'completed'
        and (completed_at at time zone 'America/Bogota')::date between p_prev_from and p_prev_to;
    v_delta := round(v_pct - v_prev_pct, 1);
  end if;

  if v_practices < 1 or v_answered < 5 then
    return format('📊 RESUMEN SEMANAL — %s%s%sAún no hay suficientes datos esta semana (%s práctica(s), %s pregunta(s)). Completa una práctica de 20 minutos para recibir tu resumen.',
      upper(coalesce(v_name,'ESTUDIANTE')), E'\n\n', '', v_practices, v_answered);
  end if;

  with agg as (
    select coalesce(s.name, a.subject_id, 'General') as area,
           count(*) as total,
           sum(case when a.is_correct then 1 else 0 end) as correct,
           round(sum(case when a.is_correct then 1 else 0 end) * 100.0 / count(*), 1) as pct
    from public.answers a left join public.subjects s on s.id = a.subject_id
    where a.student_id = p_student_id
      and (a.created_at at time zone 'America/Bogota')::date between p_from and p_to
    group by 1
  )
  select string_agg(format('• %s: %s %% (%s/%s)', area, pct, correct, total), E'\n' order by pct, total desc)
    into v_areas from agg;

  with agg as (
    select coalesce(s.name, a.subject_id, 'General') as area,
           count(*) as total,
           round(sum(case when a.is_correct then 1 else 0 end) * 100.0 / count(*), 1) as pct
    from public.answers a left join public.subjects s on s.id = a.subject_id
    where a.student_id = p_student_id
      and (a.created_at at time zone 'America/Bogota')::date between p_from and p_to
    group by 1 having count(*) >= 2
  ), ranked as (select area, pct, row_number() over (order by pct, total desc) as rn from agg)
  select string_agg(format('%s. %s (%s %%)', rn, area, pct), E'\n' order by rn) into v_weak from ranked where rn <= 3;
  select area into v_focus from ranked where rn = 1;

  return format(
    '📊 RESUMEN SEMANAL — %s%s%sPrácticas realizadas: %s%sPreguntas respondidas: %s%sPorcentaje general de aciertos: %s %% (no es puntaje ICFES)%s%sRESULTADOS POR ÁREA:%s%s%s%s⚠️ ÁREAS QUE NECESITAN REFUERZO:%s%s%s%s%s%s🎯 Recomendación: %s%s%s¡Sigue avanzando!',
    upper(coalesce(v_name,'ESTUDIANTE')), E'\n\n', '',
    v_practices, E'\n', v_answered, E'\n', v_pct, E'\n\n',
    '', coalesce(v_areas, '• Sin detalle por área'), E'\n\n', '',
    '', coalesce(v_weak, '• Ninguna con datos suficientes'), E'\n\n',
    case when v_delta is null then 'Sin datos de la semana anterior.' || E'\n\n'
         else format('Semana anterior: %s %% (%s práctica(s)). Cambio: %s%s puntos.%s', v_prev_pct, (select count(*) from public.attempts where student_id = p_student_id and status='completed' and (completed_at at time zone 'America/Bogota')::date between p_prev_from and p_prev_to), case when v_delta > 0 then '+' else '' end, v_delta, E'\n\n') end,
    '',
    case when v_focus is null then 'Mantén una práctica mixta diaria para conservar el ritmo.' else format('Dedica más tiempo a %s durante la próxima semana.', v_focus) end,
    E'\n\n', '');
end $$;

-- ─────────────── RPC seguras para el frontend ───────────────
create or replace function public.telegram_status(p_student_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_student uuid := coalesce(p_student_id, auth.uid()); l public.telegram_links; p jsonb;
begin
  if v_student is null or not public.telegram_can_manage(v_student) then raise exception 'No autorizado'; end if;
  p := public._telegram_get_prefs(v_student);
  select * into l from public.telegram_links where student_id = v_student;
  return jsonb_build_object(
    'student_id', v_student,
    'linked', l.chat_id is not null,
    'chat_hint', case when l.chat_id is null then null else '••••' || right(l.chat_id::text, 4) end,
    'username', l.username,
    'linked_at', l.linked_at,
    'prefs', p);
end $$;

create or replace function public.telegram_create_link_code(p_student_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_student uuid := coalesce(p_student_id, auth.uid()); v_code text; v_exp timestamptz;
begin
  if v_student is null or not public.telegram_can_manage(v_student) then raise exception 'No autorizado'; end if;
  if not exists(select 1 from public.profiles where id = v_student and role = 'student') then
    raise exception 'Solo se puede vincular a una cuenta de estudiante';
  end if;
  if (select count(*) from public.telegram_link_codes where student_id = v_student and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Demasiados códigos. Espera una hora antes de generar otro.';
  end if;
  loop
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12));
    exit when not exists(select 1 from public.telegram_link_codes where code_hash = md5(v_code));
  end loop;
  v_exp := now() + interval '15 minutes';
  insert into public.telegram_link_codes(student_id, code_hash, expires_at)
  values (v_student, md5(v_code), v_exp)
  on conflict (student_id) do update set code_hash = excluded.code_hash, created_at = now(), expires_at = excluded.expires_at, used_at = null;
  return jsonb_build_object('code', v_code, 'expires_at', v_exp, 'minutes', 15);
end $$;

create or replace function public.telegram_unlink(p_student_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_student uuid := coalesce(p_student_id, auth.uid()); v_deleted int;
begin
  if v_student is null or not public.telegram_can_manage(v_student) then raise exception 'No autorizado'; end if;
  delete from public.telegram_links where student_id = v_student;
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('unlinked', v_deleted > 0);
end $$;

create or replace function public.telegram_update_prefs(p_student_id uuid default null, p_patch jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_student uuid := coalesce(p_student_id, auth.uid()); v_patch jsonb := coalesce(p_patch,'{}'::jsonb);
begin
  if v_student is null or not public.telegram_can_manage(v_student) then raise exception 'No autorizado'; end if;
  if v_patch ? 'timezone' and not exists(select 1 from pg_timezone_names where name = v_patch->>'timezone') then
    raise exception 'Zona horaria inválida';
  end if;
  perform public._telegram_get_prefs(v_student);
  update public.telegram_prefs set
    enabled = coalesce((v_patch->>'enabled')::boolean, enabled),
    practice_enabled = coalesce((v_patch->>'practice_enabled')::boolean, practice_enabled),
    daily_enabled = coalesce((v_patch->>'daily_enabled')::boolean, daily_enabled),
    inactivity_enabled = coalesce((v_patch->>'inactivity_enabled')::boolean, inactivity_enabled),
    weekly_enabled = coalesce((v_patch->>'weekly_enabled')::boolean, weekly_enabled),
    reminder_local_time = coalesce((v_patch->>'reminder_local_time')::time, reminder_local_time),
    weekly_local_time = coalesce((v_patch->>'weekly_local_time')::time, weekly_local_time),
    weekly_weekday = coalesce((v_patch->>'weekly_weekday')::smallint, weekly_weekday),
    timezone = coalesce(v_patch->>'timezone', timezone),
    updated_at = now()
  where student_id = v_student;
  return public.telegram_status(v_student);
end $$;

create or replace function public.telegram_enqueue_test(p_student_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_student uuid := coalesce(p_student_id, auth.uid()); v_name text; v_key text;
begin
  if v_student is null or not public.telegram_can_manage(v_student) then raise exception 'No autorizado'; end if;
  if (select count(*) from public.telegram_notifications where student_id = v_student and kind = 'test' and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'Máximo 3 mensajes de prueba por hora.';
  end if;
  select display_name into v_name from public.profiles where id = v_student;
  v_key := 'test:' || v_student::text || ':' || extract(epoch from now())::bigint::text;
  return public._telegram_enqueue(v_student, 'test',
    format('✅ Prueba de ICFES Coach AI V3.%s%sHola, %s: tu conexión con Telegram está activa. Recibirás aquí tus recordatorios y resultados.', E'\n\n', '', coalesce(v_name,'Estudiante')),
    v_key);
end $$;

create or replace function public.telegram_history(p_student_id uuid default null, p_limit int default 20)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_student uuid := coalesce(p_student_id, auth.uid()); v jsonb;
begin
  if v_student is null or not public.telegram_can_manage(v_student) then raise exception 'No autorizado'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', n.id, 'kind', n.kind, 'content', n.content, 'status', n.status,
    'sent_at', n.sent_at, 'created_at', n.created_at, 'telegram_message_id', n.telegram_message_id,
    'error', case when n.error is null then null else left(n.error, 180) end
  ) order by n.created_at desc), '[]'::jsonb) into v
  from (select * from public.telegram_notifications where student_id = v_student
        order by created_at desc limit least(greatest(p_limit,1),50)) n;
  return v;
end $$;

create or replace function public.unlink_student(p_student_id uuid, p_guardian_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ok boolean;
begin
  v_ok := auth.uid() = p_student_id or (
    public.is_admin() and exists(select 1 from public.guardianships
      where guardian_id = coalesce(p_guardian_id, auth.uid()) and student_id = p_student_id));
  if not v_ok then raise exception 'No autorizado'; end if;
  delete from public.guardianships where student_id = p_student_id;
  return jsonb_build_object('unlinked', true);
end $$;

-- ─────────────── Funciones usadas SOLO por Edge Functions (service_role) ───────────────
create or replace function public.telegram_bind(
  p_code text, p_telegram_user_id bigint, p_chat_id bigint,
  p_username text default null, p_language_code text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_code public.telegram_link_codes; v_name text;
begin
  if p_telegram_user_id is null or p_chat_id is null then raise exception 'Solicitud inválida'; end if;
  select * into v_code from public.telegram_link_codes
   where code_hash = md5(upper(trim(p_code))) and used_at is null and expires_at > now()
   for update;
  if not found then raise exception 'Código inválido, vencido o ya usado'; end if;
  if exists(select 1 from public.telegram_links
            where telegram_user_id = p_telegram_user_id and student_id <> v_code.student_id) then
    raise exception 'Esta cuenta de Telegram ya está vinculada a otro estudiante';
  end if;
  update public.telegram_links set last_seen_at = now() where telegram_user_id = p_telegram_user_id;
  delete from public.telegram_links where student_id = v_code.student_id or telegram_user_id = p_telegram_user_id;
  insert into public.telegram_links(chat_id, telegram_user_id, student_id, username, language_code)
  values (p_chat_id, p_telegram_user_id, v_code.student_id, left(nullif(p_username,''), 64), left(nullif(p_language_code,''), 16));
  update public.telegram_link_codes set used_at = now()
   where student_id = v_code.student_id and code_hash = v_code.code_hash and used_at is null;
  select display_name into v_name from public.profiles where id = v_code.student_id;
  return jsonb_build_object('linked', true, 'student_id', v_code.student_id, 'display_name', v_name);
end $$;

create or replace function public.telegram_lookup_link(p_telegram_user_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  select jsonb_build_object(
    'student_id', l.student_id, 'display_name', p.display_name,
    'linked_at', l.linked_at, 'prefs', public._telegram_get_prefs(l.student_id)
  ) into v
  from public.telegram_links l join public.profiles p on p.id = l.student_id
  where l.telegram_user_id = p_telegram_user_id;
  return coalesce(v, jsonb_build_object('linked', false));
end $$;

create or replace function public.telegram_unregister(p_telegram_user_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from public.telegram_links where telegram_user_id = p_telegram_user_id;
  get diagnostics n = row_count;
  return jsonb_build_object('unlinked', n > 0);
end $$;

create or replace function public.telegram_register_update(
  p_update_id bigint, p_chat_id bigint default null, p_telegram_user_id bigint default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_new boolean;
begin
  insert into public.telegram_updates(update_id, chat_id, telegram_user_id)
  values (p_update_id, p_chat_id, p_telegram_user_id)
  on conflict (update_id) do nothing;
  get diagnostics v_new = row_count;
  return jsonb_build_object('is_new', v_new, 'update_id', p_update_id);
end $$;

create or replace function public.telegram_claim_queue(p_limit int default 50, p_student_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  with picked as (
    select n.id from public.telegram_notifications n
    where n.status in ('pending','failed') and n.attempts < 3 and n.scheduled_for <= now()
      and (p_student_id is null or n.student_id = p_student_id)
    order by n.scheduled_for, n.created_at
    limit least(greatest(coalesce(p_limit,50),1),100)
    for update skip locked
  ), updated as (
    update public.telegram_notifications n set status = 'sending', attempts = n.attempts + 1
    from picked where n.id = picked.id returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'student_id', student_id, 'chat_id', chat_id, 'kind', kind,
    'content', content, 'attempt', attempts, 'idempotency_key', idempotency_key
  )), '[]'::jsonb) into v from updated;
  return v;
end $$;

create or replace function public.telegram_record_result(
  p_id uuid, p_status text, p_message_id bigint default null, p_error text default null
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status not in ('sent','failed') then raise exception 'Estado inválido'; end if;
  update public.telegram_notifications set
    status = p_status,
    telegram_message_id = coalesce(p_message_id, telegram_message_id),
    error = case when p_error is null then error else left(p_error, 500) end,
    sent_at = case when p_status = 'sent' then now() else sent_at end
  where id = p_id;
end $$;

create or replace function public.ai_rate_limit_tick(p_user uuid, p_limit int default 20)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_count int;
begin
  if auth.uid() is not null and auth.uid() <> p_user then raise exception 'No autorizado'; end if;
  insert into public.ai_request_log(user_id) values (p_user);
  select count(*) into v_count from public.ai_request_log
    where user_id = p_user and created_at > now() - interval '24 hours';
  return jsonb_build_object('allowed', v_count <= greatest(1, p_limit), 'count', v_count);
end $$;

-- ─────────────── Colas automáticas ───────────────
create or replace function public.telegram_after_attempt_completed()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_pref public.telegram_prefs; v_area text; v_name text; v_msg text; v_key text;
begin
  if tg_op <> 'UPDATE' or new.status <> 'completed' or old.status = 'completed' then return new; end if;
  select * into v_pref from public.telegram_prefs where student_id = new.student_id;
  if v_pref.enabled and v_pref.practice_enabled then
    v_msg := public._telegram_practice_message(new.id);
    v_key := 'practice:' || new.id::text;
    perform public._telegram_enqueue(new.student_id, 'practice', v_msg, v_key,
      jsonb_build_object('attempt_id', new.id, 'percent_score', new.percent_score));
  end if;
  return new;
end $$;
drop trigger if exists telegram_attempt_completed on public.attempts;
create trigger telegram_attempt_completed after update of status on public.attempts
for each row execute procedure public.telegram_after_attempt_completed();

create or replace function public.telegram_enqueue_scheduled(p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_pref public.telegram_prefs; v_local timestamp; v_today date; v_start date; v_end date; v_prev_start date; v_prev_end date;
  v_last date; v_days int; v_local_time time; v_name text; v_msg text; v_res jsonb;
  v_queued int := 0; v_daily int := 0; v_inactive int := 0; v_weekly int := 0;
begin
  for v_pref in select * from public.telegram_prefs loop
    if not v_pref.enabled then continue; end if;
    if not exists(select 1 from public.telegram_links where student_id = v_pref.student_id) then continue; end if;

    v_local := p_now at time zone 'America/Bogota';
    v_today := v_local::date;
    v_local_time := v_local::time;
    select display_name into v_name from public.profiles where id = v_pref.student_id;

    if v_pref.daily_enabled
       and extract(hour from v_local_time) = extract(hour from v_pref.reminder_local_time)
       and extract(minute from v_local_time) between extract(minute from v_pref.reminder_local_time) and extract(minute from v_pref.reminder_local_time) + 59 then
      if not exists(select 1 from public.attempts where student_id = v_pref.student_id and status='completed'
                    and (completed_at at time zone 'America/Bogota')::date = v_today) then
        v_res := public._telegram_enqueue(v_pref.student_id, 'daily',
          format('⏰ ¡Hora de practicar!%s%s, todavía no has realizado tu práctica de hoy.%s%sSolo necesitas 20 minutos para seguir avanzando en tu preparación Saber 11.%s%s¡Vamos!',
            E'\n\n', coalesce(v_name,'Estudiante'), E'\n\n', '', E'\n\n', ''),
          'daily:' || v_pref.student_id::text || ':' || v_today::text);
        if v_res->>'queued' = 'true' then v_daily := v_daily + 1; v_queued := v_queued + 1; end if;
      end if;
    end if;

    if v_pref.inactivity_enabled
       and extract(hour from v_local_time) = 8 and extract(minute from v_local_time) < 60 then
      select max((completed_at at time zone 'America/Bogota')::date) into v_last
        from public.attempts where student_id = v_pref.student_id and status='completed';
      if v_last is not null then
        v_days := v_today - v_last;
        if v_days = 3 then
          v_res := public._telegram_enqueue(v_pref.student_id, 'inactivity',
            format('⚠️ ¡Hace 3 días que no practicas!%s%s, llevas tres días sin realizar actividades en ICFES Coach AI.%s%sRetoma tu preparación hoy. La constancia es fundamental para mejorar tus resultados.',
              E'\n\n', coalesce(v_name,'Estudiante'), E'\n\n', ''),
            'inactivity:' || v_pref.student_id::text || ':' || v_last::text);
          if v_res->>'queued' = 'true' then v_inactive := v_inactive + 1; v_queued := v_queued + 1; end if;
        end if;
      end if;
    end if;

    v_start := v_today - (extract(isodow from v_today)::int - 1);
    v_end := v_start + 6;
    v_prev_start := v_start - 7;
    v_prev_end := v_start - 1;
    if v_pref.weekly_enabled
       and extract(dow from v_local) = v_pref.weekly_weekday
       and extract(hour from v_local_time) = extract(hour from v_pref.weekly_local_time)
       and extract(minute from v_local_time) between extract(minute from v_pref.weekly_local_time) and extract(minute from v_pref.weekly_local_time) + 59 then
      v_msg := public._telegram_weekly_message(v_pref.student_id, v_start, v_end, v_prev_start, v_prev_end);
      v_res := public._telegram_enqueue(v_pref.student_id, 'weekly', v_msg,
        'weekly:' || v_pref.student_id::text || ':' || v_start::text);
      if v_res->>'queued' = 'true' then v_weekly := v_weekly + 1; v_queued := v_queued + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('queued', v_queued, 'daily', v_daily, 'inactivity', v_inactive, 'weekly', v_weekly);
end $$;

-- ─────────────── Programación (pg_cron + pg_net + Vault) ───────────────
-- Requiere las extensiones pg_cron, pg_net y vault habilitadas en Supabase.
create or replace function public.telegram_setup_cron(p_url text, p_secret_name text default 'icfes_cron_secret')
returns jsonb language plpgsql security definer set search_path = public, extensions, net as $$
declare v_dispatch text;
begin
  if auth.uid() is not null then raise exception 'Ejecute esta función desde SQL Editor (service_role), no desde el navegador'; end if;
  if not exists(select 1 from vault.decrypted_secrets where name = p_secret_name) then
    raise exception 'No existe el secreto de Vault %. Cree el secreto con el valor de CRON_SECRET.', p_secret_name;
  end if;
  v_dispatch := format($q$select net.http_post(url := %L, headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',(select decrypted_secret from vault.decrypted_secrets where name = %L)), body := '{"action":"dispatch"}'::jsonb);$q$, p_url, p_secret_name);
  perform cron.unschedule('icfes-telegram-enqueue');
  perform cron.unschedule('icfes-telegram-dispatch');
  perform cron.schedule('icfes-telegram-enqueue', '*/5 * * * *', $q$select public.telegram_enqueue_scheduled(now());$q$);
  perform cron.schedule('icfes-telegram-dispatch', '*/2 * * * *', v_dispatch);
  return jsonb_build_object('scheduled', true, 'enqueue', '*/5 * * * *', 'dispatch', '*/2 * * * *');
end $$;

create or replace function public.telegram_remove_cron()
returns boolean language plpgsql security definer set search_path = public, extensions as $$
begin
  perform cron.unschedule('icfes-telegram-enqueue');
  perform cron.unschedule('icfes-telegram-dispatch');
  return true;
end $$;

-- ─────────────── Permisos ───────────────
revoke all on function
  public.telegram_can_manage(uuid), public._telegram_get_prefs(uuid),
  public._telegram_enqueue(uuid,text,text,text,jsonb), public._telegram_practice_message(uuid),
  public._telegram_weekly_message(uuid,date,date,date,date), public.telegram_bind(text,bigint,bigint,text,text),
  public.telegram_lookup_link(bigint), public.telegram_unregister(bigint),
  public.telegram_register_update(bigint,bigint,bigint), public.telegram_claim_queue(int,uuid),
  public.telegram_record_result(uuid,text,bigint,text), public.telegram_after_attempt_completed(),
  public.telegram_enqueue_scheduled(timestamptz), public.telegram_setup_cron(text,text), public.telegram_remove_cron()
  from public, anon, authenticated, service_role;

revoke all on function public.is_admin(), public.can_view_student(uuid) from public, anon;

revoke all on function
  public.telegram_status(uuid), public.telegram_create_link_code(uuid), public.telegram_unlink(uuid),
  public.telegram_update_prefs(uuid,jsonb), public.telegram_enqueue_test(uuid), public.telegram_history(uuid,int),
  public.unlink_student(uuid,uuid), public.ai_rate_limit_tick(uuid,int)
  from public, anon;

grant execute on function
  public.telegram_status(uuid), public.telegram_create_link_code(uuid), public.telegram_unlink(uuid),
  public.telegram_update_prefs(uuid,jsonb), public.telegram_enqueue_test(uuid), public.telegram_history(uuid,int),
  public.unlink_student(uuid,uuid), public.ai_rate_limit_tick(uuid,int), public.is_admin(), public.can_view_student(uuid)
  to authenticated;

do $$ begin
  if exists(select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function
      public.telegram_bind(text,bigint,bigint,text,text), public.telegram_lookup_link(bigint),
      public.telegram_unregister(bigint), public.telegram_register_update(bigint,bigint,bigint),
      public.telegram_claim_queue(int,uuid), public.telegram_record_result(uuid,text,bigint,text),
      public.telegram_enqueue_scheduled(timestamptz), public.ai_rate_limit_tick(uuid,int)
      to service_role;
  end if;
end $$;

revoke all on public.telegram_prefs, public.telegram_link_codes, public.telegram_links,
  public.telegram_notifications, public.telegram_updates, public.ai_request_log from anon, authenticated;
