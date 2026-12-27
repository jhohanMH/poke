//! Qué cartas hay que recorrer: palos equivalentes y muestra de rivers.

pub fn cards_left(board: &[u8]) -> Vec<u8> {
    (0..52).filter(|c| !board.contains(c)).collect()
}

/// Permutación de palos: `g[palo]` es el palo que lo sustituye.
pub type Suits = [u8; 4];

pub fn swap(g: &Suits, c: u8) -> u8 {
    (c & !3) | g[(c & 3) as usize]
}

/// Permutaciones de palos que dejan igual la mesa. La identidad va primero.
pub fn symmetries(board: &[u8]) -> Vec<Suits> {
    let mut out = vec![];
    for code in 0..256u32 {
        let g = [0, 2, 4, 6].map(|s| (code >> s & 3) as u8);
        let all = g.iter().fold(0, |m, s| m | 1 << s) == 15;
        if all && board.iter().all(|&c| board.contains(&swap(&g, c))) {
            out.push(g);
        }
    }
    out.sort_by_key(|g| *g != [0, 1, 2, 3]);
    out
}

/// Una carta de cada grupo de equivalentes, con las permutaciones que llevan a las demás.
pub fn orbits(board: &[u8], suits: &[Suits]) -> Vec<(u8, Vec<usize>)> {
    let mut done = [false; 52];
    let mut out = vec![];
    for c in cards_left(board) {
        if done[c as usize] {
            continue;
        }
        let mut images = vec![];
        for (k, g) in suits.iter().enumerate() {
            let x = swap(g, c) as usize;
            if !done[x] {
                done[x] = true;
                images.push(k);
            }
        }
        out.push((c, images));
    }
    out
}

/// Un river de los que se recorren por cada turn.
#[derive(Clone, Debug)]
pub struct Drawn {
    /// Cartas que se juegan igual y se resuelven juntas.
    pub cards: Vec<u8>,
    /// A cuántas de las 48 posibles representa.
    pub weight: f64,
    /// Sale por sorteo, en nombre de otras que no están.
    pub drawn: bool,
}

/// Con al menos tantos rivers por turn se recorren todos los que no completan color, y el sorteo queda para el resto.
const WHOLE: usize = 16;
/// Rivers sorteados del palo que el turn ha puesto en juego: solo liga quien ya llevaba dos cartas suyas.
const BACKDOOR: usize = 3;

/// Elige unos `count` rivers por turn.
///
/// Dos cartas del mismo rango se juegan igual si con ninguno de sus palos puede haber ya color: se resuelven
/// juntas, y las trece clases cubren todos esos rivers sin azar. Solo se sortean los de los palos que aún pueden
/// ligar, uno por tramo de rangos: casi todos, del palo que ya estaba en el flop, que es el que decide. Sorteando un palo de cada rango, a cada mano le tocaba o no su carta según la
/// suerte, su turn se aprovechaba de ello, y unas dobles parejas salían un 3 % del bote por encima de lo que valen.
pub fn sample(flop: &[u8], turns: &[(u8, Vec<usize>)], suits: &[Suits], count: usize, seed: u64) -> Vec<Vec<Drawn>> {
    if !(WHOLE..48).contains(&count) {
        let each = |c: &u8| Drawn { cards: vec![*c], weight: 48.0 / count.min(48) as f64, drawn: count < 48 };
        return scatter(flop, turns, suits, count, seed).iter().map(|l| l.iter().map(each).collect()).collect();
    }
    let mut random = generator(seed);
    turns
        .iter()
        .map(|(t, _)| {
            let board = [flop, &[*t]].concat();
            let live = |s: u8| board.iter().filter(|c| **c & 3 == s).count() >= 2;
            let left = cards_left(&board);
            let mut out: Vec<Drawn> = (0..13)
                .map(|r| left.iter().copied().filter(|c| c >> 2 == r && !live(c & 3)).collect::<Vec<u8>>())
                .filter(|cards| !cards.is_empty())
                .map(|cards| Drawn { weight: cards.len() as f64, cards, drawn: false })
                .collect();
            let main = |s: u8| flop.iter().filter(|c| **c & 3 == s).count() >= 2;
            let both = (0..4).any(main) && (0..4).any(|s| live(s) && !main(s));
            for s in (0..4).filter(|s| live(*s)) {
                let cards: Vec<u8> = left.iter().copied().filter(|c| c & 3 == s).collect();
                let picks = match (main(s), both) {
                    (true, true) => count - 13 - (BACKDOOR - 1),
                    (true, false) => count - 13,
                    (false, true) => BACKDOOR - 1,
                    (false, false) => BACKDOOR,
                };
                for k in 0..picks {
                    let (from, to) = (cards.len() * k / picks, cards.len() * (k + 1) / picks);
                    out.push(Drawn { cards: vec![cards[from + random(to - from)]], weight: (to - from) as f64, drawn: true });
                }
            }
            out
        })
        .collect()
}

