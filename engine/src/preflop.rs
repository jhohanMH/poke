//! Preflop con toda la mesa: abrir, pagar, resubir y volver a resubir, desde cualquier puesto.
//!
//! Se juega con las 169 clases de mano y eliminación de cartas entre cada pareja de jugadores. Un bote que
//! llega al flop con fichas detrás se reparte según lo que cobra allí cada clase (`Shares`), medido con el
//! solver de `solver.rs`; un all-in, según la equity exacta.
//!
//! Entre tres solo se juega si la ciega grande paga detrás de otro o si hay un all-in. Ese bote no se
//! resuelve: cada uno cobra en proporción al producto de lo que cobraría contra cada rival. Es una
//! aproximación, y la única del reparto que no sale del solver.
use crate::cards::{combo_index, combos};
use std::collections::BTreeMap;

pub const CLASSES: usize = 169;
pub type Row = [f32; CLASSES];

/// Clase 0..168 de una combinación, con la numeración de `src/gto/hand-index.ts`.
pub fn class_of(a: u8, b: u8) -> usize {
    let (hi, lo) = (12 - (a.max(b) >> 2) as usize, 12 - (a.min(b) >> 2) as usize);
    if a & 3 == b & 3 { hi * 13 + lo } else { lo * 13 + hi }
}

/// Combinaciones de cada clase.
pub fn sizes() -> [f64; CLASSES] {
    let mut n = [0.0; CLASSES];
    combos().for_each(|(a, b)| n[class_of(a, b)] += 1.0);
    n
}

/// Tablas por parejas de clases, guardadas por columnas: [clase suya][clase mía].
pub struct Pairs {
    /// Probabilidad de que tenga cada clase, según la mía.
    ways: Vec<Row>,
    /// Lo mismo, por la equity de mi mano contra ella.
    wins: Vec<Row>,
    size: [f32; CLASSES],
}

impl Pairs {
    /// `equity(mía, suya)` cuenta medio empate.
    pub fn new(equity: impl Fn(usize, usize) -> f64) -> Pairs {
        let mut count = vec![[0f64; CLASSES]; CLASSES];
        let all: Vec<(u8, u8, usize)> = combos().map(|(a, b)| (a, b, class_of(a, b))).collect();
        for &(a, b, i) in &all {
            for &(c, d, j) in &all {
                if a != c && a != d && b != c && b != d {
                    count[j][i] += 1.0;
                }
            }
        }
        let n = sizes();
        let row = |j: usize, f: &dyn Fn(usize) -> f64| std::array::from_fn(|i| (count[j][i] / (n[i] * 1225.0) * f(i)) as f32);
        Pairs {
            ways: (0..CLASSES).map(|j| row(j, &|_| 1.0)).collect(),
            wins: (0..CLASSES).map(|j| row(j, &|i| equity(i, j))).collect(),
            size: n.map(|x| (x / 1326.0) as f32),
        }
    }

    fn times(m: &[Row], reach: &Row, out: &mut Row) {
        out.fill(0.0);
        for (column, &r) in m.iter().zip(reach) {
            if r > 1e-7 {
                for (o, x) in out.iter_mut().zip(column) {
                    *o += r * x;
                }
            }
        }
    }

    /// Equity de cada clase contra un rango.
    pub fn equity(&self, range: &Row) -> Row {
        let (mut all, mut won) = ([0f32; CLASSES], [0f32; CLASSES]);
        Pairs::times(&self.ways, range, &mut all);
        Pairs::times(&self.wins, range, &mut won);
        std::array::from_fn(|c| won[c] / all[c].max(1e-30))
    }

    pub fn size(&self, class: usize) -> f32 {
        self.size[class]
    }

    /// Parte de las 1326 manos que cubre un rango.
    pub fn share(&self, reach: &Row) -> f64 {
        reach.iter().zip(&self.size).map(|(r, n)| (r * n) as f64).sum()
    }
}

/// Cuánto vale terminar la mano con unas fichas u otras.
#[derive(Clone, Debug)]
pub enum Worth {
    /// Cada ficha vale lo mismo. Con `loss` > 1, cada ficha perdida pesa eso más que una ganada.
    Chips { loss: f64 },
    /// Premios que quedan por repartir.
    Prizes(Vec<f64>),
}

/// La mesa y los tamaños. Todo en ciegas grandes y por orden de actuación: el último es la ciega grande.
#[derive(Clone, Debug)]
pub struct Table {
    pub stacks: Vec<f64>,
    /// Lo que pone cada uno de ante.
    pub antes: Vec<f64>,
    pub worth: Worth,
    pub open: f64,
    /// Subida de la ciega pequeña, y de la grande si la pequeña solo completa.
    pub open_small: f64,
    pub over_limp: f64,
    /// Veces la subida anterior, con posición y sin ella.
    pub three: [f64; 2],
    pub four: [f64; 2],
    /// Una subida que comprometa esta parte del stack se hace all-in.
    pub commit: f64,
    /// Con este stack efectivo o menos se puede abrir, o resubir, all-in directamente.
    pub jam_open: f64,
    pub jam_over: f64,
    /// La ciega pequeña puede completar.
    pub limp: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Move {
    Fold,
    /// Pagar, pasar en la ciega grande o completar en la pequeña.
    Call,
    Raise,
    AllIn,
}

/// Un bote que llega al flop con fichas detrás: quién manda, quién paga y con cuántas subidas. Entre tres,
/// `caller` es el primero que pagó.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Pot {
    /// 0 sin subidas, 1 subida, 2 resubida, 3 cuatro apuestas.
    pub level: usize,
    pub raiser: usize,
    pub caller: usize,
}

#[derive(Clone, Debug)]
pub enum End {
    /// Todos se retiraron menos uno.
    Steal(usize),
    /// Dos o tres all-in: se enseñan las cartas.
    Show(Vec<usize>),
    /// Dos o tres siguen en el flop, con el bote y el stack efectivo que queda.
    Flop { who: Vec<usize>, pot: Pot, size: f64, behind: f64 },
}

impl End {
    pub fn active(&self) -> &[usize] {
        match self {
            End::Steal(one) => std::slice::from_ref(one),
            End::Show(who) | End::Flop { who, .. } => who,
        }
    }
}

#[derive(Clone, Debug)]
pub enum Step {
    Decision { player: usize, moves: Vec<(Move, f64, usize)> },
    /// `win[k][q]` es lo que vale para `q` que gane el activo `k`.
    End { end: End, win: Vec<Vec<f64>> },
}

