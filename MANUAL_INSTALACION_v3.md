# Manual de instalación — ICFES Coach AI V3

Versión: 3.0.0 · Alcance: frontend estático + Supabase + Gemini + Telegram.

> Herramienta independiente. No es un producto oficial del ICFES. No use puntajes ICFES: los resultados son porcentajes de aciertos de prácticas propias.

## 1. Requisitos

- Node.js 20 o superior para pruebas y generación del banco.
- Cuenta de Supabase con Auth, PostgreSQL y Edge Functions.
- Cuenta de Google AI Studio para la clave de Gemini.
- Bot de Telegram creado con BotFather.
- Para recordatorios automáticos: extensiones `pg_cron`, `pg_net` y `vault` en Supabase.
- Para chequeo de Edge Functions: Deno 2 o superior (opcional pero recomendado).

Nunca publique `GEMINI_API_KEY`, `TELEGRAM_BOT_TOKEN`, `CRON_SECRET`, `SUPABASE_SERVICE_ROLE_KEY` ni contraseñas reales en GitHub, `config.js` ni este manual.

## 2. Modo demostración (sin credenciales)

1. Copie esta carpeta a un servidor estático.
2. Ejecute:

```bash
npm test
python -m http.server 8000
```

3. Abra `http://localhost:8000`.
4. Usuarios: `jero@demo.co / jero123`, `gina@demo.co / gina123`, `jose@demo.co / jose123`.

Cada usuario guarda su información por separado. El panel de Telegram indica que las notificaciones reales requieren Supabase y no envía nada.

## 3. Base de datos

En Supabase SQL Editor, ejecute **en este orden**:

1. `supabase/schema.sql` (puede ejecutarse dos veces).
2. `supabase/seed_questions.sql`.
3. `supabase/migrations/20261214_telegram_v3.sql`.

Si usa un proyecto ya instalado con V2, ejecute únicamente la migración V3, pero conserve las dos ejecuciones del esquema si va a repetir pruebas locales desde cero.

Comprobación rápida:

```sql
select tablename from pg_tables
where schemaname = 'public' and tablename like 'telegram_%'
order by tablename;
```

Debe listar `telegram_prefs`, `telegram_link_codes`, `telegram_links`, `telegram_notifications` y `telegram_updates`.

## 4. Usuarios y permisos

1. En Authentication > Providers, habilite Email.
2. En Authentication > URL Configuration, agregue como redirect URL:
   `https://<USUARIO>.github.io/<REPOSITORIO>/`
3. Cree el usuario administrador desde Authentication.
4. Asigne el rol en SQL (solo una vez por correo):

```sql
update public.profiles set role = 'admin' where email = 'admin@ejemplo.com';
```

5. Para el grupo familiar V2, mantenga los correos en `public.family_emails`. El grupo es solo lectura; nadie puede auto-asignarse.

## 5. Secretos de Edge Functions

Ejecute en local con Supabase CLI, o configure cada secreto en Dashboard > Project Settings > Edge Functions > Secrets:

```bash
supabase secrets set SUPABASE_URL=https://<REF>.supabase.co
supabase secrets set SUPABASE_ANON_KEY=<ANON_KEY>
supabase secrets set SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY>

supabase secrets set GEMINI_API_KEY=<GEMINI_API_KEY>
supabase secrets set GEMINI_MODEL=gemini-2.5-flash,gemini-2.5-flash-lite
supabase secrets set ALLOWED_ORIGIN=https://<USUARIO>.github.io

supabase secrets set TELEGRAM_BOT_TOKEN=<TOKEN_DE_BOTFATHER>
supabase secrets set TELEGRAM_WEBHOOK_SECRET=<SECRETO_LARGO_ALEATORIO>
supabase secrets set CRON_SECRET=<OTRO_SECRETO_LARGO_ALEATORIO>
```

Use secretos distintos y aleatorios. `ALLOWED_ORIGIN` debe ser exactamente el origen del sitio (sin barra final). En local puede usar `http://localhost:8000`.

La plantilla `supabase/.env.example` documenta los nombres, pero **no debe subirse con valores reales**.

## 6. Despliegue de Edge Functions

Despliegue las tres funciones:

```bash
supabase functions deploy ai-coach
supabase functions deploy telegram-webhook
supabase functions deploy telegram-notify
```

Si la CLI solicita un `deno.json`, use el incluido en `supabase/functions/deno.json`. No suba `node_modules` generado por Deno.

Comprobación local opcional:

```bash
deno check --config supabase/functions/deno.json \
  supabase/functions/telegram-webhook/index.ts \
  supabase/functions/telegram-notify/index.ts \
  supabase/functions/ai-coach/index.ts
```

## 7. Bot de Telegram

1. En BotFather: `/newbot`, copie el token y el usuario (sin `@`).
2. En `config.js`, rellene `telegramBotUsername` con ese usuario.
3. Desactive privacy mode con `/setprivacy` si quiere que el bot reciba comandos en grupos; para uso privado no es necesario.
4. Registre el webhook:

