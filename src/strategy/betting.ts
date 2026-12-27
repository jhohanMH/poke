export type MoveKind = "fold" | "check" | "call" | "bet" | "raise";

export interface Move {
  kind: MoveKind;
  /** Total que lleva puesto el jugador en esta calle después de actuar. */
  to: number;
  allIn: boolean;
}

/** Tamaños que se le ofrecen a un jugador. */
export interface StreetMenu {
  /** Apuestas, en fracción del bote. */
  bets: readonly number[];
  /** Subidas, en fracción del bote que quedaría al pagar. */
  raises: readonly number[];
  maxRaises: number;
  /** El all-in entra en el menú si lo que queda detrás no supera estos botes. */
  shove: number;
}

export interface TurnNode {
  type: "turn";
  /** 0 actúa primero en cada calle (fuera de posición); 1, después. */
  player: 0 | 1;
  invested: readonly [number, number];
  moves: Move[];
  next: StreetNode[];
}
export type StreetNode =
  | TurnNode
  | { type: "fold"; loser: 0 | 1; invested: readonly [number, number] }
  /** Los dos han puesto lo mismo: se ve otra carta o se enseñan las manos. */
  | { type: "close"; invested: number };

export interface StreetOptions {
  /** Acciones ya ocurridas: su tamaño exacto se añade al menú de quien las hizo. */
  observed?: readonly Move[];
  /** Menú ampliado para la decisión que sigue a lo observado. */
  focus?: StreetMenu;
}

/** Tras apostar, menos de esta fracción del bote detrás equivale a estar all-in. */
const CRUMBS = 0.2;

export function legalMoves(
  pot: number, stack: number, invested: readonly [number, number], player: 0 | 1, raises: number, menu: StreetMenu,
): Move[] {
  const mine = invested[player];
  const his = invested[1 - player];
  const facing = his - mine;
  const now = pot + mine + his;
  const out: Move[] = [];
  const add = (kind: "bet" | "raise", wanted: number) => {
    const least = facing > 0 ? his + facing : 0;
    let to = Math.max(wanted, least);
    const potIfCalled = pot + 2 * to;
    if (stack - to < CRUMBS * potIfCalled) to = stack;
    if (to <= his || out.some((m) => m.kind === kind && Math.abs(m.to - to) < 0.04 * to)) return;
    out.push({ kind, to, allIn: to >= stack });
  };
  if (facing <= 0) {
    out.push({ kind: "check", to: mine, allIn: false });
    for (const f of menu.bets) add("bet", mine + f * now);
    if (stack - mine <= menu.shove * now) add("bet", stack);
  } else {
    out.push({ kind: "fold", to: mine, allIn: false });
    out.push({ kind: "call", to: Math.min(his, stack), allIn: his >= stack });
    if (his < stack && raises < menu.maxRaises) {
      for (const f of menu.raises) add("raise", his + f * (now + facing));
      if (stack - his <= menu.shove * (now + facing)) add("raise", stack);
    }
  }
  return out.sort((x, y) => x.to - y.to || 0);
}

/** `menu` puede ser uno para los dos o uno por jugador: [fuera de posición, en posición]. */
export function buildStreet(pot: number, stack: number, menu: StreetMenu | readonly [StreetMenu, StreetMenu], options: StreetOptions = {}): StreetNode {
  const { observed = [], focus } = options;
  const menus = Array.isArray(menu) ? (menu as readonly [StreetMenu, StreetMenu]) : ([menu, menu] as [StreetMenu, StreetMenu]);
  const go = (player: 0 | 1, invested: readonly [number, number], raises: number, checked: boolean, step: number): StreetNode => {
    const here = step === observed.length && focus ? focus : menus[player];
    const moves = legalMoves(pot, stack, invested, player, raises, here);
    const seen = step >= 0 ? observed[step] : undefined;
    let match: Move | undefined;
    if (seen) {
      match = moves.find((m) => m.kind === seen.kind && (m.kind === "fold" || m.kind === "check" || m.kind === "call"));
      if (!match) {
        const open = moves.some((m) => m.kind === "check");
        if (seen.kind !== (open ? "bet" : "raise") || seen.to <= invested[1 - player] || invested[1 - player] >= stack) throw new RangeError(`La línea no es posible: ${seen.kind}`);
        // Un tamaño observado sustituye al más parecido del menú: mismo árbol, importe real.
        const to = Math.min(seen.to, stack);
        const near = moves.find((m) => m.kind === seen.kind && Math.abs(m.to - to) <= 0.15 * to);
        match = { kind: seen.kind, to, allIn: to >= stack };
        if (near) moves[moves.indexOf(near)] = match;
        else moves.push(match);
        moves.sort((x, y) => x.to - y.to);
      }
    }
    const next = moves.map((m): StreetNode => {
      const after = m === match ? step + 1 : -1;
      const put: readonly [number, number] = player === 0 ? [m.to, invested[1]] : [invested[0], m.to];
      const other = (1 - player) as 0 | 1;
      if (m.kind === "fold") return { type: "fold", loser: player, invested };
      if (m.kind === "call") return { type: "close", invested: m.to };
      if (m.kind === "check") return checked || player === 1 ? { type: "close", invested: m.to } : go(other, put, raises, true, after);
      return go(other, put, m.kind === "raise" ? raises + 1 : raises, false, after);
    });
    return { type: "turn", player, invested, moves, next };
  };
  return go(0, [0, 0], 0, false, 0);
}

/** Nodo al que llevan las acciones observadas, y los movimientos elegidos en cada paso. */
export function follow(root: StreetNode, observed: readonly Move[]): { node: TurnNode; steps: number[] } {
  let node = root;
  const steps: number[] = [];
  for (const seen of observed) {
    if (node.type !== "turn") throw new RangeError("La calle terminó antes de lo que dice la línea");
    const i = node.moves.findIndex((m) => m.kind === seen.kind && (m.kind !== "bet" && m.kind !== "raise" ? true : Math.abs(m.to - Math.min(seen.to, Infinity)) < 1e-6 || m.allIn && seen.to >= m.to));
    if (i < 0) throw new RangeError(`Acción imposible en la línea: ${seen.kind}`);
    steps.push(i);
    node = node.next[i];
  }
  if (node.type !== "turn") throw new RangeError("No queda ninguna decisión en esta calle");
  return { node, steps };
}
