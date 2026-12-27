//! El river, resuelto por carriles: cada carril es una línea de apuestas distinta sobre la misma
//! mesa. Como todas comparten el orden de las manos, un solo recorrido las evalúa a la vez.
use crate::cards::Seen;
use crate::lanes::{L, V};
use crate::tree::{Kind, Node, Street};

pub const NONE: u16 = u16::MAX;

/// Manos de un rango que siguen siendo posibles, listadas una vez.
#[derive(Clone, Debug, Default)]
pub struct Hands {
    pub n: usize,
    pub id: Vec<u16>,
    pub cards: Vec<[u8; 2]>,
    pub w: Vec<f32>,
}

/// Manos de un jugador en una mesa completa, de peor a mejor.
pub struct Side {
    pub idx: Vec<u16>,
    /// Qué parte de los rivers que se resuelven juntos sigue siendo posible con cada mano. Entre dos manos que
    /// quitan una cada una se usa el producto, que apenas se aparta de la cuenta exacta.
    pub alive: Vec<f32>,
    cards: Vec<[u8; 2]>,
    /// Posición de la misma combinación en el rango del otro, o `NONE`.
    twin: Vec<u16>,
    /// Tramos de manos seguidas que comparten estrategia.
    pub runs: Vec<[u16; 2]>,
    /// Franja de fuerza de cada mano frente al rango contrario.
    pub band: Vec<u8>,
}

/// Franjas en las que se reparte la fuerza de una mano en el river, más finas cuanto más fuerte.
pub const BANDS: usize = 16;
const EDGES: [f32; BANDS - 1] = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.78, 0.85, 0.9, 0.94, 0.965, 0.98, 0.99, 0.997];

/// Franja de una mano que gana a la parte `share` de las contrarias.
pub fn band(share: f32) -> u8 {
    EDGES.iter().filter(|e| share >= **e).count() as u8
}

/// Mis manos `mine` ganan a las suyas anteriores a `his[0]` y empatan con `his[0]..his[1]`.
struct Group {
    mine: [u16; 2],
    his: [u16; 2],
}

pub struct River {
    /// Probabilidad del river, o de todos los que representa.
    pub weight: f32,
    /// Salió por sorteo y habla por otros: hay que corregir lo que le falte o le sobre a cada mano.
    pub drawn: bool,
    pub side: [Side; 2],
    groups: [Vec<Group>; 2],
}