#[derive(Clone)]
struct State {
    put: Vec<f64>,
    folded: Vec<bool>,
    acted: Vec<bool>,
    /// Ha puesto fichas por voluntad propia.
    joined: Vec<bool>,
    to: f64,
    level: usize,
    raiser: Option<usize>,
    /// A quien le toca contestar a esa subida: el que había subido antes.
    answers: Option<usize>,
    /// Quienes han pagado la última subida.
    callers: Vec<usize>,
    last: usize,
}

pub struct Game {
    pub table: Table,
    pub steps: Vec<Step>,
    /// Quién ha hecho qué hasta llegar a cada nodo.
    pub path: Vec<Vec<(usize, Move, f64)>>,
    /// Vector de alcance de cada jugador en cada nodo; solo cambia en sus decisiones.
    slot: Vec<Vec<usize>>,
    slots: Vec<usize>,
    /// Quién se ha retirado ya en cada nodo.
    out: Vec<Vec<bool>>,
    /// Primera fila de cada decisión en las tablas de estrategia.
    row: Vec<usize>,
    rows: usize,
}

impl Table {
    /// Tamaños habituales, los mismos en todos los puestos. Son un supuesto, no una recomendación.
    pub fn standard(stacks: Vec<f64>, antes: Vec<f64>, worth: Worth, open: f64) -> Table {
        let two = stacks.len() == 2;
        Table { stacks, antes, worth, open, open_small: if two { open } else { 3.0 }, over_limp: 3.5, three: [3.0, 4.0], four: [2.2, 2.5], commit: 0.4, jam_open: 20.0, jam_over: 40.0, limp: true }
    }
    pub fn players(&self) -> usize {
        self.stacks.len()
    }
    /// Orden de actuación después del flop.
    pub fn order(&self, p: usize) -> usize {
        let n = self.players();
        if n == 2 { 1 - p } else { (p + 2) % n }
    }
    fn deep(&self, p: usize) -> f64 {
        self.stacks[p] - self.antes[p]
    }
    /// Lo que vale para cada uno acabar con esas fichas.
    fn value(&self, chips: &[f64]) -> Vec<f64> {
        match &self.worth {
            Worth::Chips { loss } => chips.iter().zip(&self.stacks).map(|(c, s)| if c >= s { c - s } else { loss * (c - s) }).collect(),
            Worth::Prizes(prizes) => {
                // En ciegas: lo que vale el premio esperado, dividido por lo que vale de media una ciega.
                let scale = self.stacks.iter().sum::<f64>() / prizes.iter().sum::<f64>();
                icm(chips, prizes).iter().map(|x| x * scale).collect()
            }
        }
    }
}

/// Parte de los premios que espera cada uno según sus fichas (Malmuth-Harville).
pub fn icm(stacks: &[f64], prizes: &[f64]) -> Vec<f64> {
    let n = stacks.len();
    let total: f64 = stacks.iter().sum();
    let places = prizes.len().min(n);
    // Probabilidad de que un grupo ocupe los primeros puestos, en el orden que sea.
    let mut p = vec![0.0; 1 << n];
    p[0] = 1.0;
    let mut out = vec![0.0; n];
    let alive = stacks.iter().filter(|s| **s > 0.0).count();
    for mask in 0usize..1 << n {
        let place = mask.count_ones() as usize;
        if p[mask] == 0.0 || place >= places {
            continue;
        }
        let left = total - (0..n).filter(|i| mask >> i & 1 == 1).map(|i| stacks[i]).sum::<f64>();
        for i in 0..n {
            if mask >> i & 1 == 1 {
                continue;
            }
            // Los que ya no tienen fichas se reparten los últimos puestos a partes iguales.
            let q = if place < alive { stacks[i] / left } else { 1.0 / (n - place) as f64 };
            if q > 0.0 {
                out[i] += p[mask] * q * prizes[place];
                p[mask | 1 << i] += p[mask] * q;
            }
        }
    }
    out
}

impl Game {
    /// Fichas en el centro al llegar a un nodo.
    fn pot(&self, node: usize) -> f64 {
        let n = self.table.players();
        let mut put = vec![0.0; n];
        (put[n - 2], put[n - 1]) = (0.5, 1.0);
        self.path[node].iter().filter(|x| x.1 != Move::Fold).for_each(|x| put[x.0] = x.2);
        put.iter().chain(&self.table.antes).sum()
    }

    pub fn new(table: Table) -> Game {
        let n = table.players();
        let mut put = vec![0.0; n];
        put[n - 1] = table.deep(n - 1).min(1.0);
        put[n - 2] = table.deep(n - 2).min(0.5);
        let start = State { put, folded: vec![false; n], acted: vec![false; n], joined: vec![false; n], to: 1.0, level: 0, raiser: None, answers: None, callers: vec![], last: n - 1 };
        let mut g = Game { table, steps: vec![], path: vec![], slot: vec![], slots: vec![1; n], out: vec![], row: vec![], rows: 0 };
        g.grow(&start, vec![], vec![0; n]);
        g
    }

    pub fn decisions(&self) -> usize {
        self.steps.iter().filter(|s| matches!(s, Step::Decision { .. })).count()
    }

    /// Siguiente en hablar, si queda alguien que tenga algo que decir.
    fn next(&self, s: &State) -> Option<usize> {
        let n = self.table.players();
        if s.folded.iter().filter(|f| !**f).count() == 1 {
            return None;
        }
        (1..=n).map(|k| (s.last + k) % n).find(|&p| !s.folded[p] && s.put[p] < self.table.deep(p) - 1e-9 && (!s.acted[p] || s.put[p] < s.to - 1e-9))
    }

