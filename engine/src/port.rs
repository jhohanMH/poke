//! Formato con el que se habla con JavaScript, igual en el móvil y en las herramientas de cálculo. Al
//! otro lado están `encode` y `decode`, en src/solver/situation.ts.
use crate::cards::COMBOS;
use crate::solver::{Report, Solver, Spot};
use crate::tree::{Action, Kind, Menu, Node};

struct Reader<'a>(std::slice::Iter<'a, f64>);

impl Reader<'_> {
    fn next(&mut self) -> f64 {
        self.0.next().copied().unwrap_or(f64::NAN)
    }
    fn count(&mut self) -> usize {
        self.next() as usize
    }
    fn list(&mut self) -> Vec<f64> {
        (0..self.count().min(64)).map(|_| self.next()).collect()
    }
    fn menu(&mut self) -> Menu {
        let bets = self.list();
        let donks = (self.next() > 0.0).then(|| self.list());
        Menu { bets, donks, raises: self.list(), max_raises: self.count() as u32, shove: self.next() }
    }
    fn spot(&mut self) -> Spot {
        let board: Vec<u8> = self.list().into_iter().map(|c| c as u8).collect();
        let (pot, stack) = (self.next(), self.next());
        let first = self.next();
        let rake = (self.next(), self.next());
        let (rivers, buckets, seed, calm) = (self.count(), self.count(), self.count() as u64, self.next() > 0.0);
        let menus = (0..6 - board.len().clamp(3, 5)).map(|_| [self.menu(), self.menu()]).collect();
        let observed = (0..self.count().min(32))
            .map(|_| {
                let kind = [Kind::Fold, Kind::Check, Kind::Call, Kind::Bet, Kind::Raise][self.count().min(4)];
                let to = self.next();
                Action { kind, to, all_in: to >= stack }
            })
            .collect();
        let focus = (self.next() > 0.0).then(|| self.menu());
        let weights = [0, 1].map(|_| (0..COMBOS).map(|_| self.next() as f32).collect());
        Spot { board, weights, pot, stack, menus, observed, focus, initiative: (first >= 0.0).then_some(first as usize), rake, rivers, buckets, seed, calm }
    }
}


pub fn read_spot(input: &[f64]) -> Result<Spot, String> {
    let spot = Reader(input.iter()).spot();
    if spot.weights[1].last().is_none_or(|w| w.is_nan()) {
        return Err("La situación está incompleta".into());
    }
    Ok(spot)
}

/// Por cada decisión: nodo, jugador, acciones y manos; por acción, tipo, importe, si es all-in y nodo al
/// que lleva; y por mano, combinación, alcance propio, peso rival compatible, y la frecuencia y el EV de
/// cada acción.
pub fn write_reports(solver: &Solver, list: &[&Report]) -> Vec<f32> {
    let mut out = vec![];
    for r in list {
        let h = &solver.hands[r.player];
        let Node::Decision { next, .. } = &solver.street().nodes[r.node] else { continue };
        out.extend([r.node as f32, r.player as f32, r.actions.len() as f32, h.n as f32]);
        for (a, n) in r.actions.iter().zip(next) {
            out.extend([a.kind as u8 as f32, a.to as f32, a.all_in as u8 as f32, *n as f32]);
        }
        for i in 0..h.n {
            out.extend([h.id[i] as f32, r.reach[i], r.against[i]]);
            for k in 0..r.actions.len() {
                out.extend([r.strategy[k][i], r.ev[k][i]]);
            }
        }
    }
    out
}
