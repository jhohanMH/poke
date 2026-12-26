//! CFR con descuento sobre rangos enteros y con eliminación de cartas exacta.
//!
//! En el turn y el river recorre todas las cartas por venir. En el flop recorre todas las de turn y,
//! si se pide, una muestra de rivers: el reparto del bote sin apuestas se calcula entonces con todas
//! las cartas, y la muestra solo estima lo que añaden las apuestas.
//!
//! La calle de partida vive en `root`. De ella salen líneas, y cada carta siguiente es una `Part`
//! independiente: por eso pueden repartirse entre hilos o entre workers.
use crate::cards::{combo_index, combos, Seen};
use crate::deal::{cards_left, orbits, sample, swap, symmetries, Suits};
use crate::lanes::{L, V};
use crate::layer::Layer;
use crate::river::{band, walk, Chunk, Hands, Job, Memory, Mode, River, Scratch, BANDS, NONE};
use crate::tree::{Action, Menu, Node, Stakes, Street};

#[derive(Clone, Debug, Default)]
pub struct Spot {
    /// 3 a 5 cartas comunes.
    pub board: Vec<u8>,
    /// Peso de cada combinación: quien actúa primero y quien actúa después.
    pub weights: [Vec<f32>; 2],
    pub pot: f64,
    pub stack: f64,
    /// Menú de cada calle desde la actual, por jugador.
    pub menus: Vec<[Menu; 2]>,
    /// Acciones ya ocurridas en la calle de partida: su importe exacto entra en el árbol.
    pub observed: Vec<Action>,
    /// Menú de la decisión que sigue a lo observado.
    pub focus: Option<Menu>,
    /// Quien apostó por última vez en la calle anterior.
    pub initiative: Option<usize>,
    /// Comisión: fracción del bote y máximo.
    pub rake: (f64, f64),
    /// Rivers por cada turn al resolver un flop; 0 los recorre todos.
    pub rivers: usize,
    /// Grupos de manos en el river al resolver un flop; 0 trata cada mano por separado.
    pub buckets: usize,
    /// Cambia la muestra de rivers: dos cálculos con semillas distintas son independientes.
    pub seed: u64,
    /// Sin temblor inicial: si hay varios equilibrios, lleva a otro.
    pub calm: bool,
}

/// Lo que sale de la calle de partida.
enum Line {
    /// Sigue en el turn: posición en `mids`.
    Mid(usize),
    /// Los dos están all-in en el flop.
    AllIn,
    /// Sigue en el river, con o sin apuestas.
    River,
}

#[derive(Clone, Copy)]
enum From {
    /// Final de un turn dentro de un flop: árbol y nodo.
    Leaf(usize, usize),
    /// Directamente una línea de la calle de partida.
    Line(usize),
}

/// Una línea que llega al river, o que acaba all-in en el turn o antes.
#[derive(Clone, Copy)]
struct Entry {
    from: From,
    /// Fichas puestas por cada uno desde el principio.
    put: f64,
}

/// Todo lo que depende de la siguiente carta.
struct Part {
    /// Permutaciones de palos que llevan esta carta a otras equivalentes.
    images: Vec<usize>,
    dead: [Vec<u16>; 2],
    rivers: Vec<River>,
    /// Doble de los rivers que gana cada mano (un empate cuenta uno), visto por cada jugador:
    /// [mano rival][mano mía]. Solo dentro de un flop.
    equity: [Vec<u8>; 2],
    /// Lo que le falta o le sobra a la muestra de rivers en cada franja de fuerza: [mano][franja].
    shift: [Vec<f32>; 2],
    regret: [Vec<f32>; 2],
    total: [Vec<f32>; 2],
    river_regret: [Vec<V>; 2],
    river_total: [Vec<V>; 2],
}

struct Work {
    reach: Vec<Vec<f32>>,
    value: Vec<Vec<f32>>,
    lanes_reach: Vec<V>,
    lanes_value: Vec<V>,
    /// Lo que añaden las apuestas en cada franja, sumado entre manos y rivers, y cuántas eran.
    bands: Vec<V>,
    counts: [f32; BANDS],
    scratch: Scratch,
    p: Vec<f32>,
}

struct Root {
    layer: Layer,
    regret: [Vec<f32>; 2],
    total: [Vec<f32>; 2],
    reach: Vec<f32>,
    value: Vec<f32>,
}

/// Una decisión resuelta de la calle de partida, con un valor por acción y mano.
#[derive(Clone, Debug)]
pub struct Report {
    pub node: usize,
    pub player: usize,
    pub actions: Vec<Action>,
    /// Con qué frecuencia elige cada acción.
    pub strategy: Vec<Vec<f32>>,
    /// Fichas que espera ganar con cada acción, contando desde el principio de la situación.
    pub ev: Vec<Vec<f32>>,
    /// Peso con el que llega cada mano de quien decide.
    pub reach: Vec<f32>,
    /// Peso rival compatible con cada mano al llegar aquí.
    pub against: Vec<f32>,
    /// Fichas que ese EV aún puede bailar.
    pub doubt: Vec<Vec<f32>>,
}

/// La misma regla que `src/solver/solve.ts`: ver allí el motivo de cada número.
const SHOTS: [f32; 3] = [0.6, 0.8, 1.0];
const USED: f32 = 0.05;
const GAP: f32 = 1.5;

