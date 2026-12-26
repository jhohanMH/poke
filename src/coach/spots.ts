/** Ejercicios originales, no historiales reales ni frecuencias GTO.
 * pot es el bote ANTES de la apuesta. En defensa, bet es el all-in efectivo.
 * En ataque, se juega en posición en el river y solo se modela pagar o retirarse.
 * Un rango de pago es P(pagar | combo, tamaño), aplicado al peso de llegada.
 */
export type Model =
  | { kind: "defend"; range: string; bet: number }
  | { kind: "attack"; range: string; small: string; large: string };

export interface Spot {
  title: string;
  hero: string;
  board: string;
  pot: number;
  read: string;
  lesson: string;
  model: Model;
}
export interface Pair {
  change: string;
  cases: [Spot, Spot];
}

function pair(
  common: Pick<Spot, "title" | "hero" | "board" | "pot">,
  change: string,
  a: Pick<Spot, "read" | "lesson" | "model">,
  b: Pick<Spot, "read" | "lesson" | "model"> & { hero?: string },
): Pair {
  return { change, cases: [{ ...common, ...a }, { ...common, ...b }] };
}
const shove = (bet: number, range: string): Model => ({ kind: "defend", bet, range });
const river = (range: string, small: string, large: string): Model => ({ kind: "attack", range, small, large });
export const PAIRS: Pair[] = [
  pair({ title: "¿Le crees el all-in?", hero: "Kc Qd", board: "Ks 9d 6h 3c 2s", pot: 20 },
    "Cambia cuántas veces convierte su proyecto fallido en farol.",
    { read: "Va all-in con 99, 66 y todos sus J10 del mismo palo que fallaron la escalera.",
      model: shove(20, "99,66,JTs"),
      lesson: "Mi rey solo atrapa faroles. Cuento seis tríos y cuatro proyectos fallidos. Incluso si pierdo seis veces de diez, el bote compensa esas derrotas." },
    { read: "Apuesta con tríos de nueves o seises, pero solo farolea la mitad de las veces que falla su J10 del mismo palo.",
      model: shove(20, "99,66,JTs:0.5"),
      lesson: "Los cuatro proyectos pesan como dos. Ahora solo gano una de cada cuatro veces y el precio exige una de cada tres." }),
  pair({ title: "El corazón que sobra", hero: "Ah Jh", board: "8h 5h Ks 2c", pot: 30 },
    "Solo cambia el precio de ver la última carta.",
    { read: "Te cubre y empuja con un trío de reyes, ochos o cincos. Solo falta el river.",
      model: shove(14, "KK,88,55"),
      lesson: "Descarto los corazones que emparejan la mesa. Aunque complete color, un full o un póker me gana. De las 44 cartas posibles contra cada mano, solo siete me dan la victoria." },
    { read: "Va all-in con trío de reyes, ochos o cincos. Solo queda el river.",
      model: shove(6, "KK,88,55"),
      lesson: "Son los mismos siete corazones limpios. Este precio me permite pagar sin necesitar fichas extra en el river." }),
  pair({ title: "¿Cuánto te pagan?", hero: "As Qh", board: "Qc 8s 4d 2c 9d", pot: 24 },
    "Cambia qué manos peores pagan una apuesta grande.",
    { read: "Pasa. Paga un tercio con todo su rango, pero el bote solo con AQ o trío.",
      model: river("88,44,AQ,QJ,QT,JJ,TT","88,44,AQ,QJ,QT,JJ,TT","88,44,AQ"),
      lesson: "Quiero que sus damas peores, jotas y dieces paguen. Al apostar el bote expulso justo a esas manos y solo empato o pierdo cuando me pagan." },
    { read: "Pasa. Paga un tercio con todo su rango. Paga el bote con todas sus damas y sus tríos.",
      model: river("88,44,AQ,QJ,QT,JJ,TT","88,44,AQ,QJ,QT,JJ,TT","88,44,AQ,QJ,QT"),
      lesson: "Esta vez sí me pagan suficientes damas peores. Cobrar más a esas manos compensa dejar escapar a las parejas de mano." }),
  pair({ title: "El precio de un proyecto", hero: "Js Ts", board: "9s 8s 2d", pot: 18 },
    "Cambia la fuerza del rango que empuja, sin mover el precio.",
    { read: "Te pone all-in con pareja de ases o reyes. Tienes proyecto de color y de escalera abierta.",
      model: shove(60, "AA,KK"),
      lesson: "Una dama o un siete completan mi escalera. No cuento dos veces los que también hacen color. Con dos cartas por venir tengo suficiente contra una pareja." },
    { read: "Esta vez solo te pone all-in con trío de nueves, ochos o doses.",
      model: shove(60, "99,88,22"),
      lesson: "Aun completando la escalera o el color en el turn, puedo perder si la mesa se empareja. Cuento el turn y el river juntos antes de comprometerme." }),
  pair({ title: "Una pareja incómoda", hero: "Kh Jc", board: "Ks 8d 5h 3c 2s", pot: 30 },
    "Las mismas manos llegan al river, pero cambia quién paga pequeño.",
    { read: "Pasa. Con KQ, AK y tríos paga ambos tamaños. Con sus parejas de mano y K10 se retira ante cualquiera.",
      model: river("AK,KQ,88,KT,QQ,JJ,TT,99","AK,KQ,88","AK,KQ,88"),
      lesson: "Mi pareja gana a menudo si paso. Apostar solo añade dinero cuando voy perdiendo. Puedo cobrar el bote sin inflarlo." },
    { read: "Pasa. Paga un tercio con todo su rango. Solo paga el bote con KQ, AK y tríos.",
      model: river("AK,KQ,88,KT,QQ,JJ,TT,99","AK,KQ,88,KT,QQ,JJ,TT,99","AK,KQ,88"),
      lesson: "La apuesta pequeña ahora cobra a manos que antes abandonaban. Si apuesto más, vuelvo a aislarme contra las mejores." }),
  pair({ title: "El farol que bloqueas", hero: "Kc Jd", board: "Kh 9s 6s 3c 2d", pot: 20 },
    "Solo cambia el palo de tu jota. El rival juega igual.",
    { read: "Va all-in con 99, 66 y cuatro proyectos de picas fallidos. Dos de esos faroles llevan la jota de picas.",
      model: shove(20, "99,66,AsJs,QsJs,AsTs,QsTs"),
      lesson: "Con la jota de diamantes dejo vivos los cuatro faroles. No tengo que vencer a un trío, me basta con atrapar suficientes proyectos." },
    { hero: "Kc Js", read: "Va all-in con 99, 66 y proyectos de picas fallidos como AJ, QJ, A10 y Q10. Mira el palo de tu jota.",
      model: shove(20, "99,66,AsJs,QsJs,AsTs,QsTs"),
      lesson: "La jota de picas que tengo en la mano elimina dos de sus cuatro faroles y ningún trío. Mi pareja es igual de fuerte, pero ahora me conviene retirarme." }),
  pair({ title: "¿Puedes tirar una pareja?", hero: "8s 7s", board: "Kc Qh 6s 5d 2h", pot: 18 },
    "Cambia la reacción de sus damas a una apuesta del bote.",
    { read: "Pasa. KJ y K10 pagan siempre. QJ y Q10 pagan un tercio, pero se retiran ante el bote. 99 abandona siempre.",
      model: river("KJ,KT,QJ,QT,99","KJ,KT,QJ,QT","KJ,KT"),
      lesson: "Con ocho alto no gano al mostrar. Necesito más de la mitad de abandonos si arriesgo el bote. Las damas y los nueves juntos superan esa marca." },
    { read: "Pasa. Paga ambos tamaños con KJ, K10, QJ y Q10. Solo abandona 99.",
      model: river("KJ,KT,QJ,QT,99","KJ,KT,QJ,QT","KJ,KT,QJ,QT"),
      lesson: "Que mi proyecto haya fallado no me obliga a apostar. Si solo tira los nueves, ni el farol barato se paga solo." }),
  pair({ title: "La escalera es de todos", hero: "Ac 3s", board: "5c 6h 7d 8s 9c", pot: 24 },
    "Solo cambia la cantidad de dieces en el rango de apuesta.",
    { read: "Apuesta con todos sus A10 y con AA, KK y QQ para intentar que dejes el bote compartido.",
      model: shove(12, "AT,AA,KK,QQ"),
      lesson: "No gano ninguna vez, pero sí reparto el bote contra las parejas. Esos empates recuperan más de lo que cuesta pagar." },
    { read: "Apuesta con A10, K10, Q10 y AA.",
      model: shove(12, "AT,KT,QT,AA"),
      lesson: "Un diez supera la escalera de la mesa. Casi nunca comparto y, cuando lo hago, solo recibo la mitad." }),
  pair({ title: "Una mano enorme", hero: "Ac Ad", board: "As Qd 6h 6s 3d", pot: 36 },
    "Cambia el límite de pago de sus damas.",
    { read: "Pasa. Con KQ y QJ paga un tercio. Con 66, QQ y 33 paga ambos tamaños.",
      model: river("KQ,QJ,66,QQ,33","KQ,QJ,66,QQ,33","66,QQ,33"),
      lesson: "Solo una combinación de seises me supera. Aun así, cobrar poco a muchas damas vale más que cobrar el bote solo a los fulls y al póker." },
    { read: "Pasa. Paga ambos tamaños con 66, QQ, 33 y KQ. Con QJ solo paga un tercio.",
      model: river("KQ,QJ,66,QQ,33","KQ,QJ,66,QQ,33","KQ,66,QQ,33"),
      lesson: "Si me paga la apuesta grande con KQ, ya no necesito mantener dentro a QJ. La misma mano fuerte merece otro tamaño." }),
  pair({ title: "Dos ases bajo presión", hero: "Ah As", board: "9h 8h 7s 6c 2d", pot: 40 },
    "Cambia la frecuencia de farol de sus parejas superiores.",
    { read: "Empuja siempre con J10 y 10-10. Solo convierte JJ y QQ en farol una de cada cuatro veces.",
      model: shove(20, "JT,TT,JJ:0.25,QQ:0.25"),
      lesson: "Mis ases eran magníficos antes del flop. Aquí cualquier diez me gana y el rival casi nunca convierte una pareja peor en farol." },
    { read: "Empuja con J10 y 10-10 y convierte todos sus JJ y QQ en farol.",
      model: shove(20, "JT,TT,JJ,QQ"),
      lesson: "Sigo sin vencer a una escalera. Lo que cambia es el peso de las doce parejas que sí derroto frente a las veintidós escaleras." }),
  pair({ title: "La apuesta mínima", hero: "Ts 9d", board: "Tc 6d 3s Qh 2c", pot: 30 },
    "Solo cambia el tamaño del all-in.",
    { read: "Apuesta con AQ, KQ y los cuatro 8-7 del mismo palo que no completaron escalera.",
      model: shove(12, "AQ,KQ,87s"),
      lesson: "Hay cuatro faroles frente a veinticuatro damas. Ya puse fichas en calles anteriores, pero eso no mejora el precio de esta decisión." },
    { read: "Le quedan pocas fichas. Apuesta con AQ, KQ y los cuatro 8-7 del mismo palo.",
      model: shove(4, "AQ,KQ,87s"),
      lesson: "Sigo perdiendo seis veces de cada siete. Con tan poco por pagar, esa única victoria cubre los seis pagos perdidos." }),
  pair({ title: "El as que no llega", hero: "Ad Kc", board: "Qh 8s 4c 2d", pot: 18 },
    "Cambia qué proyectos acompañan a las manos hechas.",
    { read: "En el turn solo empuja AQ, KQ y tríos de ochos. Tu as y tu rey parecen dos salidas distintas.",
      model: shove(9, "AQ,KQ,88"),
      lesson: "Un as también puede darle dobles a AQ. Un rey hace lo mismo con KQ y ninguno me salva contra un trío. Mis seis salidas aparentes son engañosas." },
    { read: "En el turn empuja AQ, KQ, tríos de ochos y todos sus J10, con o sin el mismo palo.",
      model: shove(9, "AQ,KQ,88,JT"),
      lesson: "Contra J10 ya voy por delante y muchos rivers me dejan así. La diferencia viene de las veces en que ni siquiera necesito ligar." }),
];

export const SPOTS = [0, 1].flatMap((version) => PAIRS.map((pair) => pair.cases[version]));