    fn grow(&mut self, s: &State, path: Vec<(usize, Move, f64)>, slot: Vec<usize>) -> usize {
        let me = self.steps.len();
        self.out.push(s.folded.clone());
        self.path.push(path.clone());
        self.slot.push(slot.clone());
        self.row.push(self.rows);
        let Some(p) = self.next(s) else {
            let end = self.finish(s);
            self.steps.push(end);
            return me;
        };
        let options = self.options(s, p);
        self.steps.push(Step::Decision { player: p, moves: vec![] });
        self.rows += options.len();
        let first = self.slots[p];
        self.slots[p] += options.len();
        let moves = options.iter().enumerate().map(|(k, &(m, to))| {
            let mut t = s.clone();
            t.last = p;
            t.acted[p] = true;
            match m {
                Move::Fold => t.folded[p] = true,
                Move::Call => {
                    t.put[p] = s.to.min(self.table.deep(p));
                    t.joined[p] = true;
                    t.callers.push(p);
                }
                Move::Raise | Move::AllIn => {
                    t.put[p] = to;
                    t.to = to;
                    t.level += 1;
                    t.answers = s.raiser;
                    t.raiser = Some(p);
                    t.callers.clear();
                    t.joined[p] = true;
                    t.acted.fill(false);
                    t.acted[p] = true;
                }
            }
            let mut path = path.clone();
            path.push((p, m, to));
            let mut slot = slot.clone();
            slot[p] = first + k;
            (m, to, self.grow(&t, path, slot))
        }).collect();
        self.steps[me] = Step::Decision { player: p, moves };
        me
    }

    fn options(&self, s: &State, p: usize) -> Vec<(Move, f64)> {
        let t = &self.table;
        let n = t.players();
        let deep = t.deep(p);
        // Lo más que puede jugarse contra alguno de los que siguen.
        let rest = (0..n).filter(|&q| q != p && !s.folded[q]).map(|q| t.deep(q)).fold(0.0, f64::max);
        let most = deep.min(rest);
        let mut out = vec![];
        if s.put[p] < s.to - 1e-9 {
            out.push((Move::Fold, 0.0));
        }
        let jammed = s.raiser.is_some_and(|r| s.put[r] >= t.deep(r).min((0..n).filter(|&q| q != r && !s.folded[q]).map(|q| t.deep(q)).fold(0.0, f64::max)) - 1e-9);
        let callers = s.callers.len();
        let call = match s.level {
            // Solo completa la ciega pequeña, y la grande pasa.
            0 => p == n - 1 || (p == n - 2 && t.limp),
            _ if jammed => callers < 2,
            1 => callers == 0 || (callers == 1 && p == n - 1),
            2 => callers == 0 && s.joined[p],
            // De la cuarta apuesta en adelante solo paga aquel a quien se la hacen. Si se adelantara otro, él
            // tendría que tirar hasta los ases, porque al flop no llegan tres.
            _ => callers == 0 && s.answers == Some(p),
        };
        if call {
            out.push((Move::Call, s.to.min(deep)));
        }
        // Ni se resube un all-in ni entra en una guerra de subidas quien no estaba.
        let may = !jammed && s.level < 4 && most > s.to + 1e-9
            && match s.level {
                0 | 1 => true,
                2 => callers == 0 || s.joined[p],
                _ => callers == 0 && s.joined[p],
            };
        if !may {
            return out;
        }
        let behind = s.raiser.is_none_or(|r| t.order(p) > t.order(r));
        let size = match s.level {
            0 if p == n - 1 => t.over_limp,
            0 if p == n - 2 => t.open_small,
            0 => t.open,
            1 => s.to * (t.three[usize::from(!behind)] + callers as f64),
            2 => s.to * t.four[usize::from(!behind)],
            _ => f64::INFINITY,
        };
        let big = size >= t.commit * most;
        if !big {
            out.push((Move::Raise, size));
        }
        if big || most <= if s.level == 0 { t.jam_open } else { t.jam_over } {
            out.push((Move::AllIn, most));
        }
        out
    }

    fn finish(&self, s: &State) -> Step {
        let t = &self.table;
        let n = t.players();
        let alive: Vec<usize> = (0..n).filter(|&p| !s.folded[p]).collect();
        let chips = |winner: usize| -> Vec<f64> {
            // Nadie pierde más de lo que igualó el otro.
            let at = alive.iter().map(|&p| s.put[p]).fold(f64::INFINITY, f64::min);
            let paid = |p: usize| t.antes[p] + if s.folded[p] || alive.len() == 1 { s.put[p] } else { at };
            let pot: f64 = (0..n).map(paid).sum();
            (0..n).map(|p| t.stacks[p] - paid(p) + if p == winner { pot } else { 0.0 }).collect()
        };
        let win: Vec<Vec<f64>> = alive.iter().map(|&p| t.value(&chips(p))).collect();
        if let [one] = alive[..] {
            return Step::End { end: End::Steal(one), win };
        }
        let at = alive.iter().map(|&p| s.put[p]).fold(f64::INFINITY, f64::min);
        let behind = alive.iter().map(|&p| t.deep(p) - at).fold(f64::INFINITY, f64::min);
        if behind < 1e-6 {
            return Step::End { end: End::Show(alive), win };
        }
        let raiser = s.raiser.unwrap_or(n - 2);
        let caller = s.callers.iter().copied().find(|&p| p != raiser && !s.folded[p]).unwrap_or(n - 1);
        let size = (0..n).map(|p| t.antes[p] + s.put[p]).sum();
        Step::End { end: End::Flop { who: alive, pot: Pot { level: s.level, raiser, caller }, size, behind }, win }
    }
}

/// Cruce de puestos: subidas, quien manda y quien paga. Los puestos que se juegan igual después del flop
/// comparten grupo: ciega grande, pequeña, botón, corte, medios y primeros.
pub type Key = (usize, usize, usize);

impl Pot {
    pub fn key(&self, players: usize) -> Key {
        let group = |p: usize| [0, 1, 2, 3, 4, 4, 5, 5, 5][players - 1 - p];
        (self.level, group(self.raiser), group(self.caller))
    }
}

/// Parte del bote que cobra cada clase después del flop, dividida por su equity: 1 es cobrar justo su equity.
pub trait Shares {
    fn of(&self, pot: Pot, players: usize, player: usize) -> &Row;
}

/// Lo sumado en una muestra de flops para un lado: valor, equity y sus productos, que dicen cuánto varía
/// de un flop a otro.
pub type Sums = [[f64; CLASSES]; 5];

/// Reparto medido en una muestra de flops. Sin medir nada, cada uno cobra su equity.
#[derive(Default)]
pub struct Measured {
    /// Por cruce: quien manda y quien paga.
    sums: BTreeMap<Key, [Sums; 2]>,
    rows: BTreeMap<Key, [Row; 2]>,
}

const EVEN: Row = [1.0; CLASSES];
/// Peso de lo medido antes: se hizo con rangos que ya han cambiado.
const KEEP: f64 = 0.7;