pub struct Solver {
    pub spot: Spot,
    pub hands: [Hands; 2],
    twin: [Vec<u16>; 2],
    perms: Vec<[Vec<u16>; 2]>,
    root: Option<Root>,
    lines: Vec<Line>,
    /// Final de la calle de partida del que sale cada línea.
    leaf: Vec<usize>,
    mids: Vec<Layer>,
    mid_base: Vec<[usize; 2]>,
    /// Líneas al river, con su árbol; detrás, las que acabaron all-in dentro de un flop.
    entries: Vec<Entry>,
    rivers: Vec<Street>,
    chunks: Vec<Chunk>,
    /// Principio de cada trozo en los datos de river de una mesa, por jugador, y total por mesa.
    chunk_base: Vec<[usize; 2]>,
    board_size: [usize; 2],
    allins: Vec<[usize; L]>,
    parts: Vec<Part>,
    work: Vec<Work>,
    stride: usize,
    width: usize,
    corrected: bool,
    grouped: bool,
    /// Vueltas previstas: el primer cuarto no entra en la media.
    pub horizon: f32,
    growth: f32,
    pub iterations: u32,
}

const EPS: f64 = 1e-9;

/// Parte de cada decisión que se juega al azar: al principio y desde `STILL` de las vueltas previstas.
///
/// Muchas situaciones tienen infinitos equilibrios, igual de buenos, en los que una misma mano vale cosas
/// distintas. Un poco de azar deja en pie uno solo: el que también juega bien donde casi nadie llega.
/// Empezar con mucho e irlo apagando lleva a él desde el principio; con poco desde el inicio, las cifras
/// de algunos rivers seguían moviéndose un 5 % del bote hasta pasadas 20.000 vueltas.
const TREMBLE: [f32; 2] = [0.02, 3e-5];
const STILL: f32 = 0.7;

fn hands_of(w: &[f32], board: &[u8]) -> Hands {
    let mut h = Hands::default();
    for (i, (a, b)) in combos().enumerate() {
        if w[i] > 0.0 && !board.contains(&a) && !board.contains(&b) {
            h.id.push(i as u16);
            h.cards.push([a, b]);
            h.w.push(w[i]);
        }
    }
    h.n = h.id.len();
    h
}

fn clash(h: &Hands, i: usize, board: &[u8]) -> bool {
    h.cards[i].iter().any(|c| board.contains(c))
}

impl Solver {
    pub fn new(spot: Spot) -> Result<Solver, String> {
        Solver::partial(spot, 0, 1)
    }

    /// Solo con una de cada `of` cartas siguientes, empezando por `share`. Entre varios solvers así
    /// se reparte el trabajo: hay que sumar lo que devuelve `open` antes de llamar a `close`.
    pub fn partial(spot: Spot, share: usize, of: usize) -> Result<Solver, String> {
        let known = spot.board.len();
        if !(3..=5).contains(&known) || spot.menus.len() < 6 - known {
            return Err("Hacen falta 3, 4 o 5 cartas comunes y un menú por calle".into());
        }
        let hands = [hands_of(&spot.weights[0], &spot.board), hands_of(&spot.weights[1], &spot.board)];
        if hands[0].n == 0 || hands[1].n == 0 {
            return Err("Un rango se ha quedado sin manos posibles".into());
        }
        let twin = [0, 1].map(|p: usize| {
            let mut at = vec![NONE; 1326];
            for (j, id) in hands[1 - p].id.iter().enumerate() {
                at[*id as usize] = j as u16;
            }
            hands[p].id.iter().map(|id| at[*id as usize]).collect::<Vec<u16>>()
        });
        let street = Street::new(Stakes { pot: spot.pot, stack: spot.stack, initiative: spot.initiative }, &spot.menus[0], &spot.observed, spot.focus.as_ref())?;
        let stride = hands[0].n.max(hands[1].n).next_multiple_of(16);
        let mut s = Solver {
            corrected: known == 3 && spot.rivers > 0, grouped: known == 3 && spot.buckets > 0,
            hands, twin, perms: vec![], root: None, lines: vec![], leaf: vec![], mids: vec![], mid_base: vec![], entries: vec![], rivers: vec![],
            chunks: vec![], chunk_base: vec![], board_size: [0; 2], allins: vec![], parts: vec![], work: vec![], stride, width: 0,
            horizon: 100.0, growth: 0.0, iterations: 0, spot,
        };
        s.follow(street)?;
        s.bundle();
        s.deal(share, of);
        Ok(s)
    }

    /// Sigue cada línea hasta el river.
    fn follow(&mut self, street: Street) -> Result<(), String> {
        let known = self.spot.board.len();
        if known == 5 {
            self.lines.push(Line::River);
            self.entries.push(Entry { from: From::Line(0), put: 0.0 });
            self.rivers.push(street);
            return Ok(());
        }
        let layer = Layer::new(street, 0.0);
        let mut allin = vec![];
        for (i, node) in layer.street.nodes.iter().enumerate() {
            let Node::Close { put, last } = *node else { continue };
            let from = From::Line(self.lines.len());
            self.leaf.push(i);
            let done = put >= self.spot.stack - EPS;
            if known == 4 {
                self.lines.push(Line::River);
                self.entries.push(Entry { from, put });
                self.rivers.push(self.later(1, put, last, done)?);
            } else if done {
                self.lines.push(Line::AllIn);
                allin.push(Entry { from, put });
            } else {
                self.lines.push(Line::Mid(self.mids.len()));
                self.mids.push(Layer::new(self.later(1, put, last, false)?, put));
            }
        }
        let mut base = [0; 2];
        for m in 0..self.mids.len() {
            self.mid_base.push(base);
            for p in 0..2 {
                base[p] += self.mids[m].rows[p] * self.stride;
            }
            for i in 0..self.mids[m].street.nodes.len() {
                let Node::Close { put, last } = self.mids[m].street.nodes[i] else { continue };
                let entry = Entry { from: From::Leaf(m, i), put: self.mids[m].sunk + put };
                if entry.put >= self.spot.stack - EPS {
                    allin.push(entry);
                } else {
                    self.entries.push(entry);
                    self.rivers.push(self.later(2, entry.put, last, false)?);
                }
            }
        }
        for list in allin.chunks(L) {
            let mut some = [usize::MAX; L];
            for (l, e) in list.iter().enumerate() {
                some[l] = self.entries.len();
                self.entries.push(*e);
            }
            self.allins.push(some);
        }
        let data = |p: usize| vec![0f32; layer.rows[p] * self.stride];
        self.root = Some(Root {
            regret: [data(0), data(1)], total: [data(0), data(1)], reach: vec![0.0; layer.slots * self.stride],
            value: vec![0.0; layer.street.nodes.len() * self.stride], layer,
        });
        Ok(())
    }

