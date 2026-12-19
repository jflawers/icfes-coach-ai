# Pruebas SQL opcionales (requieren: pip install pgserver psycopg2-binary). Ejecutar en orden: 01 y luego 02.
# 01 carga el esquema en un PostgreSQL embebido; 02 crea usuarios de prueba (ver 02) y verifica RLS y calificación.
import pgserver, psycopg2, json, re, uuid
d=open("/tmp/pgdir").read(); pg=pgserver.get_server(d); uri=pg.get_uri()
A,B1,B2="00000000-0000-0000-0000-0000000000a1","00000000-0000-0000-0000-0000000000b1","00000000-0000-0000-0000-0000000000b2"
def conn(): c=psycopg2.connect(uri); c.autocommit=True; return c
su=conn()
def sudo(sql,args=None):
    cur=su.cursor(); cur.execute(sql,args)
    try: return cur.fetchall()
    except psycopg2.ProgrammingError: return None
def q(uid, sql, args=None):
    """Ejecuta como rol 'authenticated' con auth.uid()=uid. Devuelve (filas, error)."""
    c=conn(); cur=c.cursor()
    try:
        cur.execute("set role authenticated"); cur.execute("select set_config('request.jwt.claim.sub',%s,false)",(uid,))
        cur.execute(sql,args)
        try: return cur.fetchall(), None
        except psycopg2.ProgrammingError: return None, None
    except Exception as e: return None, str(e).strip()
    finally: c.close()
ok_all=True
def check(name, cond, extra=""):
    global ok_all; ok_all&=bool(cond); print(("PASS " if cond else "FAIL ")+name+("" if cond else "  <- "+str(extra)[:300]))
sudo("delete from public.attempts; delete from public.guardianships; delete from public.link_codes; delete from public.question_progress;")
check("rol admin de metadata ignorado al registrarse", sudo("select role from profiles where email='otro@x.co'")[0][0]=="student")
r,e=q(B1,"update public.profiles set role='admin' where id=auth.uid()"); check("estudiante NO puede cambiar su rol", e and "permission denied" in e, e)
r,e=q(A,"update public.profiles set role='student' where id=auth.uid()"); check("ni siquiera el admin puede editar la columna role", e and "permission denied" in e, e)
r,e=q(B1,"select count(*) from public.questions"); check("estudiante ve 0 filas de questions", r[0][0]==0, (r,e))
r,e=q(B1,"insert into public.attempts(student_id,exam_title,status,percent_score) values (auth.uid(),'x','completed',100)"); check("insert directo en attempts bloqueado", e and "row-level security" in e, e)
r,e=q(B1,"insert into public.answers(attempt_id,is_correct) values (gen_random_uuid(),true)"); check("insert directo en answers bloqueado", e is not None, e)
r,e=q(B1,"insert into public.question_progress(student_id,question_id) select auth.uid(), id from questions limit 1"); check("insert directo en question_progress bloqueado", e is not None, e)
r,e=q(B1,"insert into public.guardianships(guardian_id,student_id) values (%s,%s)",(B1,B2)); check("insert directo en guardianships bloqueado", e is not None, e)
r,e=q(B1,"select count(*) from public.link_codes"); check("link_codes no legible directamente", (e and 'permission' in e) or r[0][0]==0, (r,e))

