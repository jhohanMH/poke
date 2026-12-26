//! Una calle recorrida mano a mano: la de partida y, dentro de un flop, también el turn.
use crate::river::Mode;
use crate::tree::{Node, Street};

/// Acciones que caben en una decisión.
pub const MAX_ACTIONS: usize = 12;

pub struct Layer {
    pub street: Street,
    /// Fichas puestas por cada jugador desde el principio hasta esta calle.
    pub sunk: f64,
    /// Vector de alcance de cada jugador en cada nodo; solo cambia en sus propias decisiones.
    pub slot: [Vec<usize>; 2],
    pub slots: usize,
    /// Primera fila de cada decisión y total de filas (una por acción) de cada jugador.
    pub row: Vec<usize>,
    pub rows: [usize; 2],
}

impl Layer {
    pub fn new(street: Street, sunk: f64) -> Layer {
        let n = street.nodes.len();
        let mut l = Layer { sunk, slot: [vec![0; n], vec![0; n]], slots: 0, row: vec![0; n], rows: [0, 0], street };
        let mut slots = [1, 1];
        for i in 0..n {
            if let Node::Decision { player, next, .. } = &l.street.nodes[i] {
                let p = *player;
                l.row[i] = l.rows[p];
                l.rows[p] += next.len();
                for &c in next {
                    l.slot[1 - p][c] = l.slot[1 - p][i];
                    l.slot[p][c] = slots[p];
                    slots[p] += 1;
                }
            }
        }
        l.slots = slots[0].max(slots[1]);
        l
    }

    /// Alcance de `who` en cada nodo, a partir del que trae `reach` en la raíz. Al entrenar usa su
    /// arrepentimiento y acumula la media en `total`; si no, sigue la media.
    pub fn down(&self, who: usize, mode: Mode, regret: &[f32], total: &mut [f32], reach: &mut [f32], n: usize, stride: usize, p: &mut Vec<f32>) {
        p.resize(MAX_ACTIONS * stride, 0.0);
        for (i, node) in self.street.nodes.iter().enumerate() {
            let Node::Decision { player, next, .. } = node else { continue };
            if *player != who {
                continue;
            }
            let k = next.len();
            let at = self.row[i] * stride;
            match mode {
                Mode::Train { tremble, .. } => matching(&regret[at..at + k * stride], k, stride, n, tremble, p),
                _ => matching(&total[at..at + k * stride], k, stride, n, 0.0, p),
            }
            let (from, to) = (self.slot[who][i] * stride, self.slot[who][next[0]] * stride);
            let (before, after) = reach.split_at_mut(to);
            let before = &before[from..from + n];
            for a in 0..k {
                let (q, out) = (&p[a * stride..][..n], &mut after[a * stride..][..n]);
                for h in 0..n {
                    out[h] = before[h] * q[h];
                }
                if let Mode::Train { weight, .. } = mode {
                    let t = &mut total[at + a * stride..][..n];
                    for h in 0..n {
                        t[h] += weight * out[h];
                    }
                }
            }
        }
    }

    /// Sube los valores de los finales hasta la raíz y, al entrenar, corrige el arrepentimiento.
    pub fn up(&self, me: usize, mode: Mode, regret: &mut [f32], total: &[f32], value: &mut [f32], n: usize, stride: usize, p: &mut Vec<f32>) {
        p.resize(MAX_ACTIONS * stride, 0.0);
        for (i, node) in self.street.nodes.iter().enumerate().rev() {
            let Node::Decision { player, next, .. } = node else { continue };
            let k = next.len();
            let (left, right) = value.split_at_mut((i + 1) * stride);
            let out = &mut left[i * stride..][..n];
            let child = |a: usize| &right[(next[a] - i - 1) * stride..][..n];
            let best = *player == me && matches!(mode, Mode::Best);
            if *player != me || best {
                out.copy_from_slice(child(0));
                for a in 1..k {
                    for (o, v) in out.iter_mut().zip(child(a)) {
                        *o = if best { o.max(*v) } else { *o + v };
                    }
                }
                continue;
            }
            let at = self.row[i] * stride;
            match mode {
                Mode::Train { tremble, .. } => matching(&regret[at..at + k * stride], k, stride, n, tremble, p),
                _ => matching(&total[at..at + k * stride], k, stride, n, 0.0, p),
            }
            out.fill(0.0);
            for a in 0..k {
                let (q, v) = (&p[a * stride..][..n], child(a));
                for h in 0..n {
                    out[h] += q[h] * v[h];
                }
            }
            if let Mode::Train { keep, .. } = mode {
                for a in 0..k {
                    let (r, v) = (&mut regret[at + a * stride..][..n], child(a));
                    for h in 0..n {
                        let x = r[h] * keep + v[h] - out[h];
                        r[h] = if x > 0.0 { x } else { 0.0 };
                    }
                }
            }
        }
    }
}

/// Probabilidad de cada acción: proporcional a su arrepentimiento, o a partes iguales si no hay.
pub fn matching(r: &[f32], k: usize, stride: usize, n: usize, tremble: f32, out: &mut [f32]) {
    let even = 1.0 / k as f32;
    let mut sum = [0f32; 1328];
    let sum = &mut sum[..n];
    for a in 0..k {
        for (s, x) in sum.iter_mut().zip(&r[a * stride..][..n]) {
            *s += x;
        }
    }
    for a in 0..k {
        let (x, o) = (&r[a * stride..][..n], &mut out[a * stride..][..n]);
        for h in 0..n {
            let q = x[h] / sum[h];
            o[h] = (if sum[h] > 1e-30 { q } else { even }) * (1.0 - tremble) + tremble * even;
        }
    }
}