    /// Árbol de la calle que empieza con `put` fichas puestas por cada uno.
    fn later(&self, calle: usize, put: f64, last: Option<usize>, done: bool) -> Result<Street, String> {
        if done {
            return Ok(Street { nodes: vec![Node::Close { put: 0.0, last: None }] });
        }
        let stakes = Stakes { pot: self.spot.pot + 2.0 * put, stack: self.spot.stack - put, initiative: last };
        Street::new(stakes, &self.spot.menus[calle], &[], None)
    }

    /// Reúne las líneas al river de `L` en `L`, juntas las que se parecen para que el árbol unido no crezca.
    fn bundle(&mut self) {
        let mut order: Vec<usize> = (0..self.rivers.len()).collect();
        order.sort_by_key(|&e| self.rivers[e].shape());
        let betting = |e: &usize| self.rivers[*e].nodes.len() > 1;
        let (yes, no): (Vec<usize>, Vec<usize>) = order.iter().partition(|e| betting(e));
        for some in yes.chunks(L).chain(no.chunks(L)) {
            let mut entries = [usize::MAX; L];
            entries[..some.len()].copy_from_slice(some);
            let mut pot = V::ZERO;
            for (l, &e) in some.iter().enumerate() {
                pot.set(l, (self.spot.pot + 2.0 * self.entries[e].put) as f32);
            }
            let streets: Vec<&Street> = some.iter().map(|&e| &self.rivers[e]).collect();
            let chunk = Chunk::new(entries, &streets, pot, |l, node| {
                let pot = self.spot.pot + 2.0 * self.entries[some[l]].put;
                match node {
                    Node::Decision { .. } => unreachable!(),
                    Node::Fold { loser, invested } => {
                        let lost = invested[*loser];
                        let won = pot + lost - self.rake(pot + 2.0 * lost);
                        if *loser == 0 { [-lost, won, 0.0] } else { [won, -lost, 0.0] }
                    }
                    Node::Close { put, .. } => {
                        let rake = self.rake(pot + 2.0 * put);
                        [pot + put - rake, (pot - rake) / 2.0, -put]
                    }
                }
            });
            self.chunks.push(chunk);
        }
    }

    fn rake(&self, pot: f64) -> f64 {
        (pot * self.spot.rake.0).min(self.spot.rake.1)
    }

    /// Reparte las cartas que faltan y prepara lo que no cambia entre vueltas.
    fn deal(&mut self, share: usize, of: usize) {
        let board = self.spot.board.clone();
        // Solo valen las permutaciones que tampoco cambian los rangos.
        let mut suits: Vec<Suits> = vec![];
        for g in symmetries(&board) {
            if let (Some(a), Some(b)) = (self.permuted(0, &g), self.permuted(1, &g)) {
                suits.push(g);
                self.perms.push([a, b]);
            }
        }
        let pair = [&self.hands[0], &self.hands[1]];
        let mut parts: Vec<Part> = vec![];
        let mut add = |images: Vec<usize>, board: &[u8], rivers: Vec<River>, (equity, shift): ([Vec<u8>; 2], [Vec<f32>; 2])| {
            let dead = [0, 1].map(|p: usize| (0..pair[p].n).filter(|&i| clash(pair[p], i, board)).map(|i| i as u16).collect());
            parts.push(Part { images, dead, rivers, equity, shift, regret: Default::default(), total: Default::default(), river_regret: Default::default(), river_total: Default::default() });
        };
        let mine = |k: usize| k % of == share;
        match board.len() {
            5 => add(vec![0], &board, vec![River::new(&board, 1.0, pair, 0)], Default::default()),
            4 => {
                for (k, (c, images)) in orbits(&board, &suits).into_iter().enumerate() {
                    if mine(k) {
                        let full = [&board[..], &[c]].concat();
                        add(images, &full, vec![River::new(&full, 1.0, pair, 0)], Default::default());
                    }
                }
            }
            _ => {
                let turns = orbits(&board, &suits);
                let count = if self.spot.rivers == 0 { 48 } else { self.spot.rivers.min(48) };
                let samples = sample(&board, &turns, &suits, count, self.spot.seed);
                let need = self.corrected || !self.allins.is_empty();
                for (k, ((c, images), chosen)) in turns.into_iter().zip(samples).enumerate() {
                    if mine(k) {
                        let four = [&board[..], &[c]].concat();
                        let weight = 48.0 / count as f32 / 44.0;
                        let rivers = chosen.iter().map(|&r| River::new(&[&four[..], &[r]].concat(), weight, pair, self.spot.buckets)).collect();
                        let (equity, mut shift) = if need { runout(&four, pair) } else { Default::default() };
                        for (p, shift) in shift.iter_mut().enumerate().filter(|_| self.corrected) {
                            for r in &rivers {
                                let r: &River = r;
                                r.side[p].idx.iter().zip(&r.side[p].band).for_each(|(&h, &b)| shift[h as usize * BANDS + b as usize] -= weight);
                            }
                        }
                        add(images, &four, rivers, (equity, shift));
                    }
                }
            }
        }
        self.parts = parts;
        self.width = self.parts.iter().flat_map(|p| &p.rivers).flat_map(|r| r.side.iter().map(|s| s.runs.len())).max().unwrap_or(0);
        for c in &self.chunks {
            self.chunk_base.push(self.board_size);
            for p in 0..2 {
                self.board_size[p] += c.rows[p] * self.width;
            }
        }
        for p in 0..2 {
            let mid = self.mids.iter().map(|m| m.rows[p] * self.stride).sum::<usize>();
            for part in &mut self.parts {
                part.regret[p] = vec![0.0; mid];
                part.total[p] = vec![0.0; mid];
                part.river_regret[p] = vec![V::ZERO; self.board_size[p] * part.rivers.len()];
                part.river_total[p] = vec![V::ZERO; self.board_size[p] * part.rivers.len()];
            }
        }
    }