/// En qué se parecen dos manos: valores altos y bajos, mismo palo, cercanía y, aparte, las parejas.
const TRAITS: usize = 14;
fn traits(class: usize) -> [f64; TRAITS] {
    let (r, k) = (class / 13, class % 13);
    let height = |x: usize| (6.0 - x as f64) / 6.0;
    let (a, b, s) = (height(r.min(k)), height(r.max(k)), f64::from(r < k));
    if r == k {
        return [0., 0., 0., 0., 0., 0., 0., 0., 0., 0., 1., a, a * a, a * a * a];
    }
    [1., a, b, a * a, b * b, a * b, s, s * a, s * b, 1.0 / r.abs_diff(k) as f64, 0., 0., 0., 0.]
}

/// Resuelve un sistema simétrico y definido positivo por eliminación.
fn solve_linear(mut m: [[f64; TRAITS]; TRAITS], mut y: [f64; TRAITS]) -> [f64; TRAITS] {
    for i in 0..TRAITS {
        for j in i + 1..TRAITS {
            let f = m[j][i] / m[i][i];
            for k in i..TRAITS {
                m[j][k] -= f * m[i][k];
            }
            y[j] -= f * y[i];
        }
    }
    for i in (0..TRAITS).rev() {
        y[i] = (y[i] - (i + 1..TRAITS).map(|k| m[i][k] * y[k]).sum::<f64>()) / m[i][i];
    }
    y
}

/// Valor entre equity de cada clase. Una muestra de flops favorece por azar a unas manos y no a sus vecinas:
/// cada una se acerca a lo que dicen las parecidas, tanto más cuanto menos fiable sea lo suyo.
fn smooth(s: &Sums) -> Row {
    let [value, equity, vv, ve, ee] = s;
    let mean = value.iter().sum::<f64>() / equity.iter().sum::<f64>();
    let seen = |c: usize| equity[c] > 0.0;
    let ratio: [f64; CLASSES] = std::array::from_fn(|c| if seen(c) { value[c] / equity[c] } else { mean });
    // Una clase sin medir solo aporta que no andará muy lejos de la media.
    let noise: [f64; CLASSES] = std::array::from_fn(|c| {
        if !seen(c) {
            return 0.09;
        }
        ((vv[c] - 2.0 * ratio[c] * ve[c] + ratio[c] * ratio[c] * ee[c]).max(0.0) / (equity[c] * equity[c])).max(1e-4)
    });
    let count = (0..CLASSES).filter(|c| seen(*c)).count() as f64;
    let mut own = 0.005; // varianza de lo que una mano tiene de propio
    let mut line = [mean; CLASSES];
    for _ in 0..40 {
        let (mut m, mut y) = ([[0.0; TRAITS]; TRAITS], [0.0; TRAITS]);
        for c in 0..CLASSES {
            let (t, w) = (traits(c), 1.0 / (noise[c] + own));
            for i in 0..TRAITS {
                y[i] += w * t[i] * ratio[c];
                (0..TRAITS).for_each(|j| m[i][j] += w * t[i] * t[j]);
            }
        }
        (0..TRAITS).for_each(|i| m[i][i] += 1e-6);
        let fit = solve_linear(m, y);
        line = std::array::from_fn(|c| traits(c).iter().zip(&fit).map(|(t, f)| t * f).sum());
        let spread = (0..CLASSES).filter(|c| seen(*c)).map(|c| (ratio[c] - line[c]).powi(2) / (noise[c] + own)).sum::<f64>();
        own = (own * spread / (count - TRAITS as f64).max(1.0)).clamp(0.003, 0.05);
    }
    std::array::from_fn(|c| (line[c] + if seen(c) { own / (own + noise[c]) * (ratio[c] - line[c]) } else { 0.0 }).max(0.0) as f32)
}

impl Measured {
    /// Añade lo medido en una tanda de flops: valor y equity de cada clase en cada uno.
    pub fn add(&mut self, key: Key, flops: &[[[[f64; CLASSES]; 2]; 2]]) {
        // Entre los dos cobran siempre un bote. Con pocos rivers por turn la suma se pasa un poco.
        let whole = |k: usize| flops.iter().flatten().map(|side| side[k].iter().sum::<f64>()).sum::<f64>();
        let fair = whole(1) / whole(0);
        let sums = self.sums.entry(key).or_insert([[[0.0; CLASSES]; 5]; 2]);
        for (side, sums) in sums.iter_mut().enumerate() {
            sums.iter_mut().enumerate().for_each(|(k, r)| r.iter_mut().for_each(|x| *x *= if k < 2 { KEEP } else { KEEP * KEEP }));
            for flop in flops {
                for c in 0..CLASSES {
                    let (v, e) = (flop[side][0][c] * fair, flop[side][1][c]);
                    [v, e, v * v, v * e, e * e].iter().enumerate().for_each(|(k, x)| sums[k][c] += x);
                }
            }
        }
        self.rows.insert(key, [smooth(&sums[0]), smooth(&sums[1])]);
    }
    /// Si se ha medido lo que cobra una clase en un cruce: 0 quien manda, 1 quien paga.
    pub fn knows(&self, key: Key, side: usize, class: usize) -> bool {
        self.sums.get(&key).is_some_and(|s| s[side][1][class] > 0.0)
    }
    pub fn rows(&self) -> &BTreeMap<Key, [Row; 2]> {
        &self.rows
    }
    pub fn insert(&mut self, key: Key, rows: [Row; 2]) {
        self.rows.insert(key, rows);
    }
}

impl Shares for Measured {
    fn of(&self, pot: Pot, players: usize, player: usize) -> &Row {
        let (level, a, b) = pot.key(players);
        // Si justo ese cruce no se ha medido, vale el más parecido con las mismas subidas y la misma posición.
        let behind = |a: usize, b: usize| if a < 2 && b < 2 { a < b } else { b < 2 || (a >= 2 && a < b) };
        let near = self.rows.get(&(level, a, b)).or_else(|| {
            self.rows.iter().filter(|(k, _)| k.0 == level).min_by_key(|(k, _)| k.1.abs_diff(a) + k.2.abs_diff(b) + 10 * usize::from(behind(k.1, k.2) != behind(a, b))).map(|x| x.1)
        });
        near.map_or(&EVEN, |r| &r[usize::from(player != pot.raiser)])
    }
}