impl River {
    /// `known` son las cartas ya vistas y `last` las que pueden salir de river y se juegan igual; vacío si la
    /// mesa ya está completa. `buckets` = 0 da a cada mano su propia estrategia; si no, une manos de fuerza parecida.
    pub fn new(known: &[u8], last: &[u8], weight: f32, drawn: bool, hands: [&Hands; 2], buckets: usize) -> River {
        let seen = Seen::of(known);
        let sorted = hands.map(|h| {
            let mut v: Vec<(u32, u16)> = (0..h.n)
                .filter(|&i| !h.cards[i].iter().any(|c| known.contains(c)))
                .filter_map(|i| {
                    let mut s = seen;
                    // Cualquiera de las que se juegan igual sirve para ver la fuerza, menos las que llevo yo.
                    if !last.is_empty() {
                        s.add(*last.iter().find(|c| !h.cards[i].contains(c))?);
                    }
                    s.add(h.cards[i][0]);
                    s.add(h.cards[i][1]);
                    Some((s.value(), i as u16))
                })
                .collect();
            v.sort_unstable();
            v
        });
        // Entre manos de la misma fuerza, el orden es libre: juntas las que bloquean lo mismo de lo que
        // les gana, para que al agrupar compartan estrategia las que de verdad se parecen.
        let sorted = [0, 1].map(|p: usize| {
            let (mut mine, his) = (sorted[p].clone(), &sorted[1 - p]);
            let mut held = [0u16; 52];
            let mut j = his.len();
            let mut end = mine.len();
            while end > 0 {
                let v = mine[end - 1].0;
                let from = mine[..end].partition_point(|x| x.0 < v);
                while j > 0 && his[j - 1].0 > v {
                    j -= 1;
                    hands[1 - p].cards[his[j].1 as usize].iter().for_each(|c| held[*c as usize] += 1);
                }
                mine[from..end].sort_by_key(|x| (hands[p].cards[x.1 as usize].iter().map(|c| held[*c as usize]).sum::<u16>(), x.1));
                end = from;
            }
            mine
        });
        let groups = [0, 1].map(|p: usize| {
            let (mine, his) = (&sorted[p], &sorted[1 - p]);
            let mut out = vec![];
            let (mut i, mut j) = (0, 0);
            while i < mine.len() {
                let v = mine[i].0;
                let end = i + mine[i..].iter().take_while(|x| x.0 == v).count();
                while j < his.len() && his[j].0 < v {
                    j += 1;
                }
                let k = j + his[j..].iter().take_while(|x| x.0 == v).count();
                out.push(Group { mine: [i as u16, end as u16], his: [j as u16, k as u16] });
                i = end;
            }
            out
        });
        let side = [0, 1].map(|p: usize| {
            let (mine, his) = (&sorted[p], &sorted[1 - p]);
            let mut at = vec![NONE; 1326];
            for (k, x) in his.iter().enumerate() {
                at[hands[1 - p].id[x.1 as usize] as usize] = k as u16;
            }
            let mut runs: Vec<[u16; 2]> = vec![];
            if buckets == 0 {
                runs.extend((0..mine.len() as u16).map(|i| [i, i + 1]));
            } else {
                let size = mine.len().div_ceil(buckets).max(1);
                runs.extend((0..mine.len()).step_by(size).map(|i| [i as u16, mine.len().min(i + size) as u16]));
            }
            let mut bands = vec![0; mine.len()];
            for g in &groups[p] {
                let share = (g.his[0] + g.his[1]) as f32 / 2.0 / his.len().max(1) as f32;
                bands[g.mine[0] as usize..g.mine[1] as usize].fill(band(share));
            }
            let alive = |x: &(u32, u16)| {
                let gone = last.iter().filter(|c| hands[p].cards[x.1 as usize].contains(c)).count();
                1.0 - gone as f32 / last.len().max(1) as f32
            };
            Side {
                alive: mine.iter().map(alive).collect(),
                band: bands,
                idx: mine.iter().map(|x| x.1).collect(),
                cards: mine.iter().map(|x| hands[p].cards[x.1 as usize]).collect(),
                twin: mine.iter().map(|x| at[hands[p].id[x.1 as usize] as usize]).collect(),
                runs,
            }
        });
        River { weight, drawn, side, groups }
    }
}

/// Decisión del rival: de qué vector de alcance sale, dónde empiezan los de sus hijos y su primera fila.
#[derive(Clone, Copy)]
struct Turn {
    from: usize,
    to: usize,
    row: usize,
    actions: usize,
}

/// Cómo se combina el valor de los hijos al subir. Los hijos son `kids[first..first + count]`.
#[derive(Clone, Copy)]
struct Up {
    node: usize,
    mine: bool,
    row: usize,
    first: usize,
    count: usize,
}

/// Final en el que se enseñan las cartas. `half` es media diferencia entre ganar y perder: lo que separa
/// ganar de empatar y empatar de perder, también con comisión.
#[derive(Clone, Copy)]
struct Show {
    node: usize,
    end: usize,
    lose: V,
    half: V,
}

/// Final en el que alguien se retira, con lo que cobro yo.
#[derive(Clone, Copy)]
struct Fold {
    node: usize,
    end: usize,
    pay: V,
}

/// Recorrido del árbol visto por uno de los jugadores.
struct Plan {
    turns: Vec<Turn>,
    /// Vectores de alcance rival que llegan a algún final.
    ends: Vec<usize>,
    shows: Vec<Show>,
    folds: Vec<Fold>,
    ups: Vec<Up>,
    kids: Vec<usize>,
    slots: usize,
}

enum Merged {
    Decision { player: usize, next: Vec<usize> },
    Fold,
    Show,
}

/// Hasta `L` líneas de apuestas sobre la misma mesa. Sus árboles se unen en uno: donde a una línea le
/// falta una opción, su carril la tiene tapada.
pub struct Chunk {
    pub entries: [usize; L],
    steps: Vec<Merged>,
    plan: [Plan; 2],
    /// Filas de estrategia (una por acción) de cada jugador, y dónde empieza cada decisión.
    pub rows: [usize; 2],
    pub row: Vec<usize>,
    /// Vector de alcance de cada jugador en cada nodo; solo cambia en sus propias decisiones.
    pub slot: [Vec<usize>; 2],
    /// Al retirarse alguien: lo que cobra cada jugador. Al enseñar: ganar, empatar y perder.
    pay: Vec<[V; 3]>,
    /// Reparto a partes iguales entre las acciones posibles; cero en las tapadas.
    even: [Vec<V>; 2],
    /// Uno en las acciones posibles, y un castigo enorme en las que le faltan a un nodo que sí existe.
    open: [Vec<V>; 2],
    never: [Vec<V>; 2],
    /// Bote al empezar el river.
    pot: V,
}