    /// Posición de cada mano tras cambiar los palos, si el rango queda igual.
    fn permuted(&self, p: usize, g: &Suits) -> Option<Vec<u16>> {
        let h = &self.hands[p];
        (0..h.n)
            .map(|i| {
                let id = combo_index(swap(g, h.cards[i][0]), swap(g, h.cards[i][1])) as u16;
                let j = h.id.binary_search(&id).ok()?;
                ((h.w[j] - h.w[i]).abs() <= 1e-6 * h.w[i]).then_some(j as u16)
            })
            .collect()
    }

    /// Peso rival compatible con cada mano mía.
    fn mass(&self, me: usize, reach: &[f32], out: &mut [f32]) {
        let (mine, his) = (&self.hands[me], &self.hands[1 - me]);
        let mut held = [0f32; 64];
        let mut sum = 0f32;
        for (r, [a, b]) in reach.iter().zip(&his.cards) {
            sum += r;
            held[*a as usize & 63] += r;
            held[*b as usize & 63] += r;
        }
        for (i, [a, b]) in mine.cards.iter().enumerate() {
            let same = self.twin[me][i];
            let r = if same == NONE { 0.0 } else { reach[same as usize] };
            out[i] = sum - held[*a as usize & 63] - held[*b as usize & 63] + r;
        }
    }

    /// Valor de cada mano en los finales en los que alguien se retira.
    fn folds(&self, layer: &Layer, me: usize, reach: &[f32], value: &mut [f32]) {
        let (n, m, st) = (self.hands[me].n, self.hands[1 - me].n, self.stride);
        for (i, node) in layer.street.nodes.iter().enumerate() {
            let Node::Fold { loser, invested } = node else { continue };
            let lost = layer.sunk + invested[*loser];
            let pay = if *loser == me { -lost } else { self.spot.pot + lost - self.rake(self.spot.pot + 2.0 * lost) } as f32;
            let out = &mut value[i * st..][..n];
            self.mass(me, &reach[layer.slot[1 - me][i] * st..][..m], out);
            out.iter_mut().for_each(|x| *x *= pay);
        }
    }

    fn new_work(&self) -> Work {
        let st = self.stride;
        let blocks = self.chunks.len() + self.allins.len();
        Work {
            reach: self.mids.iter().map(|m| vec![0.0; m.slots * st]).collect(),
            value: self.mids.iter().map(|m| vec![0.0; m.street.nodes.len() * st]).collect(),
            lanes_reach: vec![V::ZERO; blocks * st], lanes_value: vec![V::ZERO; blocks * st],
            bands: vec![V::ZERO; self.chunks.len() * BANDS], counts: [0.0; BANDS], scratch: Scratch::new(st), p: vec![],
        }
    }

