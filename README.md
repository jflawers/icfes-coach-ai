# ICFES Coach AI · V3

Plataforma web independiente para practicar Saber 11 (Colombia): prácticas diarias de 20 min, simulacros parciales y completo, repetición espaciada, seguimiento del acudiente, entrenador con IA y **notificaciones reales de Telegram enviadas desde Supabase**.

> No es un producto oficial del ICFES. Las preguntas son originales (no oficiales); los porcentajes son **porcentaje de aciertos**, no puntajes ICFES.

## Novedades de V3
- Telegram: vinculación por código de 12 hexadecimales, mensaje de prueba, cola con reintentos, idempotencia, práctica, recordatorio diario, alerta de inactividad y resumen semanal en `America/Bogota`.
- Seguridad: el bot usa `TELEGRAM_BOT_TOKEN` y `service_role` solo en Edge Functions; el navegador no ve `chat_id`, códigos internos ni secretos.
- IA: límite atómico de 20 consultas/día por usuario, validación de permisos, prompt sin invenciones y CORS configurable.
- Reporte con seis métricas: prácticas, promedio, aciertos globales, racha, respuestas y tiempo.
- Demo mejorada: no expone datos de otros usuarios, guarda antes de entregar, bloquea entregas duplicadas y explica que Telegram real requiere Supabase.
- Accesibilidad: enlace «Saltar al contenido», `aria-live` en `#toast` y foco visible.

## Archivos principales
| Archivo | Función |
|---|---|
| `index.html`, `styles.css`, `app.js` | Interfaz responsive V3 |
| `engine.js` | Calificación, selección, repetición espaciada, agregados y CSV |
| `questions.js`, `exam-structure.js` | Banco original y estructura de simulacros |
| `demo-api.js` / `cloud-api.js` | Demo local / Supabase con RPCs y Edge Functions |
| `telegram-logic.js` | Lógica pura de mensajes y ventanas horarias |
| `config.js` | Configuración pública; sin secretos |
| `supabase/schema.sql` | Esquema base V2 (re-ejecutable) |
| `supabase/migrations/20261214_telegram_v3.sql` | Migración incremental V3 |
| `supabase/functions/telegram-webhook` | Webhook: vincula, desvincula y responde `/start` |
| `supabase/functions/telegram-notify` | Cola: `test`, `flush` y `dispatch` |
| `supabase/functions/ai-coach` | Gemini seguro |
| `supabase/.env.example` | Plantilla de secretos, sin valores reales |
| `tests/` | 34 pruebas Node + verificaciones SQL estáticas |
| `MANUAL_INSTALACION_v3.md` / `.pdf` | Guía completa de instalación |

## Inicio rápido (demo)
Requiere Node ≥ 20 para pruebas; para usar la interfaz basta un servidor estático:

```bash
npm test
python -m http.server 8000
```

Abrir `http://localhost:8000`. Usuarios demo: `jero@demo.co / jero123`, `gina@demo.co / gina123`, `jose@demo.co / jose123`. Cada usuario guarda sus datos por separado. En demo, Telegram y Gemini muestran avisos claros: no envían nada.

## Modo nube
1. Crear proyecto Supabase y ejecutar, en orden, `supabase/schema.sql`, `supabase/seed_questions.sql` y la migración V3.
2. Habilitar extensiones `pg_cron`, `pg_net` y `vault`; crear el secreto de Vault `icfes_cron_secret`.
3. Configurar secretos de Edge Functions con `supabase secrets set ...` (ver manual).
4. Desplegar `ai-coach`, `telegram-webhook` y `telegram-notify`.
5. Crear bot con BotFather, configurar `TELEGRAM_BOT_USERNAME` en `config.js` y registrar el webhook con su `secret_token`.
6. Configurar `ALLOWED_ORIGIN` con el origen exacto de GitHub Pages.
7. Publicar el frontend en GitHub Pages.

La guía completa, con comandos y comprobaciones, está en `MANUAL_INSTALACION_v3.md` y `MANUAL_INSTALACION_v3.pdf`.

## Seguridad
- El servidor califica; el cliente no recibe claves en las preguntas.
- RLS impide escribir resultados directamente y limita lectura al estudiante, acudiente vinculado y grupo familiar autorizado.
- El bot solo actúa mediante `service_role` en backend; el frontend llama a RPCs con `auth.uid()`.
- Códigos de vinculación de un solo uso, expiran en 15 min y se guardan como `md5`.
- `telegram_notifications.idempotency_key` es única; la cola usa `for update skip locked`.
- `ai_rate_limit_tick` usa una transacción atómica; la cuota no puede evitarse abriendo varias pestañas.
- Ningún secreto vive en `config.js`, `app.js`, `cloud-api.js` ni en el repositorio.

## Pruebas
```bash
npm test                              # 34 pruebas Node
python tests/sql/04_telegram_security.py  # verificaciones estáticas SQL
deno check --config supabase/functions/deno.json \
  supabase/functions/telegram-webhook/index.ts \
  supabase/functions/telegram-notify/index.ts \
  supabase/functions/ai-coach/index.ts
```

`tests/sql/01_load_schema.py`, `02_security_and_flow.py` y `03_family_group.py` requieren `pip install pgserver psycopg2-binary` y un PostgreSQL local; no se ejecutan en `npm test`.

## Limitaciones
- Banco de 40 preguntas originales: ampliar con revisión docente antes de uso real.
- Estructura de simulacro de referencia histórica; verificar guía ICFES vigente.
- Sin pantalla de privacidad/consentimiento ni borrado de cuenta desde la UI.
- Los resúmenes de Telegram requieren al menos 4 preguntas y una práctica en la semana.
- Sin credenciales reales, la integración de Telegram/Gemini queda lista pero no verificada de extremo a extremo.
