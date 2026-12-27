import type { Menu } from "./situation";

/**
 * Tamaños que se estudian. Cada uno multiplica el árbol, así que hay los justos para que la respuesta
 * sea útil: los del rival y los de calles futuras son pocos; los de mi decisión, alguno más. Un tamaño
 * que ya se haya usado en la mano entra siempre con su importe exacto.
 *
 * Quien no llevaba la iniciativa pasa al empezar la calle, salvo que haya hecho otra cosa.
 */
interface StreetMenus {
  /** Quien actúa primero y quien actúa después. */
  first: Menu;
  second: Menu;
  /** Mi decisión, si es la que se estudia. */
  focus: Menu;
}

export const MENUS: Readonly<Record<3 | 4 | 5, StreetMenus>> = {
  3: {
    first: { bets: [0.33], donks: [], raises: [0.75], maxRaises: 1, shove: 0 },
    second: { bets: [0.33, 0.75], raises: [0.75], maxRaises: 1, shove: 1 },
    focus: { bets: [0.33, 0.75], raises: [0.75], maxRaises: 1, shove: 1 },
  },
  4: {
    first: { bets: [0.66], donks: [], raises: [0.75], maxRaises: 1, shove: 1 },
    second: { bets: [0.66], raises: [0.75], maxRaises: 1, shove: 1 },
    focus: { bets: [0.33, 0.66, 1.25], raises: [0.75], maxRaises: 1, shove: 1.5 },
  },
  5: {
    first: { bets: [0.75], donks: [], raises: [0.75], maxRaises: 1, shove: 1 },
    second: { bets: [0.75], raises: [0.75], maxRaises: 1, shove: 1 },
    focus: { bets: [0.33, 0.75, 1.25], raises: [0.75], maxRaises: 1, shove: 2 },
  },
};

/** Menús de la calle que se juega y de las que faltan. */
export const menusFrom = (street: 3 | 4 | 5): (readonly [Menu, Menu])[] =>
  ([3, 4, 5] as const).filter((s) => s >= street).map((s) => [MENUS[s].first, MENUS[s].second]);