    /// Una carta siguiente completa. `reach` trae el alcance rival al empezarla, por línea; `out` se
    /// lleva lo que vale cada mano mía en cada línea.
    fn part(&self, part: &mut Part, me: usize, mode: Mode, reach: &[f32], out: &mut [f32], w: &mut Work) {
        let st = self.stride;
        let opp = 1 - me;
        let (n, m) = (self.hands[me].n, self.hands[opp].n);
        let mut line = 0;
        for (k, mid) in self.mids.iter().enumerate() {
            while !matches!(self.lines[line], Line::Mid(x) if x == k) {
                line += 1;
            }
            let (from, size) = (self.mid_base[k][opp], mid.rows[opp] * st);
            w.reach[k][..m].copy_from_slice(&reach[line * st..][..m]);
            for &j in &part.dead[opp] {
                w.reach[k][j as usize] = 0.0;
            }
            mid.down(opp, mode, &part.regret[opp][from..][..size], &mut part.total[opp][from..][..size], &mut w.reach[k], m, st, &mut w.p);
        }

        let blocks = self.chunks.iter().map(|c| &c.entries).chain(&self.allins);
        for (b, entries) in blocks.clone().enumerate() {
            let last = b >= self.chunks.len();
            let lanes = &mut w.lanes_reach[b * st..][..m];
            let (mut gain, mut cost) = (V::ZERO, V::ZERO);
            for (l, e) in entries.iter().enumerate().filter_map(|(l, &e)| Some((l, self.entries.get(e)?))) {
                let from = match e.from {
                    From::Line(k) => &reach[k * st..][..m],
                    From::Leaf(k, i) => &w.reach[k][self.mids[k].slot[opp][i] * st..][..m],
                };
                for (v, x) in lanes.iter_mut().zip(from) {
                    v.set(l, *x);
                }
                let pot = self.spot.pot + 2.0 * e.put;
                cost.set(l, -e.put as f32);
                gain.set(l, if last { pot - self.rake(pot) } else { pot } as f32);
            }
            for &j in &part.dead[opp] {
                lanes[j as usize] = V::ZERO;
            }
            let value = &mut w.lanes_value[b * st..][..n];
            value.fill(V::ZERO);
            if last || self.corrected {
                shares(&part.equity[me], n, lanes, gain * V::splat(1.0 / 88.0), value);
            }
            // Lo ya invertido se pierde pase lo que pase: es el origen de las cuentas del river.
            let mut held = [V::ZERO; 64];
            let mut sum = V::ZERO;
            for (r, [x, y]) in lanes.iter().zip(&self.hands[opp].cards) {
                sum += *r;
                held[*x as usize & 63] += *r;
                held[*y as usize & 63] += *r;
            }
            for (i, [x, y]) in self.hands[me].cards.iter().enumerate() {
                let mut t = sum - held[*x as usize & 63] - held[*y as usize & 63];
                if self.twin[me][i] != NONE {
                    t += lanes[self.twin[me][i] as usize];
                }
                value[i] = cost.mul_add(t, value[i]);
            }
        }

        let weigh = self.grouped && matches!(mode, Mode::Train { .. });
        w.bands.fill(V::ZERO);
        w.counts.fill(0.0);
        for (k, river) in part.rivers.iter().enumerate() {
            river.side[me].band.iter().for_each(|b| w.counts[*b as usize] += 1.0);
            let weight = V::splat(river.weight);
            if weigh {
                for (r, &i) in w.scratch.own.iter_mut().zip(&river.side[me].idx) {
                    *r = self.hands[me].w[i as usize];
                }
            }
            for (c, chunk) in self.chunks.iter().enumerate() {
                let lanes = &w.lanes_reach[c * st..][..m];
                for (r, &j) in w.scratch.root.iter_mut().zip(&river.side[opp].idx) {
                    *r = lanes[j as usize];
                }
                let at = [0, 1].map(|p: usize| k * self.board_size[p] + self.chunk_base[c][p]);
                let size = [0, 1].map(|p: usize| chunk.rows[p] * self.width);
                let [r0, r1] = &mut part.river_regret;
                let [t0, t1] = &mut part.river_total;
                let mut mem = Memory {
                    regret: [&mut r0[at[0]..][..size[0]], &mut r1[at[1]..][..size[1]]],
                    total: [&mut t0[at[0]..][..size[0]], &mut t1[at[1]..][..size[1]]],
                };
                let job = Job { chunk, river, me, mode, weigh, corrected: self.corrected, keep_nodes: self.root.is_none() };
                walk(&job, &mut mem, &mut w.scratch);
                let value = &mut w.lanes_value[c * st..][..n];
                for (v, &h) in w.scratch.out.iter().zip(&river.side[me].idx) {
                    value[h as usize] = weight.mul_add(*v, value[h as usize]);
                }
                if self.corrected {
                    let bands = &mut w.bands[c * BANDS..][..BANDS];
                    for (v, &b) in w.scratch.out.iter().zip(&river.side[me].band) {
                        bands[b as usize] += *v;
                    }
                }
            }
        }
        if self.corrected {
            // Cada mano recibe lo que ganan de media las de su franja, tantas veces como la muestra se
            // quedó corta con ella; o lo devuelve, si le tocaron rivers de más.
            for c in 0..self.chunks.len() {
                let mean = &mut w.bands[c * BANDS..][..BANDS];
                mean.iter_mut().zip(&w.counts).for_each(|(m, n)| *m = *m * V::splat(1.0 / n.max(1.0)));
                for (v, shift) in w.lanes_value[c * st..][..n].iter_mut().zip(part.shift[me].chunks_exact(BANDS)) {
                    for (m, s) in mean.iter().zip(shift) {
                        *v = V::splat(*s).mul_add(*m, *v);
                    }
                }
            }
        }

        for (b, entries) in blocks.enumerate() {
            let lanes = &w.lanes_value[b * st..][..n];
            for (l, e) in entries.iter().enumerate().filter_map(|(l, &e)| Some((l, self.entries.get(e)?))) {
                let to = match e.from {
                    From::Line(k) => &mut out[k * st..][..n],
                    From::Leaf(k, i) => &mut w.value[k][i * st..][..n],
                };
                for (o, v) in to.iter_mut().zip(lanes) {
                    *o = v.get(l);
                }
            }
        }
        for (k, line) in self.lines.iter().enumerate() {
            let out = &mut out[k * st..][..n];
            if let Line::Mid(x) = *line {
                let mid = &self.mids[x];
                self.folds(mid, me, &w.reach[x], &mut w.value[x]);
                let (from, size) = (self.mid_base[x][me], mid.rows[me] * st);
                mid.up(me, mode, &mut part.regret[me][from..][..size], &part.total[me][from..][..size], &mut w.value[x], n, st, &mut w.p);
                out.copy_from_slice(&w.value[x][..n]);
            }
            for &i in &part.dead[me] {
                out[i as usize] = 0.0;
            }
        }
    }