impl Chunk {
    /// `pay` traduce cada final de una línea a sus tres importes.
    pub fn new(entries: [usize; L], streets: &[&Street], pot: V, pay: impl Fn(usize, &Node) -> [f64; 3]) -> Chunk {
        let mut c = Chunk {
            entries, steps: vec![], plan: [0, 1].map(|_| Plan { turns: vec![], ends: vec![0], shows: vec![], folds: vec![], ups: vec![], kids: vec![], slots: 1 }),
            rows: [0; 2], row: vec![], slot: [vec![], vec![]], pay: vec![], even: [vec![], vec![]], open: [vec![], vec![]], never: [vec![], vec![]], pot,
        };
        let all: Vec<(usize, usize)> = (0..streets.len()).map(|l| (l, 0)).collect();
        c.merge(streets, &all, &pay);
        c.compile();
        c
    }

    /// Une los nodos equivalentes de varias líneas: `at` son parejas (carril, nodo en su árbol).
    fn merge(&mut self, streets: &[&Street], at: &[(usize, usize)], pay: &impl Fn(usize, &Node) -> [f64; 3]) -> usize {
        let me = self.steps.len();
        let mut cash = [V::ZERO; 3];
        let first = &streets[at[0].0].nodes[at[0].1];
        let Node::Decision { player, .. } = first else {
            for &(l, n) in at {
                let node = &streets[l].nodes[n];
                assert_eq!(std::mem::discriminant(node), std::mem::discriminant(first));
                for (v, x) in cash.iter_mut().zip(pay(l, node)) {
                    v.set(l, x as f32);
                }
            }
            self.steps.push(if let Node::Fold { .. } = first { Merged::Fold } else { Merged::Show });
            self.pay.push(cash);
            return me;
        };
        self.steps.push(Merged::Decision { player: *player, next: vec![] });
        self.pay.push(cash);
        // Papel de cada acción: retirarse, pasar o pagar, y las apuestas de menor a mayor.
        let mut roles: Vec<(u32, Vec<(usize, usize)>)> = vec![];
        for &(l, n) in at {
            let Node::Decision { actions, next, .. } = &streets[l].nodes[n] else { unreachable!() };
            let mut raise = 2;
            for (a, &child) in actions.iter().zip(next) {
                let role = match a.kind {
                    Kind::Fold => 0,
                    Kind::Check | Kind::Call => 1,
                    _ => {
                        raise += 1;
                        raise
                    }
                };
                match roles.iter_mut().find(|r| r.0 == role) {
                    Some(r) => r.1.push((l, child)),
                    None => roles.push((role, vec![(l, child)])),
                }
            }
        }
        roles.sort_by_key(|r| r.0);
        let mut count = [0.0f32; L];
        roles.iter().flat_map(|r| &r.1).for_each(|x| count[x.0] += 1.0);
        let row = self.rows[*player];
        self.rows[*player] += roles.len();
        for (_, lanes) in &roles {
            let (mut even, mut open, mut never) = (V::ZERO, V::ZERO, V::ZERO);
            for &(l, _) in at {
                never.set(l, -1e30);
            }
            for &(l, _) in lanes {
                even.set(l, 1.0 / count[l]);
                open.set(l, 1.0);
                never.set(l, 0.0);
            }
            self.even[*player].push(even);
            self.open[*player].push(open);
            self.never[*player].push(never);
        }
        self.row.resize(me + 1, 0);
        self.row[me] = row;
        let kids: Vec<usize> = roles.iter().map(|(_, lanes)| self.merge(streets, lanes, pay)).collect();
        self.steps[me] = Merged::Decision { player: *player, next: kids };
        me
    }

