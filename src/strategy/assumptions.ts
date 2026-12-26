/**
 * Supuestos del modelo del rival. No son estadísticas de ningún jugador ni frecuencias GTO: son el
 * punto de partida, se enseñan en pantalla y la evidencia los mueve.
 */
export const ASSUMPTIONS = {
  /**
   * Diferencia de EV, en fracción del bote, que el rival confunde con un empate. Para leer lo que ya
   * hizo se le supone más impreciso que para predecir lo que hará: dudar en los dos sentidos evita
   * tanto las lecturas demasiado finas como contar con errores que no se le han visto.
   */
  noiseReading: 0.05,
  noiseAhead: 0.02,
  /**
   * Parte de sus decisiones que toma a ojo, con ese margen de error. En el resto juega como el
   * equilibrio. Va en el mismo orden: al leer lo que hizo y al predecir lo que hará.
   */
  byEyeReading: 0.3,
  byEyeAhead: 0.15,
  /**
   * Cuánto puede separarse un jugador desconocido de la referencia (desviación típica en logit).
   * Con 0,8, una frecuencia de referencia del 50 % queda entre el 17 % y el 83 % en 19 de cada 20.
   */
  spread: 0.8,
  /** Probabilidad, en cada mano, de que haya cambiado de forma de jugar y lo visto ya no valga. */
  change: 0.02,
  /** Manos de evidencia que hacen falta para igualar al ancho de rango supuesto. */
  rangeWeight: 8,
  /** Probabilidad de que el plan ajustado sea mejor a partir de la cual se cambia de plan. */
  switchAt: 0.8,
  /** Decisiones suyas que hay que haber visto antes de apartarse del plan de partida. */
  minEvidence: 3,
  /**
   * Una acción que la referencia hace menos que esto se marca como rara: su lectura vale poco. Y una
   * jugada mía que el equilibrio usa menos que esto se considera ajena a él.
   */
  rare: 0.05,
  /** Error que se supone en el flop, en fracción del bote, cuando solo dio tiempo a una muestra de cartas. */
  loneSample: 0.15,
  /** Diferencias de EV menores que esta fracción del bote se tratan como empate. */
  tie: 0.015,
  /** Margen para considerar que dos jugadas valen lo mismo en el equilibrio, que nunca es exacto. */
  evenInTheory: 0.03,
} as const;