    /// Baja por la calle de partida y recorre las cartas siguientes. Devuelve lo que vale cada mano de
    /// `me` en cada línea, sumando solo las cartas que lleva este solver.
    pub fn open(&mut self, me: usize, mode: Mode, threads: usize) -> Vec<f32> {
        let st = self.stride;
        let opp = 1 - me;
        let (n, m) = (self.hands[me].n, self.hands[opp].n);
        let lines = self.lines.len();
        let mut reach = vec![0f32; lines * st];
        let mut parts = std::mem::take(&mut self.parts);
        let mut work = std::mem::take(&mut self.work);
        let threads = threads.clamp(1, parts.len().max(1));
        while work.len() < threads {
            work.push(self.new_work());
        }
        if let Some(r) = &mut self.root {
            r.reach[..m].copy_from_slice(&self.hands[opp].w);
            r.layer.down(opp, mode, &r.regret[opp], &mut r.total[opp], &mut r.reach, m, st, &mut work[0].p);
            for (k, &i) in self.leaf.iter().enumerate() {
                reach[k * st..][..m].copy_from_slice(&r.reach[r.layer.slot[opp][i] * st..][..m]);
            }
        } else {
            reach[..m].copy_from_slice(&self.hands[opp].w);
        }

        let mut outs = vec![0f32; parts.len() * lines * st];
        if threads == 1 {
            for (part, out) in parts.iter_mut().zip(outs.chunks_mut(lines * st)) {
                self.part(part, me, mode, &reach, out, &mut work[0]);
            }
        } else {
            let jobs = std::sync::Mutex::new(parts.iter_mut().zip(outs.chunks_mut(lines * st)));
            let (this, reach, jobs) = (&*self, &reach, &jobs);
            std::thread::scope(|s| {
                for w in work.iter_mut().take(threads) {
                    s.spawn(move || loop {
                        let Some((part, out)) = jobs.lock().unwrap().next() else { break };
                        this.part(part, me, mode, reach, out, w);
                    });
                }
            });
        }

        let scale = [1.0 / 45.0, 1.0 / 44.0, 1.0][self.spot.board.len() - 3];
        let mut sum = vec![0f32; lines * st];
        for (part, out) in parts.iter().zip(outs.chunks(lines * st)) {
            for &g in &part.images {
                let perm = &self.perms[g][me];
                for (to, from) in sum.chunks_mut(st).zip(out.chunks(st)) {
                    for h in 0..n {
                        to[perm[h] as usize] += from[h] * scale;
                    }
                }
            }
        }
        self.parts = parts;
        self.work = work;
        sum
    }

    /// Sube por la calle de partida con lo que vale cada línea, ya sumado entre todos los solvers.
    /// Devuelve lo que vale cada mano de `me`, por el peso rival compatible.
    pub fn close(&mut self, me: usize, mode: Mode, lines: &[f32]) -> Vec<f32> {
        let (n, st) = (self.hands[me].n, self.stride);
        let Some(mut r) = self.root.take() else { return lines[..n].to_vec() };
        for (k, &i) in self.leaf.iter().enumerate() {
            r.value[i * st..][..n].copy_from_slice(&lines[k * st..][..n]);
        }
        self.folds(&r.layer, me, &r.reach, &mut r.value);
        r.layer.up(me, mode, &mut r.regret[me], &r.total[me], &mut r.value, n, st, &mut self.work[0].p);
        let value = r.value[..n].to_vec();
        self.root = Some(r);
        value
    }

    fn pass(&mut self, me: usize, mode: Mode, threads: usize) -> Vec<f32> {
        let lines = self.open(me, mode, threads);
        self.close(me, mode, &lines)
    }

    /// Modo de entrenamiento de la vuelta en curso.
    ///
    /// Lo aprendido se olvida deprisa en las primeras cuarenta vueltas y casi nada después, y la media
    /// pesa cada vuelta por su número a la cuarta. Entre nueve combinaciones probadas en doce
    /// situaciones es la que antes converge sin tirones: con más olvido, el error de algunas se
    /// disparaba de golpe a mitad del cálculo.
    pub fn training(&self) -> Mode {
        let t = self.iterations as f32;
        let past = (t - 1.0).powf(1.0 + (t / 40.0).min(1.0));
        // Lo jugado en el primer cuarto pesaría menos de una milésima en la media.
        let weight = if 4.0 * t <= self.horizon { 0.0 } else { self.growth.exp() };
        let [start, end] = if self.spot.calm { [TREMBLE[1]; 2] } else { TREMBLE };
        let tremble = end * (start / end).powf(1.0 - (t / (STILL * self.horizon)).min(1.0));
        Mode::Train { weight, keep: past / (past + 1.0), tremble }
    }

    /// Empieza una vuelta nueva.
    pub fn tick(&mut self) {
        self.iterations += 1;
        let t = self.iterations as f32;
        if t > 1.0 {
            self.growth += 4.0 * (t / (t - 1.0)).ln();
        }
    }

    pub fn iterate(&mut self, threads: usize) {
        self.tick();
        for me in 0..2 {
            self.pass(me, self.training(), threads);
        }
    }

    /// Media de un valor por mano sobre las parejas de manos posibles.
    pub fn weighted(&self, me: usize, value: &[f32]) -> f64 {
        let mut mass = vec![0f32; self.hands[me].n];
        self.mass(me, &self.hands[1 - me].w, &mut mass);
        let (mut sum, mut all) = (0f64, 0f64);
        for (i, w) in self.hands[me].w.iter().enumerate() {
            sum += *w as f64 * value[i] as f64;
            all += *w as f64 * mass[i] as f64;
        }
        sum / all
    }

    /// Lo que vale la situación para cada mano de cada jugador, por el peso rival compatible con ella, y ese peso.
    pub fn worth(&mut self, threads: usize) -> [(Vec<f32>, Vec<f32>); 2] {
        [0, 1].map(|me: usize| {
            let mut mass = vec![0f32; self.hands[me].n];
            self.mass(me, &self.hands[1 - me].w, &mut mass);
            (self.pass(me, Mode::Average, threads), mass)
        })
    }

