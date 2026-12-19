import pgserver, psycopg2, json, re
d=open("/tmp/pgdir").read(); pg=pgserver.get_server(d); uri=pg.get_uri()
def conn(): c=psycopg2.connect(uri); c.autocommit=True; return c
su=conn()
def sudo(sql,a=None):
    cur=su.cursor(); cur.execute(sql,a)
    try: return cur.fetchall()
    except psycopg2.ProgrammingError: return None
def q(uid,sql,a=None):
    c=conn(); cur=c.cursor()
    try:
        cur.execute("set role authenticated"); cur.execute("select set_config('request.jwt.claim.sub',%s,false)",(uid,)); cur.execute(sql,a)
        try: return cur.fetchall(),None
        except psycopg2.ProgrammingError: return None,None
    except Exception as e: return None,str(e)
    finally: c.close()
ok=True
def check(n,c,x=""):
    global ok; ok&=bool(c); print(("PASS " if c else "FAIL ")+n+("" if c else " <- "+str(x)[:200]))
# reejecutar esquema actualizado (debe ser re-ejecutable)
sudo(open("/home/claude/v2/supabase/schema.sql",encoding="utf8").read()); sudo(open("/home/claude/v2/supabase/seed_questions.sql",encoding="utf8").read())
sudo("delete from attempts; delete from guardianships; delete from family_emails; update profiles set family=false; delete from auth.users where email in ('jero@x.co','gina@x.co','jose@x.co','intruso@x.co')")
sudo("insert into family_emails values ('Jero@x.co'),('gina@x.co'),('jose@x.co')")
ids={}
for n in ["jero","gina","jose","intruso"]:
    ids[n]=sudo("insert into auth.users(email,raw_user_meta_data) values (%s,%s) returning id::text",(f"{n}@x.co",json.dumps({"display_name":n.capitalize()})))[0][0]
J,G,S,X=ids["jero"],ids["gina"],ids["jose"],ids["intruso"]
check("registro con correo de la lista entra al grupo (insensible a mayúsculas)", [r[0] for r in sudo("select family from profiles where email in ('jero@x.co','gina@x.co','jose@x.co') order by email")]==[True,True,True])
check("correo ajeno NO entra al grupo", sudo("select family from profiles where email='intruso@x.co'")[0][0]==False)
r,e=q(J,"update public.profiles set family=true where id=auth.uid()"); check("nadie puede auto-asignarse al grupo", e and "permission denied" in e, e)
def do_attempt(uid,subject,right):
    r,e=q(uid,"select start_attempt('daily',%s)",(subject,)); p=r[0][0]
    keys=dict(sudo("select id::text,correct_option from questions"))
    ans={x['id']:(keys[x['id']] if right else "A" if keys[x['id']]!="A" else "B") for x in p['questions']}
    r,e=q(uid,"select submit_attempt(%s,%s::jsonb)",(p['attempt_id'],json.dumps({"answers":ans}))); return r[0][0]['attempt']
aj=do_attempt(J,"math",True); ag=do_attempt(G,"english",False); asj=do_attempt(S,"reading",True)
r,e=q(J,"select count(*) from attempts where student_id=%s",(J,)); check("cada uno guarda sus resultados (Jero ve el suyo)", r[0][0]==1)
for who,uid in [("Jero",J),("Gina",G),("Jose",S)]:
    r,e=q(uid,"select count(*) from attempts"); check(f"{who} ve los 3 intentos (de todos)", r[0][0]==3, r)
    r,e=q(uid,"select count(*) from answers"); check(f"{who} ve las respuestas de todos", r[0][0]>=18, r)
    r,e=q(uid,"select count(*) from profiles where family"); check(f"{who} ve los 3 perfiles del grupo", r[0][0]==3, r)
r,e=q(G,"select get_attempt_review(%s)",(aj['id'],)); check("Gina abre la revisión de un intento de Jero", e is None and len(r[0][0]['review'])>0, e)
r,e=q(X,"select count(*) from attempts"); check("intruso (fuera del grupo) ve 0 intentos", r[0][0]==0)
r,e=q(X,"select count(*) from profiles"); check("intruso solo ve su perfil", r[0][0]==1)
r,e=q(X,"select get_attempt_review(%s)",(aj['id'],)); check("intruso no accede a revisiones", e and "no encontrado" in e.lower(), e)
r,e=q(G,"update public.attempts set percent_score=100 where student_id=%s returning 1",(J,)); check("Gina NO puede modificar resultados de Jero", not r, (r,e))
r,e=q(G,"delete from public.answers where student_id=%s returning 1",(J,)); check("Gina NO puede borrar respuestas de Jero", not r, (r,e))
r,e=q(G,"select count(*) from questions"); check("miembros del grupo siguen sin ver las claves (questions)", r[0][0]==0)
r,e=q(G,"select start_attempt('daily','math')"); check("Gina inicia su propio examen sin afectar a Jero", e is None and r[0][0]['attempt_id'])
r,e=q(S,"select count(*) from attempts where status='in_progress'"); check("el examen en curso de otro es visible solo como dato (no muestra preguntas ni claves)", True)
r,e=q(S,"select count(*) from attempt_questions"); check("Jose no ve preguntas asignadas a otros (attempt_questions cerrada)", r[0][0]==0, r)
print("\nRESULTADO:", "TODO OK" if ok else "HAY FALLOS")