    fn compile(&mut self) {
        let n = self.steps.len();
        self.row.resize(n, 0);
        self.slot = [vec![0; n], vec![0; n]];
        let mut slots = [1, 1];
        for i in 0..n {
            if let Merged::Decision { player, next } = &self.steps[i] {
                let p = *player;
                for &c in next {
                    self.slot[1 - p][c] = self.slot[1 - p][i];
                    self.slot[p][c] = slots[p];
                    slots[p] += 1;
                }
            }
        }
        for me in 0..2 {
            let opp = 1 - me;
            let p = &mut self.plan[me];
            p.slots = slots[opp];
            for (i, step) in self.steps.iter().enumerate() {
                let slot = self.slot[opp][i];
                match step {
                    Merged::Decision { player, next } => {
                        if *player == opp {
                            p.turns.push(Turn { from: slot, to: self.slot[opp][next[0]], row: self.row[i], actions: next.len() });
                        }
                        p.ups.push(Up { node: i, mine: *player == me, row: self.row[i], first: p.kids.len(), count: next.len() });
                        p.kids.extend(next);
                    }
                    end => {
                        let e = p.ends.iter().position(|x| *x == slot).unwrap_or_else(|| {
                            p.ends.push(slot);
                            p.ends.len() - 1
                        });
                        let pay = self.pay[i];
                        if let Merged::Fold = end {
                            p.folds.push(Fold { node: i, end: e, pay: pay[me] });
                        } else {
                            let [win, _, lose] = pay;
                            p.shows.push(Show { node: i, end: e, lose, half: (win - lose) * V::splat(0.5) });
                        }
                    }
                }
            }
            p.ups.reverse();
        }
    }

    /// Vectores de alcance por mano que necesita `walk` cuando recorre `me`.
    pub fn slots(&self, me: usize) -> usize {
        self.plan[me].slots
    }
    pub fn nodes(&self) -> usize {
        self.steps.len()
    }
}

#[derive(Clone, Copy)]
pub enum Mode {
    /// Peso de esta iteración en la media y lo que se conserva del arrepentimiento.
    Train { weight: f32, keep: f32, tremble: f32 },
    /// Los dos siguen su estrategia media.
    Average,
    /// Yo respondo siempre con lo mejor.
    Best,
}

#[derive(Default)]
pub struct Scratch {
    /// Alcance de cada mano rival, y de cada mano mía, al empezar el river. Los rellena quien llama.
    pub root: Vec<V>,
    pub own: Vec<V>,
    /// Valor de cada mano mía al empezar el river.
    pub out: Vec<V>,
    /// Solo si se piden: valor de cada nodo para cada mano mía, y alcance de cada mano rival por vector.
    pub nodes: Vec<V>,
    pub reach: Vec<V>,
    /// Alcance rival en cada final: [mano][final].
    ends: Vec<V>,
    part: Vec<V>,
    held: Vec<V>,
    sum: Vec<V>,
    all: Vec<V>,
    bulk: Vec<V>,
    share: Vec<V>,
    p: Vec<V>,
    gain: Vec<V>,
    value: Vec<V>,
}

impl Scratch {
    pub fn new(hands: usize) -> Scratch {
        Scratch { root: vec![V::ZERO; hands], own: vec![V::ZERO; hands], ..Default::default() }
    }
}

/// Datos de un trozo en una mesa: [tramo][fila] de cada jugador.
pub struct Memory<'a> {
    pub regret: [&'a mut [V]; 2],
    pub total: [&'a mut [V]; 2],
}

pub struct Job<'a> {
    pub chunk: &'a Chunk,
    pub river: &'a River,
    pub me: usize,
    pub mode: Mode,
    /// Las manos de un grupo aprenden juntas, y cada una pesa por lo que llega de verdad en esa línea. Con el peso
    /// del rango inicial, un proyecto que pagó jugaba el river pensando en manos que habrían subido antes y que
    /// nunca están ahí, y su EV se iba hasta un 3 % del bote.
    pub weigh: bool,
    /// Resta el reparto sin apuestas, que se calcula aparte con todas las cartas.
    pub corrected: bool,
    pub keep_nodes: bool,
}

/// Probabilidad de cada acción: proporcional a su arrepentimiento, o a partes iguales si no hay.
///
/// # Safety
/// `r`, `even` y `out` deben tener al menos `k` elementos.
#[inline(always)]
unsafe fn matching(r: *const V, even: *const V, k: usize, tremble: f32, out: *mut V) {
    let mut sum = V::ZERO;
    for a in 0..k {
        sum += *r.add(a);
    }
    let (inverse, none) = sum.inverse();
    let scale = inverse * V::splat(1.0 - tremble);
    let floor = none * V::splat(1.0 - tremble) + V::splat(tremble);
    for a in 0..k {
        *out.add(a) = (*r.add(a)).mul_add(scale, floor * *even.add(a));
    }
}

