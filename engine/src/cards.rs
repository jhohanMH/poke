//! Cartas 0..51 (`rango * 4 + palo`), combinaciones 0..1325 y evaluador de 7 cartas.
//! Misma numeración que `src/shared/cards.ts` y `comboIndex`.

pub const COMBOS: usize = 1326;
const RANKS: &str = "23456789TJQKA";
const SUITS: &str = "cdhs";

pub fn combo_index(x: u8, y: u8) -> usize {
    let (a, b) = if x < y { (x as usize, y as usize) } else { (y as usize, x as usize) };
    b * (b - 1) / 2 + a
}

/// Las dos cartas de cada combinación, la menor primero.
pub fn combos() -> impl Iterator<Item = (u8, u8)> {
    (1..52u8).flat_map(|b| (0..b).map(move |a| (a, b)))
}

pub fn parse_cards(text: &str) -> Option<Vec<u8>> {
    let chars: Vec<char> = text.chars().filter(|c| !c.is_whitespace()).collect();
    if chars.len() % 2 != 0 {
        return None;
    }
    chars.chunks(2).map(|c| Some((RANKS.find(c[0])? * 4 + SUITS.find(c[1])?) as u8)).collect()
}

pub fn card_name(c: u8) -> String {
    let (r, s) = ((c >> 2) as usize, (c & 3) as usize);
    format!("{}{}", &RANKS[r..r + 1], &SUITS[s..s + 1])
}

/// Conjunto de cartas en marcha: qué rangos aparecen al menos 1, 2, 3 y 4 veces, y qué hay por palo.
#[derive(Clone, Copy, Default)]
pub struct Seen {
    times: [u32; 4],
    suits: [u32; 4],
}

impl Seen {
    pub fn of(cards: &[u8]) -> Seen {
        let mut s = Seen::default();
        for &c in cards {
            s.add(c);
        }
        s
    }

    #[inline(always)]
    pub fn add(&mut self, c: u8) {
        let bit = 1u32 << (c >> 2);
        let [one, two, three, four] = self.times;
        self.times = [one | bit, two | (one & bit), three | (two & bit), four | (three & bit)];
        self.suits[(c & 3) as usize] |= bit;
    }

    /// Fuerza de la mejor mano de 5 cartas. Más es mejor; igual es empate.
    #[inline]
    pub fn value(&self) -> u32 {
        let [one, two, three, four] = self.times;
        let flush = self.suits.iter().copied().find(|m| m.count_ones() >= 5);
        if let Some(m) = flush {
            let top = straight(m);
            if top > 0 {
                return 8 << 26 | top;
            }
        }
        if four != 0 {
            let q = highest(four, 1);
            return 7 << 26 | q << 13 | highest(one & !q, 1);
        }
        if three != 0 {
            let t = highest(three, 1);
            let pair = two & !t;
            if pair != 0 {
                return 6 << 26 | t << 13 | highest(pair, 1);
            }
        }
        if let Some(m) = flush {
            return 5 << 26 | highest(m, 5);
        }
        let run = straight(one);
        if run > 0 {
            return 4 << 26 | run;
        }
        if three != 0 {
            return 3 << 26 | three << 13 | highest(one & !three, 2);
        }
        if two != 0 {
            let p = highest(two, 2);
            return if p.count_ones() == 2 { 2 << 26 | p << 13 | highest(one & !p, 1) } else { 1 << 26 | p << 13 | highest(one & !p, 3) };
        }
        highest(one, 5)
    }
}

/// Los `n` bits más altos. Con el mismo número de bits, comparar máscaras es comparar rangos en orden.
#[inline(always)]
fn highest(mut m: u32, n: u32) -> u32 {
    let mut out = 0;
    for _ in 0..n {
        if m == 0 {
            break;
        }
        let bit = 1 << (31 - m.leading_zeros());
        out |= bit;
        m ^= bit;
    }
    out
}

/// Carta más alta de la mejor escalera (4 = al cinco ... 13 = al as), o 0.
#[inline(always)]
fn straight(m: u32) -> u32 {
    let w = m << 1 | (m >> 12 & 1);
    let run = w & w << 1 & w << 2 & w << 3 & w << 4;
    if run == 0 { 0 } else { 31 - run.leading_zeros() }
}

/// Clase 0..168 de una combinación: misma numeración que `src/gto/hand-index.ts`.
/// Fila = carta alta, columna = baja; las del mismo palo sobre la diagonal.
pub fn class_name(a: u8, b: u8) -> String {
    let (hi, lo) = if a >> 2 > b >> 2 { (a, b) } else { (b, a) };
    let (h, l) = ((hi >> 2) as usize, (lo >> 2) as usize);
    let name = format!("{}{}", &RANKS[h..h + 1], &RANKS[l..l + 1]);
    if h == l { name } else if hi & 3 == lo & 3 { name + "s" } else { name + "o" }
}