```bash
curl -X POST "https://api.telegram.org/bot<TOKEN_DE_BOTFATHER>/setWebhook" \
  -d "url=https://<REF>.supabase.co/functions/v1/telegram-webhook" \
  -d "secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```

5. Compruebe:

```bash
curl "https://api.telegram.org/bot<TOKEN_DE_BOTFATHER>/getWebhookInfo"
```

El campo `url` debe apuntar a `telegram-webhook` y `has_custom_certificate` debe ser `false`.

## 8. Vinculación desde la aplicación

1. Inicie sesión como estudiante.
2. En el panel «Notificaciones de Telegram», active las preferencias deseadas y guarde.
3. Pulse «Generar código de vinculación».
4. En un chat privado con el bot, envíe el código de 12 caracteres.
5. El bot confirma la vinculación; el panel mostrará el chat enmascarado.
6. Pulse «Enviar mensaje de prueba».

El código expira en 15 minutos, es de un solo uso y se guarda como hash. El bot nunca muestra el `chat_id` completo en la aplicación.

## 9. Recordatorios programados

El mismo `CRON_SECRET` debe existir como secreto de Edge Function y como secreto de Vault:

```sql
select vault.create_secret('<CRON_SECRET>', 'icfes_cron_secret');

select public.telegram_setup_cron(
  'https://<REF>.supabase.co/functions/v1/telegram-notify'
);
```

Esto crea:

- `icfes-telegram-enqueue`: cada 5 minutos, calcula daily/inactividad/semanal en `America/Bogota`.
- `icfes-telegram-dispatch`: cada 2 minutos, envía la cola pendiente con `x-cron-secret`.

Para detenerlos:

```sql
select public.telegram_remove_cron();
```

La notificación al terminar una práctica se encola mediante trigger de PostgreSQL; no depende de que la pestaña siga abierta.

## 10. Configuración del frontend

`config.js` es público:

```js
export const CONFIG = {
  supabaseUrl: "https://<REF>.supabase.co",
  supabaseAnonKey: "<ANON_KEY>",
  telegramBotUsername: "<USUARIO_DEL_BOT>",
  version: "v3",
};
```

La clave anon es pública y está protegida por RLS. Nunca coloque allí `SERVICE_ROLE_KEY`, `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY` ni `CRON_SECRET`.

Para GitHub Pages: Settings > Pages > Source `main` / `root` (o el directorio publicado). Después confirme que `ALLOWED_ORIGIN` coincide con el dominio resultante.

## 11. Pruebas y comprobaciones

```bash
npm test
python tests/sql/04_telegram_security.py
```

Resultado esperado: 34 pruebas Node y 8 verificaciones SQL estáticas.

Comprobaciones manuales obligatorias antes de usar con estudiantes:

1. Demo: iniciar, responder, entregar y recargar; el resultado debe conservarse.
2. Segundo usuario demo: no debe ver los intentos del primero.
3. Nube: terminar una práctica y ver el mensaje en Telegram en menos de 2 minutos.
4. Enviar el códigoExpirado o usado: el bot debe rechazarlo.
5. Generar tres pruebas en una hora: la cuarta debe rechazarse.
6. Superar 20 consultas de IA en un día: debe mostrar límite.
7. Dejar `ALLOWED_ORIGIN` mal configurado: la petition desde el sitio debe fallar con origen no permitido.
8. Revisar `telegram_notifications`: no debe haber idempotencias duplicadas.

## 12. Solución de problemas

| Síntoma | Causa probable | Acción |
|---|---|---|
| «TELEGRAM_BOT_TOKEN no está configurado» | Falta el secreto | Configurar y redesplegar `telegram-notify` |
| «No autorizado» en el webhook | `secret_token` distinto | Repetir `setWebhook` con el mismo valor |
| El bot no responde `/start` | Webhook mal registrado o privacy mode | Revisar `getWebhookInfo` y `/setprivacy` |
| Mensajes quedan en `pending` | Falta `CRON_SECRET` o cron | Verificar Vault, secreto y `cron.job` |
| «No hay suficientes datos» en resumen | Menos de 4 preguntas o ninguna práctica semanal | Practicar más; es esperado |
| IA devuelve error de cuota | Cuota de Google | Revisar Google AI Studio o cambiar `GEMINI_MODEL` |
| Origen no permitido | `ALLOWED_ORIGIN` incompleto | Poner el origen exacto, sin barra final |

## 13. Limitaciones conocidas

- Banco de 40 preguntas originales; ampliar con revisión docente.
- Simulacro completo en un solo bloque y estructura histórica.
- Sin pantalla legal de privacidad/consentimiento ni borrado de cuenta desde la UI.
- Sin cifrado de extremo a extremo en Telegram: use un chat privado.
- Los resúmenes semanales usan datos reales; si faltan, lo indican en lugar de estimar.
- Integración real requiere credenciales propias: este paquete no incluye ninguna.
