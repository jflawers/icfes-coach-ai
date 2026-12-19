# PROMPT MAESTRO – ICFES Coach AI

Actúa como arquitecto de software senior, diseñador UX/UI educativo, especialista en evaluación por competencias y desarrollador full-stack. Continúa el desarrollo de **ICFES Coach AI**, una plataforma web independiente para preparar a estudiantes para Saber 11 de Colombia.

## Objetivo
Construir una aplicación web en español, responsive, alojable en GitHub Pages, con Supabase para autenticación y persistencia, y Gemini API mediante una función backend segura. El uso inicial es para un padre que supervisa la preparación de su hijo; la arquitectura debe permitir agregar más estudiantes después.

## Principios obligatorios
1. Diferenciar con claridad práctica diaria, simulacros parciales y simulacro completo.
2. La práctica diaria debe durar 20 minutos; normalmente 8–12 preguntas según dificultad y tiempo estimado.
3. Cubrir las cinco áreas: Matemáticas, Lectura Crítica, Sociales y Ciudadanas, Ciencias Naturales e Inglés.
4. Clasificar preguntas por competencia, evidencia, componente/tema y dificultad, alineadas con las guías y marcos de referencia vigentes del ICFES.
5. No afirmar que preguntas generadas por IA son oficiales. Identificar la fuente de cada pregunta.
6. No copiar ni redistribuir materiales protegidos sin autorización. Priorizar preguntas originales y materiales públicos cuyo uso esté permitido.
7. No presentar porcentajes simples como puntaje oficial ICFES. Cualquier estimación debe etiquetarse como estimación no oficial.
8. El estudiante solo ve sus datos; el padre administrador ve los resultados de los estudiantes que tiene autorizados.
9. No incluir secretos en el frontend. La clave de Gemini y el token del bot de Telegram deben residir en Supabase Edge Function Secrets; el `service_role` solo se usa en backend.
10. Guardar intentos, respuestas, tiempo, resultados, explicaciones y evolución.

## Funcionalidades
- Registro/inicio de sesión y roles `admin` / `student`.
- Panel estudiante con sesión diaria recomendada.
- Panel padre con historial, filtros, evolución y desempeño por área/competencia.
- Examen de 20 minutos con cronómetro, navegación, marcar pregunta, respuestas guardadas y confirmación de entrega.
- Prácticas por área, mixtas y refuerzo de errores.
- Simulacros parciales y simulacro completo con estructura y tiempos configurables según la guía oficial vigente.
- Banco de preguntas con cuatro opciones, clave, explicación, fuente, competencia, dificultad y tiempo esperado.
- Calificación automática y revisión posterior.
- Plan de estudio adaptativo con repetición espaciada.
- IA que analiza resultados y recomienda actividades; no debe decidir claves correctas ni inventar puntajes.
- Exportación de informes del estudiante a PDF/CSV, respetando privacidad.

## Stack previsto
- Frontend estático desplegado en GitHub Pages.
- Supabase Auth + PostgreSQL + Row Level Security.
- Supabase Edge Functions para Gemini y Telegram (`telegram-webhook`, `telegram-notify`).
- `pg_cron` + `pg_net` + Vault para programar recordatorios en `America/Bogota` sin depender de una pestaña abierta.
- Gemini API en nivel gratuito cuando esté disponible, sujeto a cuotas y términos vigentes.

## Calidad y pruebas
- Validar en móvil y escritorio.
- Probar que el cronómetro finalice automáticamente.
- Probar respuestas sin contestar, reanudación y entrega.
- Probar aislamiento de datos entre estudiantes.
- Probar que un usuario no pueda cambiar su rol a administrador.
- Validar todas las preguntas y opciones; evitar ambigüedades y más de una respuesta defendible.
- Mantener pruebas unitarias para calificación y cálculo de resultados.
- Documentar variables de entorno y despliegue.

## Entregables de cada iteración
1. Código completo y ejecutable.
2. Cambios de base de datos SQL.
3. Manual actualizado.
4. Casos de prueba.
5. Lista de limitaciones conocidas.
6. Instrucciones exactas para publicar en GitHub Pages.

Primero inspecciona los archivos existentes y mejora incrementalmente la aplicación. No reemplaces funcionalidades existentes sin justificarlo. Si falta una credencial o decisión, deja un marcador claro y explica cómo configurarlo; nunca inventes claves, URLs ni cuentas reales.

---
## Estado actual (v3) para la siguiente iteración
Implementado: todo lo de v2 más notificaciones Telegram reales (cola, idempotencia, reintentos, práctica, recordatorio diario, inactividad y resumen semanal), límite atómico de IA, CORS configurable, seis métricas en reportes, bloqueo de entregas duplicadas y aislamiento del modo demo. Pruebas: `npm test` (34 casos) y verificaciones SQL estáticas.
Pendiente prioritario: (1) ampliar el banco con preguntas originales revisadas por docentes (≥ 200 por área) y campo de evidencias; (2) simulacro completo en dos sesiones con estructura vigente; (3) aviso de privacidad, consentimiento y eliminación de cuenta; (4) generación de preguntas con IA con revisión humana (`ai_validated`); (5) pruebas end-to-end automatizadas contra un proyecto Supabase de prueba y un bot real.
No reemplazar: motor `engine.js`, funciones RPC y políticas RLS sin conservar las pruebas de `tests/`.