    /// Valor medio de la situación para cada jugador, en fichas.
    pub fn values(&mut self, mode: Mode, threads: usize) -> [f64; 2] {
        [0, 1].map(|me: usize| {
            let v = self.pass(me, mode, threads);
            self.weighted(me, &v)
        })
    }

    /// Lo que ganaría de media, en fracción del bote, quien conociera la estrategia del otro.
    pub fn exploitability(&mut self, threads: usize) -> f64 {
        let (best, now) = (self.values(Mode::Best, threads), self.values(Mode::Average, threads));
        (best[0] - now[0] + best[1] - now[1]) / 2.0 / self.spot.pot
    }

    pub fn memory_mb(&self) -> f64 {
        let lanes = |x: &[Vec<V>; 2]| (x[0].len() + x[1].len()) * std::mem::size_of::<V>();
        let floats = |x: &[Vec<f32>; 2]| (x[0].len() + x[1].len()) * 4;
        self.parts.iter().map(|p| lanes(&p.river_regret) + lanes(&p.river_total) + floats(&p.regret) + floats(&p.total) + p.equity[0].len() * 2).sum::<usize>() as f64 / 1e6
    }

    pub fn describe(&self) -> String {
        format!(
            "manos {}+{}, {} cartas siguientes, {} mesas, {} líneas al river en {} trozos, {} all-in, {:.0} MB",
            self.hands[0].n, self.hands[1].n, self.parts.len(), self.parts.iter().map(|p| p.rivers.len()).sum::<usize>(),
            self.rivers.len(), self.chunks.len(), self.entries.len() - self.rivers.len(), self.memory_mb()
        )
    }

    /// Calle de partida: es lo único que se enseña.
    pub fn street(&self) -> &Street {
        self.root.as_ref().map_or_else(|| &self.rivers[0], |r| &r.layer.street)
    }

    /// Estrategia media y EV de cada acción en las decisiones de `me`, después de `close(me, mode)`.
    ///
    /// Con `Mode::Best` el EV de una acción supone jugar lo mejor posible tras ella contra la media del
    /// rival: así vale también para manos que nunca la elegirían y cuya continuación nadie entrenó.
    pub fn decisions(&self, me: usize) -> Vec<Report> {
        let (st, opp) = (self.stride, 1 - me);
        let (n, m) = (self.hands[me].n, self.hands[opp].n);
        let street = self.street();
        // Alcance propio con la estrategia media.
        let mut own: Vec<Vec<f32>> = vec![vec![]; street.nodes.len()];
        own[0] = self.hands[me].w.clone();
        let mut out = vec![];
        for (i, node) in street.nodes.iter().enumerate() {
            let Node::Decision { player, actions, next, .. } = node else { continue };
            if *player != me {
                for &c in next {
                    own[c] = own[i].clone();
                }
                continue;
            }
            let strategy = self.strategy(i, me, next.len());
            for (a, &c) in next.iter().enumerate() {
                own[c] = own[i].iter().zip(&strategy[a]).map(|(r, p)| r * p).collect();
            }
            let (reach, values): (Vec<f32>, Vec<Vec<f32>>) = match &self.root {
                Some(r) => (r.reach[r.layer.slot[opp][i] * st..][..m].to_vec(), next.iter().map(|c| r.value[c * st..][..n].to_vec()).collect()),
                None => {
                    let (chunk, river, s) = (&self.chunks[0], &self.parts[0].rivers[0], &self.work[0].scratch);
                    let mut reach = vec![0.0; m];
                    for (k, &j) in river.side[opp].idx.iter().enumerate() {
                        reach[j as usize] = s.reach[k * chunk.slots(me) + chunk.slot[opp][i]].get(0);
                    }
                    let value = |c: usize| {
                        let mut v = vec![0.0; n];
                        for (k, &h) in river.side[me].idx.iter().enumerate() {
                            v[h as usize] = s.nodes[k * chunk.nodes() + c].get(0);
                        }
                        v
                    };
                    (reach, next.iter().map(|&c| value(c)).collect())
                }
            };
            let mut against = vec![0f32; n];
            self.mass(me, &reach, &mut against);
            let ev = values.iter().map(|v| v.iter().zip(&against).map(|(v, w)| if *w > 0.0 { v / w } else { f32::NAN }).collect()).collect();
            out.push(Report { node: i, player: me, actions: actions.clone(), doubt: vec![vec![0.0; n]; next.len()], strategy, ev, reach: own[i].clone(), against });
        }
        out
    }

    /// Todas las decisiones de la calle de partida, en el orden del árbol.
    pub fn report(&mut self, mode: Mode, threads: usize) -> Vec<Report> {
        let mut out = vec![];
        for me in 0..2 {
            self.pass(me, mode, threads);
            out.extend(self.decisions(me));
        }
        out.sort_by_key(|r| r.node);
        out
    }

    /// Resuelve con `times` vueltas y anota cuánto puede bailar cada EV.
    pub fn solve(&mut self, times: u32, threads: usize) -> Vec<Report> {
        self.horizon = times as f32;
        let mut shots: Vec<Vec<Report>> = vec![];
        for at in SHOTS {
            while self.iterations < (at * times as f32).round() as u32 {
                self.iterate(threads);
            }
            shots.push(self.report(Mode::Best, threads));
        }
        let mut last = shots.pop().unwrap();
        let plain = self.report(Mode::Average, threads);
        for (d, r) in last.iter_mut().enumerate() {
            for m in 0..r.actions.len() {
                for h in 0..r.reach.len() {
                    let (ev, mean) = (r.ev[m][h], plain[d].ev[m][h]);
                    let moved = shots.iter().map(|s| (s[d].ev[m][h] - ev).abs()).fold(0.0, f32::max);
                    r.doubt[m][h] = moved.max((ev - mean).abs() / GAP);
                    if r.strategy[m][h] > USED {
                        r.ev[m][h] = mean;
                    }
                }
            }
        }
        last
    }