r,e=q(B1,"select start_attempt('daily','math')"); p=r[0][0] if r else None; check("start_attempt ok", p and len(p['questions'])>=6, e)
qs=p['questions']; aid=p['attempt_id']; print("   preguntas en sesión diaria de Matemáticas:",len(qs), "· tiempo esperado:",sum(x['secs'] for x in qs),"s")
check("payload NO contiene clave/explicación", all(set(x.keys())=={'id','position','area','competency','component','difficulty','secs','q','opts'} for x in qs), qs[0].keys())
r,e=q(B1,"select start_attempt('daily')"); check("segundo examen en curso rechazado", e and "en curso" in e, e)
r,e=q(B1,"select get_active_attempt()"); check("reanudar devuelve el mismo intento", r[0][0]['attempt_id']==aid, e)
r,e=q(B1,"select save_progress(%s,%s::jsonb)",(aid,json.dumps({"answers":{qs[0]['id']:"A"},"times":{}}))); check("guardar borrador", e is None, e)
q(B2,"select save_progress(%s,%s::jsonb)",(aid,json.dumps({"answers":{qs[0]['id']:"D"}})))
check("otro estudiante no altera borrador ajeno", sudo("select draft->'answers'->>%s from attempts where id=%s",(qs[0]['id'],aid))[0][0]=="A")
keys=dict(sudo("select id::text, correct_option from questions"))
ans={x['id']:keys[x['id']] for x in qs}; wrong=qs[0]['id']; ans[wrong]="A" if keys[wrong]!="A" else "B"; blank=qs[1]['id']; ans.pop(blank)
r,e=q(B1,"select submit_attempt(%s,%s::jsonb)",(aid,json.dumps({"answers":ans,"times":{qs[2]['id']:45}}))); res=r[0][0] if r else None
n=len(qs); check(f"calificación servidor: {n-2}/{n}", res and res['attempt']['correct_count']==n-2 and res['attempt']['total_questions']==n, e or res and res['attempt'])
check("porcentaje correcto", res and abs(float(res['attempt']['percent_score'])-round((n-2)*100/n,1))<0.01, res['attempt']['percent_score'] if res else e)
check("revisión trae clave y explicación", res and all('why' in x and 'correct' in x for x in res['review']))
check("respuesta sin contestar = incorrecta", [x for x in res['review'] if x['question_id']==blank][0]['is_correct'] is False)
check("tiempo por pregunta guardado", sudo("select seconds_spent from answers where question_id=%s and attempt_id=%s",(qs[2]['id'],aid))[0][0]==45)
r,e=q(B1,"select submit_attempt(%s,%s::jsonb)",(aid,json.dumps({"answers":{x['id']:keys[x['id']] for x in qs}}))); check("reenviar es idempotente", r[0][0]['attempt']['correct_count']==n-2, e)
check("2 preguntas falladas/vacías → caja 1", sudo("select count(*) from question_progress where box=1 and times_wrong=1")[0][0]==2)
check("acertadas → caja 1 con repaso en ~1 día", sudo("select count(*) from question_progress where times_wrong=0 and next_review between now()+interval '23 hours' and now()+interval '25 hours'")[0][0]==n-2)
r,e=q(B2,"select count(*) from answers"); check("otro estudiante ve 0 respuestas ajenas", r[0][0]==0)
r,e=q(B2,"select count(*) from attempts"); check("otro estudiante ve 0 intentos ajenos", r[0][0]==0)
r,e=q(B2,"select get_attempt_review(%s)",(aid,)); check("otro estudiante NO accede a revisión ajena", e and "no encontrado" in e.lower(), e)
r,e=q(A,"select count(*) from attempts"); check("admin sin vínculo ve 0 intentos", r[0][0]==0)
r,e=q(A,"select get_attempt_review(%s)",(aid,)); check("admin sin vínculo no accede", e and "no encontrado" in e.lower(), e)
r,e=q(A,"select count(*) from profiles"); check("admin sin vínculo ve solo su perfil", r[0][0]==1, r)