fn generator(seed: u64) -> impl FnMut(usize) -> usize {
    let mut seed = 0x9E37_79B9_7F4A_7C15u64.wrapping_mul(2 * seed + 1);
    move |n: usize| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed % n as u64) as usize
    }
}

/// Una muestra corta de rivers sueltos. Cada turn ve los cuatro palos y casi todos los rangos en su justa
/// proporción, cada carta sale de river las mismas veces, y una misma pareja de cartas no se repite
/// en los dos órdenes: así la muestra cubre el doble de mesas finales distintas.
fn scatter(flop: &[u8], turns: &[(u8, Vec<usize>)], suits: &[Suits], count: usize, seed: u64) -> Vec<Vec<u8>> {
    let mut random = generator(seed);
    let left: Vec<Vec<u8>> = turns.iter().map(|(t, _)| cards_left(&[flop, &[*t]].concat())).collect();
    let count = count.min(48);
    if count == 48 {
        return left;
    }
    let mut out: Vec<Vec<u8>> = left
        .iter()
        .map(|l| {
            let mut l = l.clone();
            for i in (1..l.len()).rev() {
                l.swap(i, random(i + 1));
            }
            l[..count].to_vec()
        })
        .collect();
    let share = count as f64 / 48.0;
    // Cuántas veces sale cada pareja ordenada, contando los turns equivalentes por palos.
    let mut pairs = vec![0i32; 52 * 52];
    let mut seen = [0i32; 52];
    for (k, (t, images)) in turns.iter().enumerate() {
        for &r in &out[k] {
            for &g in images {
                pairs[swap(&suits[g], *t) as usize * 52 + swap(&suits[g], r) as usize] += 1;
                seen[swap(&suits[g], r) as usize] += 1;
            }
        }
    }
    let spread = |list: &[u8], all: &[u8]| {
        let off = |same: &dyn Fn(u8) -> bool| {
            let (have, want) = (list.iter().filter(|c| same(**c)).count(), all.iter().filter(|c| same(**c)).count());
            (have as f64 - share * want as f64).powi(2)
        };
        (0..4).map(|s| 2.0 * off(&|c| c & 3 == s)).sum::<f64>() + (0..13).map(|r| off(&|c| c >> 2 == r)).sum::<f64>()
    };
    let ideal = share * 49.0;
    let worse = |n: i32, by: i32| ((n + by) as f64 - ideal).powi(2) - (n as f64 - ideal).powi(2);
    for _ in 0..400 * turns.len() {
        let k = random(turns.len());
        let (t, images) = &turns[k];
        let (at, new) = (random(count), left[k][random(48)]);
        if out[k].contains(&new) {
            continue;
        }
        let old = out[k][at];
        let before = spread(&out[k], &left[k]);
        out[k][at] = new;
        let mut change = spread(&out[k], &left[k]) - before;
        let moved: Vec<[usize; 3]> = images.iter().map(|&g| [*t, old, new].map(|c| swap(&suits[g], c) as usize)).collect();
        for &[t, x, y] in &moved {
            change += 0.5 * (pairs[y * 52 + t] - pairs[x * 52 + t]) as f64 + 0.05 * (worse(seen[y], 1) + worse(seen[x], -1));
        }
        if change > 0.0 {
            out[k][at] = old;
            continue;
        }
        for [t, x, y] in moved {
            pairs[t * 52 + x] -= 1;
            pairs[t * 52 + y] += 1;
            seen[x] -= 1;
            seen[y] += 1;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cards::parse_cards;

    #[test]
    fn groups_equivalent_turns() {
        let count = |t: &str| {
            let b = parse_cards(t).unwrap();
            let list = orbits(&b, &symmetries(&b));
            assert_eq!(list.iter().map(|o| o.1.len()).sum::<usize>(), 52 - b.len());
            list.len()
        };
        assert_eq!(count("Ks7d2c"), 49);
        assert_eq!(count("Ks7s2c"), 36);
        assert_eq!(count("Ks7s2s"), 23);
        assert_eq!(count("KsKd2c"), 37);
    }

    #[test]
    fn short_samples_are_balanced() {
        let b = parse_cards("Ks7d2c").unwrap();
        let g = symmetries(&b);
        let t = orbits(&b, &g);
        let s: Vec<Vec<u8>> = sample(&b, &t, &g, 12, 0).iter().map(|l| l.iter().map(|x| x.cards[0]).collect()).collect();
        for ((turn, _), rivers) in t.iter().zip(&s) {
            let mut r = rivers.clone();
            r.sort();
            r.dedup();
            assert_eq!(r.len(), 12);
            assert!(!r.contains(turn) && r.iter().all(|c| !b.contains(c)));
            for suit in 0..4 {
                assert!((2..=4).contains(&r.iter().filter(|c| **c & 3 == suit).count()));
            }
        }
        // Casi ninguna pareja de cartas aparece en los dos órdenes.
        let mut twice = 0;
        for (i, (a, _)) in t.iter().enumerate() {
            for (j, (c, _)) in t.iter().enumerate().skip(i + 1) {
                twice += (s[i].contains(c) && s[j].contains(a)) as usize;
            }
        }
        assert!(twice < 40, "{twice}");
    }

    #[test]
    fn covers_every_river_that_cannot_make_a_flush() {
        for flop in ["Ks7d2c", "Ks7s2c", "Ks7s2s", "KsKd2c"] {
            let b = parse_cards(flop).unwrap();
            let g = symmetries(&b);
            let t = orbits(&b, &g);
            for ((turn, _), rivers) in t.iter().zip(sample(&b, &t, &g, 20, 0)) {
                let board = [&b[..], &[*turn]].concat();
                let live = |c: u8| board.iter().filter(|x| **x & 3 == c & 3).count() >= 2;
                let left = cards_left(&board);
                let drawn = rivers.iter().filter(|x| x.drawn).count();
                let suited = (0..4).any(|s| b.iter().filter(|c| **c & 3 == s).count() >= 2);
                assert_eq!(drawn, if suited { 7 } else if (0..4).any(live) { 3 } else { 0 });
                assert_eq!(rivers.len() - drawn, 13);
                assert!((rivers.iter().map(|x| x.weight).sum::<f64>() - 48.0).abs() < 1e-9);
                let mut whole: Vec<u8> = rivers.iter().filter(|x| !x.drawn).flat_map(|x| x.cards.clone()).collect();
                whole.sort();
                assert_eq!(whole, left.iter().copied().filter(|c| !live(*c)).collect::<Vec<u8>>());
                for x in rivers.iter() {
                    assert!(x.cards.iter().all(|c| c >> 2 == x.cards[0] >> 2 && live(*c) == x.drawn));
                    assert!(x.drawn || x.weight == x.cards.len() as f64);
                }
                for suit in (0..4).filter(|s| live(*s)) {
                    let mine: Vec<&Drawn> = rivers.iter().filter(|x| x.drawn && x.cards[0] & 3 == suit).collect();
                    assert!(mine.len() >= 2);
                    assert_eq!(mine.iter().map(|x| x.weight).sum::<f64>(), left.iter().filter(|c| **c & 3 == suit).count() as f64);
                }
            }
        }
    }
}