    fn strategy(&self, node: usize, me: usize, k: usize) -> Vec<Vec<f32>> {
        let (n, st) = (self.hands[me].n, self.stride);
        let mut table = vec![vec![0f32; n]; k];
        match &self.root {
            Some(r) => {
                for (a, t) in table.iter_mut().enumerate() {
                    t.copy_from_slice(&r.total[me][(r.layer.row[node] + a) * st..][..n]);
                }
            }
            None => {
                let (chunk, side) = (&self.chunks[0], &self.parts[0].rivers[0].side[me]);
                for (r, run) in side.runs.iter().enumerate() {
                    for h in run[0]..run[1] {
                        for (a, t) in table.iter_mut().enumerate() {
                            t[side.idx[h as usize] as usize] = self.parts[0].river_total[me][r * chunk.rows[me] + chunk.row[node] + a].get(0);
                        }
                    }
                }
            }
        }
        for h in 0..n {
            let sum: f32 = table.iter().map(|t| t[h]).sum();
            for t in &mut table {
                t[h] = if sum > 0.0 { t[h] / sum } else { 1.0 / k as f32 };
            }
        }
        table
    }
}

/// Con todas las cartas de river: cuántos gana (por dos) cada mano a cada otra, y con qué probabilidad
/// acaba cada mano en cada franja de fuerza.
fn runout(board: &[u8], [x, y]: [&Hands; 2]) -> ([Vec<u8>; 2], [Vec<f32>; 2]) {
    let mut shift = [vec![0f32; x.n * BANDS], vec![0f32; y.n * BANDS]];
    let mut m = vec![0u8; x.n * y.n];
    let (mut a, mut b) = (vec![0u16; x.n], vec![0u16; y.n]);
    for c in cards_left(board) {
        let mut seen = Seen::of(board);
        seen.add(c);
        let value = |h: &Hands, i: usize| {
            let [p, q] = h.cards[i];
            if p == c || q == c || clash(h, i, board) {
                return 0;
            }
            let mut s = seen;
            s.add(p);
            s.add(q);
            s.value()
        };
        let u: Vec<u32> = (0..x.n).map(|i| value(x, i)).collect();
        let v: Vec<u32> = (0..y.n).map(|j| value(y, j)).collect();
        for (mine, his, shift) in [&u, &v].into_iter().zip([&v, &u]).zip(&mut shift).map(|((a, b), c)| (a, b, c)) {
            let mut order: Vec<u32> = his.iter().copied().filter(|s| *s > 0).collect();
            order.sort_unstable();
            for (h, s) in mine.iter().enumerate().filter(|(_, s)| **s > 0) {
                let below = order.partition_point(|x| x < s) + order.partition_point(|x| x <= s);
                shift[h * BANDS + band(below as f32 / 2.0 / order.len().max(1) as f32) as usize] += 1.0 / 44.0;
            }
        }
        let mut all: Vec<u32> = u.iter().chain(&v).copied().collect();
        all.sort_unstable();
        all.dedup();
        let place = |s: &u32, none: u16| if *s == 0 { none } else { all.binary_search(s).unwrap() as u16 + 1 };
        a.iter_mut().zip(&u).for_each(|(d, s)| *d = place(s, 0));
        b.iter_mut().zip(&v).for_each(|(d, s)| *d = place(s, u16::MAX));
        for (i, &s) in a.iter().enumerate().filter(|(_, s)| **s > 0) {
            for (o, t) in m[i * y.n..][..y.n].iter_mut().zip(&b) {
                *o += (s > *t) as u8 + (s >= *t) as u8;
            }
        }
    }
    let (wide, tall) = (x.n.next_multiple_of(L), y.n.next_multiple_of(L));
    let (mut first, mut second) = (vec![0u8; y.n * wide], vec![0u8; x.n * tall]);
    for i in (0..x.n).filter(|&i| !clash(x, i, board)) {
        for j in (0..y.n).filter(|&j| !clash(y, j, board) && !clash(y, j, &x.cards[i])) {
            // Lo que no gana uno lo gana el otro.
            first[j * wide + i] = m[i * y.n + j];
            second[i * tall + j] = 88 - m[i * y.n + j];
        }
    }
    ([first, second], shift)
}

/// Deja en `out[i]` lo que gana la mano `i` por `gain`: `equity[j][i]` es su equity contra la mano
/// rival `j`. Recorre `L` manos mías a la vez, una por carril, y al final gira el resultado.
fn shares(equity: &[u8], n: usize, reach: &[V], gain: V, out: &mut [V]) {
    let g = gain.to_array();
    let wide = n.next_multiple_of(L);
    for i in (0..n).step_by(L) {
        let mut sum = [V::ZERO; L];
        for (j, r) in reach.iter().enumerate() {
            let e = V::widen(equity[j * wide + i..][..L].try_into().unwrap());
            for (l, s) in sum.iter_mut().enumerate() {
                *s = e.mul_add(V::splat(r.get(l)), *s);
            }
        }
        for (l, s) in sum.iter().enumerate() {
            let s = s.to_array();
            for (k, o) in out[i..n.min(i + L)].iter_mut().enumerate() {
                o.set(l, s[k] * g[l]);
            }
        }
    }
}