r,e=q(A,"select generate_link_code()"); check("admin no genera códigos", e and "Solo los estudiantes" in e, e)
r,e=q(B1,"select generate_link_code()"); code=r[0][0]['code']; check("estudiante genera código de 8 caracteres", re.fullmatch(r"[0-9A-F]{8}",code), r)
r,e=q(B2,"select redeem_link_code(%s)",(code,)); check("estudiante no puede canjear", e and "Solo el administrador" in e, e)
r,e=q(A,"select redeem_link_code('ZZZZZZZZ')"); check("código inválido", e and "inválido" in e, e)
sudo("update link_codes set expires_at=now()-interval '1 minute'"); r,e=q(A,"select redeem_link_code(%s)",(code,)); check("código vencido rechazado", e and "inválido" in e, e)
r,e=q(B1,"select generate_link_code()"); code=r[0][0]['code']
r,e=q(A,"select redeem_link_code(lower(%s))",(code,)); check("admin canjea (insensible a mayúsculas)", r and r[0][0]['student_id']==B1, e)
r,e=q(A,"select redeem_link_code(%s)",(code,)); check("código de un solo uso", e and "inválido" in e, e)
r,e=q(A,"select count(*) from attempts"); check("admin vinculado ve 1 intento", r[0][0]==1, r)
r,e=q(A,"select count(*) from answers"); check("admin vinculado ve respuestas", r[0][0]==n)
r,e=q(A,"select get_attempt_review(%s)",(aid,)); check("admin vinculado accede a revisión", e is None and len(r[0][0]['review'])==n, e)
r,e=q(A,"select count(*) from profiles"); check("admin ve su perfil + el del hijo (no 'otro')", r[0][0]==2, r)
r,e=q(A,"update public.attempts set percent_score=0 returning 1"); check("admin no puede editar intentos", not r, (r,e))
r,e=q(B2,"select count(*) from guardianships"); check("tercero no ve vínculos ajenos", r[0][0]==0)
r,e=q(B1,"select count(*) from guardianships"); check("estudiante ve su vínculo", r[0][0]==1)
r,e=q(B1,"select count(*) from profiles"); check("estudiante ve su perfil + su acudiente", r[0][0]==2, r)
r,e=q(B1,"delete from guardianships"); r2,_=q(A,"select count(*) from attempts"); check("estudiante puede revocar el vínculo", r2[0][0]==0, r2)

r,e=q(B1,"select start_attempt('review')"); check("review sin vencidas → mensaje claro", e and "por repasar" in e, e)
sudo("update question_progress set next_review=now()-interval '1 day'")
r,e=q(B1,"select start_attempt('review')"); check("review con vencidas", r and len(r[0][0]['questions'])==n, e)
sudo("update attempts set started_at=now()-interval '30 minutes' where status='in_progress'")
r,e=q(B1,"select get_active_attempt()"); check("intento vencido se califica solo (devuelve null)", r and r[0][0] is None, (r,e))
check("…y quedó completado", sudo("select count(*) from attempts where status='completed'")[0][0]==2)
r,e=q(B1,"select start_attempt('partial','science',5,30)"); check("parcial 30 min = 1800 s y 5 preguntas", r and r[0][0]['limit_seconds']==1800 and len(r[0][0]['questions'])==5, e)
r,e=q(B1,"select submit_attempt(%s,'{}'::jsonb)",(r[0][0]['attempt_id'],))
r,e=q(B1,"select start_attempt('partial',null,5,30)"); check("parcial exige área", e and "requiere" in e, e)
r,e=q(B1,"select start_attempt('full',null,0,120,%s::jsonb)",(json.dumps({"math":3,"reading":2,"social":1,"science":0,"english":99}),))
check("completo respeta conteos y topa por banco (3+2+1+0+8)", r and len(r[0][0]['questions'])==14, e)
r,e=q(B1,"select start_attempt('hack')"); check("tipo inválido", e and "inválido" in e, e)
conn_anon=conn(); cur=conn_anon.cursor()
try: cur.execute("set role anon"); cur.execute("select start_attempt('daily')"); check("anon no puede llamar RPC", False)
except Exception as ex: check("anon no puede llamar RPC", "permission denied" in str(ex), ex)
conn_anon.close()
r,e=q(B1,"select _finalize_attempt(gen_random_uuid(),'{}'::jsonb)"); check("funciones internas no expuestas", e and "permission denied" in e, e)
print("\nRESULTADO GLOBAL:", "TODO OK" if ok_all else "HAY FALLOS")

qid=sudo("select id::text from questions limit 1")[0][0]
r,e=q(B1,"insert into public.question_progress(student_id,question_id,box) values (auth.uid(),%s,5)",(qid,))
print("RECHEQUEO insert directo en question_progress:", "BLOQUEADO ("+e.split(chr(10))[0]+")" if e else "¡PERMITIDO!")
r,e=q(B1,"update public.question_progress set box=5 where student_id=auth.uid() returning 1")
print("RECHEQUEO update directo en question_progress:", "BLOQUEADO" if not r else "¡PERMITIDO!", e)