/// Un rango y lo que supone para los demás según la mano que tengan.
#[derive(Clone)]
struct Reach {
    own: Row,
    /// Probabilidad de que su mano esté en el rango, y esa misma por la equity de la mía contra él.
    ways: Row,
    wins: Row,
}

pub struct Solver<'a> {
    pub game: Game,
    pairs: &'a Pairs,
    /// Lo que cobra cada activo contra cada otro, donde se llega al flop: [nodo][activo][rival].
    shares: Vec<Vec<Vec<Row>>>,
    /// En los finales entre tres, lo que hace que las partes sumen uno.
    level: Vec<f32>,
    regret: Vec<Row>,
    total: Vec<Row>,
    /// [jugador][vector]. Solo cambia cuando cambia su estrategia.
    reach: Vec<Vec<Reach>>,
    /// Vectores con los que se llega a enseñar cartas o a un flop.
    shown: Vec<Vec<bool>>,
    /// Decisiones de cada jugador, en orden.
    turns: Vec<Vec<usize>>,
    /// Lo que esperan todos en cada nodo, sin mirar qué mano tienen: [nodo][jugador].
    mean: Vec<Vec<f64>>,
    /// Con premios, quien se retira también gana o pierde con lo que hagan los demás.
    linked: bool,
    pub iterations: u32,
    /// Lo que vale cada movimiento para cada clase mientras se reparte entre los que valen igual, y cuántas vueltas van.
    worth: Vec<Row>,
    eased: u32,
}

#[derive(Clone, Copy, PartialEq)]
enum How {
    Train { keep: f32 },
    /// Con la estrategia de ahora mismo, sin aprender.
    Now,
    Average,
    Best,
}

/// Una decisión resuelta, clase a clase.
pub struct Report {
    pub node: usize,
    pub strategy: Vec<Row>,
    /// Lo que gana de más cada movimiento respecto a retirarse o, si no se puede, a pasar.
    pub ev: Vec<Row>,
}

const TREMBLE: f32 = 1e-4;
/// Parte del bote por debajo de la que dos jugadas valen, a efectos prácticos, lo mismo.
const CLOSE: f64 = 0.015;

/// Frecuencia de cada movimiento, proporcional a lo acumulado.
fn mix(rows: &[Row], tremble: f32) -> Vec<Row> {
    let even = 1.0 / rows.len() as f32;
    let mut sum = [0f32; CLASSES];
    rows.iter().for_each(|r| sum.iter_mut().zip(r).for_each(|(s, x)| *s += x));
    rows.iter().map(|r| std::array::from_fn(|c| (if sum[c] > 1e-20 { r[c] / sum[c] } else { even }) * (1.0 - tremble) + tremble * even)).collect()
}