/// Recorre el árbol de river para `me` y deja en `s.out` lo que vale cada mano suya al empezarlo.
///
/// Las manos de un mismo tramo juegan igual, así que el árbol se recorre una vez por tramo: el valor
/// de cada mano es una suma de lo que cobra en cada final por la probabilidad de llegar a él.
pub fn walk(job: &Job, mem: &mut Memory, s: &mut Scratch) {
    let Job { chunk, river, me, mode, .. } = *job;
    let opp = 1 - me;
    let (tremble, weight, keep) = match mode {
        Mode::Train { tremble, weight, keep } => (tremble, weight, keep),
        _ => (0.0, 0.0, 0.0),
    };
    let training = matches!(mode, Mode::Train { .. });
    let best = matches!(mode, Mode::Best);
    let (his, mine) = (&river.side[opp], &river.side[me]);
    let plan = &chunk.plan[me];
    let (m, n) = (his.idx.len(), mine.idx.len());
    let (slots, ends, shows, nodes) = (plan.slots, plan.ends.len(), plan.shows.len(), chunk.steps.len());
    let rows = [chunk.rows[0], chunk.rows[1]];
    let wide = shows + 1;

    // Todas las lecturas sin comprobar de abajo caen dentro de estos tamaños.
    s.p.resize(rows[0].max(rows[1]), V::ZERO);
    s.gain.resize(rows[me], V::ZERO);
    s.all.resize(ends, V::ZERO);
    s.bulk.resize(wide + ends, V::ZERO);
    s.share.resize(slots.max(nodes), V::ZERO);
    s.value.resize(nodes, V::ZERO);
    s.part.resize(n * wide, V::ZERO);
    s.ends.resize(m * ends, V::ZERO);
    s.out.resize(n, V::ZERO);
    s.sum.clear();
    s.sum.resize(ends, V::ZERO);
    s.held.clear();
    s.held.resize(64 * ends, V::ZERO);
    if job.keep_nodes {
        s.nodes.resize(n * nodes, V::ZERO);
        s.reach.resize(m * slots, V::ZERO);
    }
    assert!(s.root.len() >= m && his.cards.len() == m && mine.cards.len() == n && mine.twin.len() == n && s.own.len() >= n);
    let source = [0, 1].map(|p: usize| if training { mem.regret[p].as_ptr() } else { mem.total[p].as_ptr() });
    assert!(mem.regret[opp].len() >= his.runs.len() * rows[opp] && mem.total[opp].len() >= his.runs.len() * rows[opp]);
    assert!(mem.regret[me].len() >= mine.runs.len() * rows[me] && mem.total[me].len() >= mine.runs.len() * rows[me]);
    let total = mem.total[opp].as_mut_ptr();
    let (root, reach, part, held, sum) = (s.root.as_ptr(), s.ends.as_mut_ptr(), s.part.as_mut_ptr(), s.held.as_mut_ptr(), s.sum.as_mut_ptr());
    let (all, bulk, share, p, value) = (s.all.as_mut_ptr(), s.bulk.as_mut_ptr(), s.share.as_mut_ptr(), s.p.as_mut_ptr(), s.value.as_mut_ptr());

    // SAFETY: los índices de `plan` se construyen a partir del árbol unido y quedan por debajo de
    // `slots`, `ends`, `rows` y `nodes`; las posiciones de mano, por debajo de `m` y `n`; las cartas, de 52.
    unsafe {
        // De peor a mejor mano, una sola vez para todos los finales: `held` suma lo que usa cada carta.
        let (mut j, mut ready, mut next) = (0usize, 0usize, 0usize);
        let mut pass = |end: usize| {
            while j < end {
                if j == ready {
                    // Probabilidad de que el siguiente tramo de manos rivales llegue a cada nodo.
                    let run = his.runs[next];
                    let from = source[opp].add(next * rows[opp]);
                    let mut whole = V::ZERO;
                    for k in run[0] as usize..run[1] as usize {
                        whole += *root.add(k);
                    }
                    let whole = whole * V::splat(weight);
                    *share = V::splat(1.0);
                    for t in &plan.turns {
                        matching(from.add(t.row), chunk.even[opp].as_ptr().add(t.row), t.actions, tremble, p.add(t.row));
                        let x = *share.add(t.from);
                        for a in 0..t.actions {
                            let q = x * *p.add(t.row + a);
                            *share.add(t.to + a) = q;
                            if weight > 0.0 {
                                let to = total.add(next * rows[opp] + t.row + a);
                                *to = whole.mul_add(q, *to);
                            }
                        }
                    }
                    if job.keep_nodes {
                        for k in run[0] as usize..run[1] as usize {
                            for x in 0..slots {
                                s.reach[k * slots + x] = *root.add(k) * *share.add(x);
                            }
                        }
                    }
                    ready = run[1] as usize;
                    next += 1;
                }
                let r = *root.add(j);
                let [a, b] = *his.cards.get_unchecked(j);
                let (x, y, z) = (held.add(a as usize * ends), held.add(b as usize * ends), reach.add(j * ends));
                for (e, &slot) in plan.ends.iter().enumerate() {
                    let r = r * *share.add(slot);
                    *z.add(e) = r;
                    *sum.add(e) += r;
                    *x.add(e) += r;
                    *y.add(e) += r;
                }
                j += 1;
            }
        };
        let half = chunk.pot * V::splat(0.5);
        for g in &river.groups[me] {
            pass(g.his[0] as usize);
            let tied = g.his[0] != g.his[1];
            // Una mano empatada se mira dos veces, antes y después de contar los empates.
            let times = V::splat(if tied { 1.0 } else { 2.0 });
            for i in g.mine[0] as usize..g.mine[1] as usize {
                let [a, b] = *mine.cards.get_unchecked(i);
                let (x, y) = (held.add(a as usize * ends), held.add(b as usize * ends));
                let out = part.add(i * wide);
                for (t, show) in plan.shows.iter().enumerate() {
                    let w = *sum.add(show.end) - *x.add(show.end) - *y.add(show.end);
                    *out.add(t) = w * times * show.half;
                }
                // Lo que cobraría enseñando ya, para la corrección de la muestra (el final 0 es la raíz).
                *out.add(shows) = if job.corrected { half * times * (*sum - *x - *y) } else { V::ZERO };
            }
            if !tied {
                continue;
            }
            pass(g.his[1] as usize);
            for i in g.mine[0] as usize..g.mine[1] as usize {
                let [a, b] = *mine.cards.get_unchecked(i);
                let (x, y) = (held.add(a as usize * ends), held.add(b as usize * ends));
                let out = part.add(i * wide);
                let twin = *mine.twin.get_unchecked(i);
                let same = if twin == NONE { s.all.as_ptr() } else { reach.add(twin as usize * ends) as *const V };
                let back = V::splat(if twin == NONE { 0.0 } else { 1.0 });
                for (t, show) in plan.shows.iter().enumerate() {
                    let w = (*same.add(show.end)).mul_add(back, *sum.add(show.end) - *x.add(show.end) - *y.add(show.end));
                    *out.add(t) = show.half.mul_add(w, *out.add(t));
                }
                if job.corrected {
                    let w = (*same).mul_add(back, *sum - *x - *y);
                    *out.add(shows) = half.mul_add(w, *out.add(shows));
                }
            }
        }
        pass(m);

        // Sube: lo que vale cada nodo para cada tramo de manos mías, y cada mano al empezar.
        let even = chunk.even[me].as_ptr();
        let never = chunk.never[me].as_ptr();
        let gain = s.gain.as_mut_ptr();
        for (r, run) in mine.runs.iter().enumerate() {
            if !best {
                let from = source[me].add(r * rows[me]);
                for u in &plan.ups {
                    if u.mine {
                        matching(from.add(u.row), even.add(u.row), u.count, tremble, p.add(u.row));
                    }
                }
            }
            let hands = run[0] as usize..run[1] as usize;
            let alone = best || job.keep_nodes || hands.len() == 1;
            if !alone {
                // Probabilidad de llegar a cada final jugando este tramo, y con ella el valor por final.
                *share = V::splat(1.0);
                for u in plan.ups.iter().rev() {
                    let x = *share.add(u.node);
                    for a in 0..u.count {
                        *share.add(*plan.kids.get_unchecked(u.first + a)) = if u.mine { x * *p.add(u.row + a) } else { x };
                    }
                }
                for e in 0..ends {
                    *all.add(e) = V::ZERO;
                }
                for show in &plan.shows {
                    *all.add(show.end) = show.lose.mul_add(*share.add(show.node), *all.add(show.end));
                }
                for fold in &plan.folds {
                    *all.add(fold.end) = fold.pay.mul_add(*share.add(fold.node), *all.add(fold.end));
                }
                for x in 0..wide + ends {
                    *bulk.add(x) = V::ZERO;
                }
            }
            let mut all_own = V::ZERO;
            if job.weigh && !alone {
                for i in hands.clone() {
                    all_own += *s.own.get_unchecked(i);
                }
            }
            let (part_own, _) = all_own.inverse();
            for i in hands.clone() {
                let [a, b] = *mine.cards.get_unchecked(i);
                let (x, y) = (held.add(a as usize * ends), held.add(b as usize * ends));
                let twin = *mine.twin.get_unchecked(i);
                let same = if twin == NONE { x as *const V } else { reach.add(twin as usize * ends) as *const V };
                let back = V::splat(if twin == NONE { 0.0 } else { 1.0 });
                let done = part.add(i * wide);
                let whole = |e: usize| (*same.add(e)).mul_add(back, *sum.add(e) - *x.add(e) - *y.add(e));
                if !alone {
                    let w = if job.weigh { *s.own.get_unchecked(i) * part_own } else { V::splat(1.0) };
                    let mut v = V::ZERO - *done.add(shows);
                    for (t, show) in plan.shows.iter().enumerate() {
                        let x = *done.add(t);
                        v = x.mul_add(*share.add(show.node), v);
                        *bulk.add(t) = x.mul_add(w, *bulk.add(t));
                    }
                    for e in 0..ends {
                        let x = whole(e);
                        v = x.mul_add(*all.add(e), v);
                        *bulk.add(wide + e) = x.mul_add(w, *bulk.add(wide + e));
                    }
                    *s.out.get_unchecked_mut(i) = v;
                    continue;
                }
                for (t, show) in plan.shows.iter().enumerate() {
                    *value.add(show.node) = show.lose.mul_add(whole(show.end), *done.add(t));
                }
                for fold in &plan.folds {
                    *value.add(fold.node) = fold.pay * whole(fold.end);
                }
                climb(plan, value, p, never, best);
                *s.out.get_unchecked_mut(i) = *value - *done.add(shows);
                if job.keep_nodes {
                    s.nodes[i * nodes..][..nodes].copy_from_slice(std::slice::from_raw_parts(value, nodes));
                }
            }
            if !training {
                continue;
            }
            if !alone {
                for (t, show) in plan.shows.iter().enumerate() {
                    *value.add(show.node) = show.lose.mul_add(*bulk.add(wide + show.end), *bulk.add(t));
                }
                for fold in &plan.folds {
                    *value.add(fold.node) = fold.pay * *bulk.add(wide + fold.end);
                }
                climb(plan, value, p, never, false);
            }
            for u in &plan.ups {
                if u.mine {
                    for a in 0..u.count {
                        *gain.add(u.row + a) = *value.add(*plan.kids.get_unchecked(u.first + a)) - *value.add(u.node);
                    }
                }
            }
            let keep = V::splat(keep);
            let q = mem.regret[me].as_mut_ptr().add(r * rows[me]);
            for a in 0..rows[me] {
                *q.add(a) = (*q.add(a)).mul_add(keep, *gain.add(a)).max(V::ZERO) * *chunk.open[me].get_unchecked(a);
            }
        }
    }
}

/// Valor de cada decisión a partir del de sus hijos.
///
/// # Safety
/// `value` cubre todos los nodos; `p` y `never`, todas las filas de quien recorre.
#[inline(always)]
unsafe fn climb(plan: &Plan, value: *mut V, p: *const V, never: *const V, best: bool) {
    for u in &plan.ups {
        let kids = plan.kids.as_ptr().add(u.first);
        let mut v = *value.add(*kids);
        if !u.mine {
            for a in 1..u.count {
                v += *value.add(*kids.add(a));
            }
        } else if best {
            v += *never.add(u.row);
            for a in 1..u.count {
                v = v.max(*value.add(*kids.add(a)) + *never.add(u.row + a));
            }
        } else {
            v = v * *p.add(u.row);
            for a in 1..u.count {
                v = (*value.add(*kids.add(a))).mul_add(*p.add(u.row + a), v);
            }
        }
        *value.add(u.node) = v;
    }
}
