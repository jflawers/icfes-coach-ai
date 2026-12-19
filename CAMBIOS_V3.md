# Cambios V3 respecto a V2

## Funcionales
- Panel «Notificaciones Telegram» para estudiante y acudiente con preferencias, código de vinculación, desvinculación, mensaje de prueba e historial.
- Notificaciones reales: al terminar práctica, recordatorio diario, alerta de 3 días de inactividad y resumen semanal.
- Reportes con seis métricas y cálculo global de aciertos/racha.
- Análisis de errores en la revisión.
- IA con plan semanal y diagnóstico basado en datos reales, sin puntajes oficiales ni invenciones.

## Seguridad
- Token de Telegram, clave Gemini y `service_role` solo en Secrets/Edge Functions.
- RPCs de Telegram validan `auth.uid()` o relación de acudiente; las tablas nuevas no son accesibles directamente por `anon`/`authenticated`.
- Códigos de vinculación de 12 hexadecimales, un solo uso y 15 minutos de vigencia; hash `md5`.
- Cola con `idempotency_key` única y `for update skip locked`; reintentos máximo 3.
- Webhook valida `x-telegram-bot-api-secret-token`; cron valida `x-cron-secret`.
- Límite de IA atómico (20/día/usuario) y CORS configurable.
- Demo aislada por usuario y sin secretos.

## Técnicos
- Migración `supabase/migrations/20261214_telegram_v3.sql`.
- Edge Functions `telegram-webhook` y `telegram-notify`; `ai-coach` reforzada.
- `telegram-logic.js` para mensajes y ventanas horarias en `America/Bogota`.
- `npm test` ampliado a 34 pruebas; verificación estática SQL y chequeo Deno.

## Compatibilidad
- Se conservan `engine.js`, RPCs y RLS de V2, junto con las pruebas originales.
- V2 queda intacta en su carpeta original; V3 es una carpeta independiente.