impl<'a> Solver<'a> {
    pub fn new(game: Game, pairs: &'a Pairs, shares: &dyn Shares) -> Solver<'a> {
        let players = game.table.players();
        let of = |s: &Step| match s {
            // Contra el que manda, lo medido mano a mano; entre dos que pagaron, la equity sin más.
            Step::End { end: End::Flop { who, pot, .. }, .. } => who.iter().map(|&p| who.iter().filter(|&&q| q != p).map(|&q| {
                let caller = if p == pot.raiser { q } else { p };
                if p == pot.raiser || q == pot.raiser { *shares.of(Pot { caller, ..*pot }, players, p) } else { EVEN }
            }).collect()).collect(),
            Step::End { end, .. } => vec![vec![EVEN; end.active().len().saturating_sub(1)]; end.active().len()],
            _ => vec![],
        };
        let mut shown: Vec<Vec<bool>> = game.slots.iter().map(|k| vec![false; *k]).collect();
        let mut turns = vec![vec![]; players];
        for (i, step) in game.steps.iter().enumerate() {
            match step {
                Step::Decision { player, .. } => turns[*player].push(i),
                Step::End { end, .. } if end.active().len() > 1 => end.active().iter().for_each(|&p| shown[p][game.slot[i][p]] = true),
                _ => {}
            }
        }
        let mut s = Solver {
            shares: game.steps.iter().map(of).collect(), level: vec![1.0; game.steps.len()],
            regret: vec![[0.0; CLASSES]; game.rows], total: vec![[0.0; CLASSES]; game.rows],
            reach: game.slots.iter().map(|&k| vec![Reach { own: [1.0; CLASSES], ways: [1.0; CLASSES], wins: [0.0; CLASSES] }; k]).collect(),
            mean: vec![vec![0.0; players]; game.steps.len()], linked: matches!(game.table.worth, Worth::Prizes(_)),
            shown, turns, pairs, game, iterations: 0, worth: vec![], eased: 0,
        };
        for p in 0..players {
            // El rango completo también pesa distinto según las cartas que tenga yo.
            let first = &mut s.reach[p][0];
            Pairs::times(&pairs.ways, &[1.0; CLASSES], &mut first.ways);
            Pairs::times(&pairs.wins, &[1.0; CLASSES], &mut first.wins);
            s.refresh(p, true, 0.0);
        }
        s.averages();
        s
    }

    /// Empieza por una estrategia ya conocida en vez de por el azar.
    pub fn seed(&mut self, node: usize, strategy: &[Row], weight: f32) {
        let row = self.game.row[node];
        for (k, s) in strategy.iter().enumerate() {
            self.regret[row + k] = s.map(|x| x * weight);
        }
    }

    /// Rehace los rangos de `p` tras cambiar su estrategia. Con `weight`, la suma a la media.
    fn refresh(&mut self, p: usize, training: bool, weight: f32) {
        for t in 0..self.turns[p].len() {
            let i = self.turns[p][t];
            let Step::Decision { moves, .. } = &self.game.steps[i] else { unreachable!() };
            let row = self.game.row[i];
            let play = if training { mix(&self.regret[row..][..moves.len()], TREMBLE) } else { mix(&self.total[row..][..moves.len()], 0.0) };
            let from = self.reach[p][self.game.slot[i][p]].own;
            for (k, (_, _, child)) in moves.iter().enumerate() {
                let slot = self.game.slot[*child][p];
                let to = &mut self.reach[p][slot];
                to.own = std::array::from_fn(|c| from[c] * play[k][c]);
                Pairs::times(&self.pairs.ways, &to.own, &mut to.ways);
                if self.shown[p][slot] {
                    Pairs::times(&self.pairs.wins, &to.own, &mut to.wins);
                }
                if weight > 0.0 {
                    self.total[row + k].iter_mut().zip(&to.own).for_each(|(t, x)| *t += weight * x);
                }
            }
        }
    }

    fn at(&self, node: usize, p: usize) -> &Reach {
        &self.reach[p][self.game.slot[node][p]]
    }

    /// Contra los demás activos de un final: probabilidad de que lleguen y, con ella, la parte que cobro.
    fn versus(&self, node: usize, who: &[usize], side: usize) -> (Row, Row) {
        let (mut all, mut won) = ([1f32; CLASSES], [self.level[node]; CLASSES]);
        for (k, &q) in who.iter().filter(|q| **q != who[side]).enumerate() {
            let (r, share) = (self.at(node, q), &self.shares[node][side][k]);
            for c in 0..CLASSES {
                all[c] *= r.ways[c];
                won[c] *= r.wins[c] * share[c];
            }
        }
        (all, won)
    }

    /// Lo que vale cada nodo para cada mano de `me`, por la probabilidad de que los demás lleguen a él.
    fn up(&mut self, me: usize, how: How) -> (Vec<Row>, Vec<Row>) {
        let n = self.game.steps.len();
        let players = self.game.table.players();
        // Hacia abajo: probabilidad de que se hayan retirado los que ya no están, según mi mano.
        let mut gone = vec![[0f32; CLASSES]; n];
        let mut alive = vec![false; n];
        (gone[0], alive[0]) = ([1.0; CLASSES], true);
        let mut value = vec![[0f32; CLASSES]; n];
        for i in 0..n {
            if !alive[i] {
                continue;
            }
            let before = gone[i];
            match &self.game.steps[i] {
                Step::Decision { player, moves } => {
                    for (m, _, child) in moves {
                        if *m == Move::Fold && *player == me {
                            // Mi mano termina: queda lo que valga para mí lo que hagan los demás.
                            let mut p = before;
                            for q in (0..players).filter(|&q| q != me && !self.game.out[*child][q]) {
                                p.iter_mut().zip(&self.at(*child, q).ways).for_each(|(x, y)| *x *= y);
                            }
                            value[*child] = p.map(|x| x * self.mean[*child][me] as f32);
                            continue;
                        }
                        gone[*child] = before;
                        alive[*child] = true;
                        if *m == Move::Fold {
                            gone[*child].iter_mut().zip(&self.at(*child, *player).ways).for_each(|(x, y)| *x *= y);
                        }
                    }
                }
                Step::End { end: End::Steal(_), win } => value[i] = before.map(|x| x * win[0][me] as f32),
                Step::End { end, win } => {
                    let who = end.active();
                    let side = who.iter().position(|p| *p == me).unwrap();
                    let (all, won) = self.versus(i, who, side);
                    let gain = win[side][me] as f32;
                    // Si no gano yo, da igual quién lo haga: se toma la media.
                    let lose = (0..who.len()).filter(|k| *k != side).map(|k| win[k][me]).sum::<f64>() as f32 / (who.len() - 1) as f32;
                    for c in 0..CLASSES {
                        value[i][c] = before[c] * (won[c] * (gain - lose) + all[c] * lose);
                    }
                }
            }
        }
        for i in (0..n).rev() {
            if !alive[i] {
                continue;
            }
            let Step::Decision { player, moves } = &self.game.steps[i] else { continue };
            if *player != me {
                // Los que aún no han hablado valen lo que sumen sus respuestas.
                let mut v = [0f32; CLASSES];
                for (_, _, c) in moves {
                    v.iter_mut().zip(&value[*c]).for_each(|(a, b)| *a += b);
                }
                value[i] = v;
                continue;
            }
            let row = self.game.row[i];
            let mut v = if how == How::Best { [f32::NEG_INFINITY; CLASSES] } else { [0f32; CLASSES] };
            let play = match how {
                How::Train { .. } | How::Now => mix(&self.regret[row..][..moves.len()], TREMBLE),
                _ => mix(&self.total[row..][..moves.len()], 0.0),
            };
            for (k, (_, _, child)) in moves.iter().enumerate() {
                for c in 0..CLASSES {
                    v[c] = if how == How::Best { v[c].max(value[*child][c]) } else { v[c] + play[k][c] * value[*child][c] };
                }
            }
            if let How::Train { keep } = how {
                for (k, (_, _, child)) in moves.iter().enumerate() {
                    let r = &mut self.regret[row + k];
                    for c in 0..CLASSES {
                        r[c] = (r[c] * keep + value[*child][c] - v[c]).max(0.0);
                    }
                }
            }
            value[i] = v;
        }
        (value, gone)
    }

    /// Reparto de los finales entre tres y, con premios, lo que esperan todos en cada nodo.
    fn averages(&mut self) {
        let first = self.iterations == 0;
        for i in (0..self.game.steps.len()).rev() {
            let v = match &self.game.steps[i] {
                Step::End { end: End::Steal(_), win } => win[0].clone(),
                Step::End { end, win } => {
                    let who = end.active();
                    if who.len() == 2 && !self.linked && !first {
                        continue;
                    }
                    self.level[i] = 1.0;
                    let part: Vec<f64> = (0..who.len()).map(|side| {
                        let (all, won) = self.versus(i, who, side);
                        let mine = &self.at(i, who[side]).own;
                        let sum = |x: &Row| (0..CLASSES).map(|c| (mine[c] * self.pairs.size[c] * x[c]) as f64).sum::<f64>();
                        sum(&won) / sum(&all).max(1e-30)
                    }).collect();
                    let total = part.iter().sum::<f64>().max(1e-30);
                    if who.len() > 2 {
                        self.level[i] = (1.0 / total) as f32;
                    }
                    (0..self.game.table.players()).map(|q| part.iter().zip(win).map(|(e, w)| e / total * w[q]).sum()).collect()
                }
                // Si solo cuentan las fichas, quien se retira ya sabe lo que ha perdido.
                Step::Decision { .. } if !self.linked && !first => continue,
                Step::Decision { player, moves } => {
                    let from = self.pairs.share(&self.at(i, *player).own).max(1e-30);
                    let mut v = vec![0.0; self.game.table.players()];
                    for (_, _, c) in moves {
                        let p = self.pairs.share(&self.at(*c, *player).own) / from;
                        v.iter_mut().zip(&self.mean[*c]).for_each(|(a, b)| *a += p * b);
                    }
                    v
                }
            };
            self.mean[i] = v;
        }
    }

    /// Una vuelta: cada jugador corrige su estrategia contra la de los demás.
    pub fn iterate(&mut self, horizon: u32) {
        self.iterations += 1;
        let t = self.iterations as f32;
        let past = (t - 1.0).powf(1.0 + (t / 40.0).min(1.0));
        let weight = if 4 * self.iterations <= horizon { 0.0 } else { (t / horizon as f32).powi(4) };
        for me in 0..self.game.table.players() {
            self.up(me, How::Train { keep: past / (past + 1.0) });
            self.refresh(me, true, weight);
        }
        self.averages();
    }

    /// Resuelve y deja a todos con su estrategia media.
    pub fn solve(&mut self, times: u32) {
        while self.iterations < times {
            self.iterate(times);
        }
        self.settle();
    }

    /// Reparte la frecuencia entre jugadas que valen casi lo mismo, en proporción a exp(EV / temperatura).
    ///
    /// Pagar o resubir con ases vale a menudo igual, hasta la centésima. El equilibrio admite cualquier mezcla
    /// y el cálculo acaba en una al azar: con unos flops, siempre resubir; con otros, nunca. Eso ni es robusto
    /// ni enseña nada, y además deja sin definir cómo se contesta a lo que «nadie hace». Aquí lo que vale igual
    /// se juega igual de a menudo. Cuesta alguna milésima de ciega por mano. Puede llamarse por tandas.
    pub fn ease(&mut self, times: u32) {
        let players = self.game.table.players();
        let heat: Vec<f32> = (0..self.game.steps.len()).map(|i| (CLOSE * self.game.pot(i)) as f32).collect();
        if self.worth.is_empty() {
            self.worth = vec![[0f32; CLASSES]; self.game.rows];
            // Parte de la estrategia media, que ya es buena, y no de la última vuelta.
            self.settle();
            for i in self.turns.concat() {
                let (row, play) = (self.game.row[i], self.strategy(i));
                play.into_iter().enumerate().for_each(|(k, r)| self.regret[row + k] = r);
            }
        }
        for _ in 0..times {
            let t = self.eased;
            self.eased += 1;
            // Tras la primera medida, a pasos cortos: con pasos largos la mesa salía del equilibrio del que parte y
            // acababa en otro peor, en el que nadie resube tras un pago y los demás contestan a lo loco.
            let step = if t == 0 { 1.0 } else { 0.05 };
            for me in 0..players {
                let (value, gone) = self.up(me, How::Now);
                for &i in &self.turns[me] {
                    let Step::Decision { moves, .. } = &self.game.steps[i] else { unreachable!() };
                    let row = self.game.row[i];
                    let p = self.chance(i, me, &gone[i]);
                    let mut top = [f32::NEG_INFINITY; CLASSES];
                    for (k, m) in moves.iter().enumerate() {
                        for c in 0..CLASSES {
                            let w = &mut self.worth[row + k][c];
                            *w += step * (value[m.2][c] / p[c].max(1e-30) - *w);
                            top[c] = top[c].max(*w);
                        }
                    }
                    for k in 0..moves.len() {
                        self.regret[row + k] = std::array::from_fn(|c| ((self.worth[row + k][c] - top[c]) / heat[i]).exp());
                    }
                }
                self.refresh(me, true, 0.0);
            }
            self.averages();
        }
        self.total.iter_mut().for_each(|r| *r = [0.0; CLASSES]);
        (0..players).for_each(|p| self.refresh(p, true, 1.0));
        self.settle();
    }

    /// Probabilidad de que los demás lleguen a un nodo, según mi mano.
    fn chance(&self, node: usize, me: usize, gone: &Row) -> Row {
        let mut p = *gone;
        for q in (0..self.game.table.players()).filter(|&q| q != me && !self.game.out[node][q]) {
            p.iter_mut().zip(&self.at(node, q).ways).for_each(|(x, y)| *x *= y);
        }
        p
    }

    pub fn settle(&mut self) {
        (0..self.game.table.players()).for_each(|p| self.refresh(p, false, 0.0));
        self.averages();
    }

    /// Lo que más ganaría cada jugador cambiando solo él de estrategia, en ciegas por mano, y lo que gana ahora.
    pub fn gains(&mut self) -> Vec<(f64, f64)> {
        (0..self.game.table.players()).map(|me| {
            let [best, now] = [How::Best, How::Average].map(|how| {
                let v = self.up(me, how).0[0];
                self.pairs.share(&v)
            });
            (best - now, now)
        }).collect()
    }

    /// Estrategia media en un nodo.
    pub fn strategy(&self, node: usize) -> Vec<Row> {
        let Step::Decision { moves, .. } = &self.game.steps[node] else { return vec![] };
        mix(&self.total[self.game.row[node]..][..moves.len()], 0.0)
    }

    /// Estrategia y EV de las decisiones que pida `want`, tras `settle` o `ease`.
    pub fn report(&mut self, want: &dyn Fn(&[(usize, Move, f64)], usize) -> bool) -> Vec<Report> {
        let mut out = vec![];
        for me in 0..self.game.table.players() {
            // El EV de un movimiento supone seguir después con esta misma estrategia, para que cuadre con las frecuencias.
            let (value, gone) = self.up(me, How::Average);
            for &i in &self.turns[me] {
                let Step::Decision { moves, .. } = &self.game.steps[i] else { unreachable!() };
                if !want(&self.game.path[i], me) {
                    continue;
                }
                let p = self.chance(i, me, &gone[i]);
                let raw: Vec<Row> = moves.iter().map(|m| std::array::from_fn(|c| value[m.2][c] / p[c].max(1e-30))).collect();
                out.push(Report { node: i, strategy: self.strategy(i), ev: raw.iter().map(|r| std::array::from_fn(|c| r[c] - raw[0][c])).collect() });
            }
        }
        out.sort_by_key(|r| r.node);
        out
    }

    /// Rango con el que llega cada jugador a un nodo.
    pub fn range(&self, node: usize, player: usize) -> &Row {
        &self.at(node, player).own
    }

    /// Probabilidad de que la mano pase por un nodo.
    pub fn probability(&self, node: usize) -> f64 {
        (0..self.game.table.players()).map(|p| self.pairs.share(self.range(node, p))).product()
    }
}

/// Las decisiones que se enseñan: abrir, contestar a una subida, a una resubida o a una cuarta apuesta, y
/// resubir cuando ya ha pagado alguien. Las demás se resuelven, pero casi nunca se dan.
pub fn main_line(path: &[(usize, Move, f64)], me: usize) -> bool {
    let live: Vec<_> = path.iter().filter(|x| x.1 != Move::Fold).collect();
    match live[..] {
        [] | [_] => true,
        [a, b] => b.1 == Move::Call || a.0 == me,
        [a, b, c] => live.iter().all(|x| x.1 != Move::Call) && b.0 == me && c.0 == a.0,
        _ => false,
    }
}

/// Peso de cada combinación según el de su clase.
pub fn expand(range: &Row) -> Vec<f32> {
    let mut out = vec![0.0; 1326];
    combos().for_each(|(a, b)| out[combo_index(a, b)] = range[class_of(a, b)]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// La tabla de equity que usa la app, sin depender de ninguna biblioteca para leerla.
    fn pairs() -> Pairs {
        let text = std::fs::read_to_string("../src/gto/data/preflop-equity.json").unwrap();
        let body = text.split("\"upperTriangle\"").nth(1).unwrap().split('"').nth(1).unwrap();
        let digit = |c: u8| b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".iter().position(|x| *x == c).unwrap_or(0) as u32;
        let bytes: Vec<u8> = body.as_bytes().chunks(4).flat_map(|c| {
            let x = c.iter().fold(0u32, |s, b| s << 6 | digit(*b));
            [(x >> 16) as u8, (x >> 8) as u8, x as u8]
        }).collect();
        let at = |i: usize, j: usize| {
            let k = i * CLASSES - i * (i + 1) / 2 + j;
            u16::from_le_bytes([bytes[2 * k], bytes[2 * k + 1]]) as f64 / 65535.0
        };
        Pairs::new(move |i, j| if i == j { 0.5 } else if i < j { at(i, j) } else { 1.0 - at(j, i) })
    }

    fn table(stacks: Vec<f64>, ante: f64, worth: Worth) -> Table {
        let n = stacks.len();
        Table::standard(stacks, vec![ante; n], worth, 2.2)
    }

    #[test]
    fn matches_the_known_shove_or_fold_solution() {
        // Con todo comprometido, el juego mano a mano es el de all-in o fold: a 10 ciegas, 58,3 % y 37,3 %.
        let p = pairs();
        let mut s = Solver::new(Game::new(Table { commit: 0.0, limp: false, ..table(vec![10.0; 2], 0.0, Worth::Chips { loss: 1.0 }) }), &p, &Measured::default());
        s.solve(1500);
        let played = |node: usize, k: usize| p.share(&s.strategy(node)[k]);
        assert!((played(0, 1) - 0.583).abs() < 0.004, "empuja {}", played(0, 1));
        let Step::Decision { moves, .. } = &s.game.steps[0] else { panic!() };
        let call = moves[1].2;
        assert!((played(call, 1) - 0.373).abs() < 0.006, "paga {}", played(call, 1));
    }

    #[test]
    fn chips_are_conserved_and_nobody_can_improve() {
        let p = pairs();
        let mut s = Solver::new(Game::new(table(vec![25.0; 5], 0.125, Worth::Chips { loss: 1.0 })), &p, &Measured::default());
        s.solve(300);
        let gains = s.gains();
        // Cada uno mira por separado a los que se retiran, y eso descuadra alguna milésima por jugador.
        assert!(gains.iter().map(|g| g.1).sum::<f64>().abs() < 0.05, "{gains:?}");
        assert!(gains.iter().all(|g| g.0 < 0.01), "{gains:?}");
    }

    #[test]
    fn splits_what_is_worth_the_same() {
        let p = pairs();
        let mut s = Solver::new(Game::new(table(vec![25.0; 5], 0.125, Worth::Chips { loss: 1.0 })), &p, &Measured::default());
        s.solve(300);
        s.ease(150);
        // Suavizar cuesta muy poco a todos.
        assert!(s.gains().iter().all(|g| g.0 < 0.02), "{:?}", s.gains());
        for r in s.report(&main_line) {
            let heat = (CLOSE * s.game.pot(r.node)) as f32;
            let moves = r.ev.len();
            for c in 0..CLASSES {
                assert!((r.strategy.iter().map(|x| x[c]).sum::<f32>() - 1.0).abs() < 1e-3);
                for (a, b) in (0..moves).flat_map(|a| (0..a).map(move |b| (a, b))) {
                    // Lo que vale claramente menos casi no se juega; lo que vale igual, igual de a menudo.
                    let (gap, x, y) = (r.ev[a][c] - r.ev[b][c], r.strategy[a][c], r.strategy[b][c]);
                    if gap < -12.0 * heat && r.ev[b][c] >= r.ev.iter().map(|e| e[c]).fold(f32::MIN, f32::max) - 1e-6 {
                        assert!(x < 0.03, "nodo {} clase {c}: {x} con {gap}", r.node);
                    }
                    if gap.abs() < 0.05 * heat && x + y > 0.2 && r.node == 0 {
                        assert!((x - y).abs() < 0.2, "nodo {} clase {c}: {x} y {y}", r.node);
                    }
                }
            }
        }
    }

    #[test]
    fn prizes_tighten_the_medium_stacks() {
        let p = pairs();
        let stacks = vec![20.0, 20.0, 20.0, 3.0];
        let open = |worth: Worth| {
            let mut s = Solver::new(Game::new(table(stacks.clone(), 0.125, worth)), &p, &Measured::default());
            s.solve(300);
            1.0 - p.share(&s.strategy(0)[0])
        };
        // En la burbuja, con tres premios y un stack a punto de caer, nadie quiere jugarse el torneo antes.
        assert!(open(Worth::Prizes(vec![50.0, 30.0, 20.0])) < open(Worth::Chips { loss: 1.0 }) - 0.03);
    }

    #[test]
    fn shares_prizes_by_chips() {
        let v = icm(&[50.0, 30.0, 20.0], &[50.0, 30.0, 20.0]);
        assert!((v[0] - 38.392857).abs() < 1e-5 && (v.iter().sum::<f64>() - 100.0).abs() < 1e-9);
        assert_eq!(icm(&[60.0, 40.0, 0.0], &[50.0, 30.0, 20.0])[2], 20.0);
    }
}