/// "22+, A2s+, KTo+, AJs-A9s, QQ:0.5, AhKh". Devuelve el peso de cada combinación.
pub fn parse_range(text: &str) -> Result<Vec<f32>, String> {
    let mut out = vec![0f32; COMBOS];
    for token in text.split(',').map(str::trim).filter(|t| !t.is_empty()) {
        let (hand, weight) = match token.split_once(':') {
            Some((h, w)) => (h, w.parse::<f32>().map_err(|_| format!("Peso no válido: {token}"))?),
            None => (token, 1.0),
        };
        if hand.len() == 4 {
            if let Some(c) = parse_cards(hand) {
                out[combo_index(c[0], c[1])] = weight;
                continue;
            }
        }
        for (h, l, kind) in expand(hand).ok_or_else(|| format!("Mano no válida: {token}"))? {
            for (a, b) in combos() {
                let (x, y) = ((a >> 2) as usize, (b >> 2) as usize);
                let same = a & 3 == b & 3;
                if x.max(y) == h && x.min(y) == l && (h == l || kind == 'a' || same == (kind == 's')) {
                    out[combo_index(a, b)] = weight;
                }
            }
        }
    }
    Ok(out)
}

type Class = (usize, usize, char);

fn class(text: &str) -> Option<Class> {
    let c: Vec<char> = text.chars().collect();
    let (h, l) = (RANKS.find(*c.first()?)?, RANKS.find(*c.get(1)?)?);
    let kind = match c.get(2) {
        None => 'a',
        Some('s') if h != l => 's',
        Some('o') if h != l => 'o',
        _ => return None,
    };
    (c.len() <= 3 && h >= l).then_some((h, l, kind))
}

fn expand(text: &str) -> Option<Vec<Class>> {
    if let Some(base) = text.strip_suffix('+') {
        let (h, l, k) = class(base)?;
        return Some(if h == l { (h..13).map(|r| (r, r, k)).collect() } else { (l..h).map(|r| (h, r, k)).collect() });
    }
    if let Some((x, y)) = text.split_once('-') {
        let ((h1, l1, k), (h2, l2, k2)) = (class(x)?, class(y)?);
        if k != k2 {
            return None;
        }
        let (lo, hi) = (l1.min(l2), l1.max(l2));
        return if h1 == l1 && h2 == l2 {
            Some((lo..=hi).map(|r| (r, r, k)).collect())
        } else if h1 == h2 {
            Some((lo..=hi).map(|r| (h1, r, k)).collect())
        } else {
            None
        };
    }
    Some(vec![class(text)?])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn value(text: &str) -> u32 {
        Seen::of(&parse_cards(text).unwrap()).value()
    }

    #[test]
    fn orders_every_category() {
        let hands = [
            "As Kd 9h 7c 5s 3d 2h", "As Ad 9h 7c 5s 3d 2h", "As Ad 9h 9c 5s 3d 2h", "As Ad Ah 9c 5s 3d 2h", "As 2d 3h 4c 5s 9d 9h",
            "As Ks 9s 7s 5s 3d 2h", "As Ad Ah 9c 9s 3d 2h", "As Ad Ah Ac 9s 3d 2h", "5s 6s 7s 8s 9s 3d 2h",
        ];
        for w in hands.windows(2) {
            assert!(value(w[0]) < value(w[1]), "{} < {}", w[0], w[1]);
        }
    }

    #[test]
    fn counts_every_category_of_five_cards() {
        let mut count = [0u32; 9];
        for a in 0..52u8 {
            for b in 0..a {
                for c in 0..b {
                    for d in 0..c {
                        let four = Seen::of(&[a, b, c, d]);
                        for e in 0..d {
                            let mut s = four;
                            s.add(e);
                            count[(s.value() >> 26) as usize] += 1;
                        }
                    }
                }
            }
        }
        assert_eq!(count, [1302540, 1098240, 123552, 54912, 10200, 5108, 3744, 624, 40]);
    }

    #[test]
    fn reads_ranges() {
        let count = |t: &str| parse_range(t).unwrap().iter().filter(|w| **w > 0.0).count();
        assert_eq!(count("22+"), 78);
        assert_eq!(count("A2s+"), 48);
        assert_eq!(count("AJs-A9s"), 12);
        assert_eq!(count("AK, 77-55, 9h8h"), 16 + 18 + 1);
        assert!(parse_range("K").is_err());
    }
}
