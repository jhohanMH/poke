/**
 * Supuestos del modelo. No son estadísticas de ningún jugador ni frecuencias GTO: son el punto de
 * partida, se enseñan en pantalla y la evidencia los mueve. Ninguno interviene en el cálculo del EV, que
 * sale solo de la solución; deciden cómo se leen los rangos y cuándo me aparto del equilibrio.
 */
export const ASSUMPTIONS = {
  /** Parte de las acciones que cualquiera hace fuera de guion, con la mano que sea. */
  slip: 0.02,
  /**
   * Cuánto puede separarse un jugador desconocido del equilibrio (desviación típica en logit).
   * Con 0,8, una frecuencia del 50 % queda entre el 17 % y el 83 % en 19 de cada 20.
   */
  spread: 0.8,
  /** Probabilidad, en cada mano, de que haya cambiado de forma de jugar y lo visto ya no valga. */
  change: 0.02,
  /** Manos de evidencia que hacen falta para igualar al ancho de rango supuesto. */
  rangeWeight: 8,
  /** Probabilidad de que ya haya pasado el umbral a partir de la cual cambio de plan. */
  switchAt: 0.8,
  /** Decisiones suyas que hay que haber visto antes de apartarse del equilibrio. */
  minEvidence: 3,
  /** Si el equilibrio hace menos que esto alguna acción de la línea, los rangos que salen de ella valen poco. */
  rare: 0.05,
  /** Por debajo de esto, la línea casi no existe y ni siquiera se sugiere una jugada. */
  unknown: 0.02,
} as const;
