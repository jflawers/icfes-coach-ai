// Estructura de referencia para simulacros. ¡VERIFICAR con la guía de orientación vigente del ICFES!
// (https://www.icfes.gov.co/caja-de-herramientas-saber-11/). Desde 2026 el ICFES contempla cuadernillo estándar y
// versión adaptada, y los números pueden cambiar. Edite estos valores cuando cambien: no hace falta tocar nada más.
export const EXAM_STRUCTURE = {
  reference: "Valores históricos de referencia (2 sesiones de 4 h 30 min). Verifique la guía vigente.",
  totalMinutes: 540,
  questions: { math: 50, reading: 41, social: 50, science: 58, english: 55 },
};
export const SCALE_OPTIONS = [
  { value: 0.25, label: "25 % (reducido)" },
  { value: 0.5, label: "50 % (medio)" },
  { value: 1, label: "100 % (tamaño de referencia)" },
];
