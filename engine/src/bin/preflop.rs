//! Resuelve una mesa preflop entera. El reparto de los botes que llegan al flop se mide con el solver de
//! `solver.rs` en una muestra de flops, con los rangos que salen del propio preflop, y se repite hasta que
//! las dos partes casan. Lo llama scripts/make-preflop.mts.
//!
//! preflop equity.txt salida.txt stack ante apertura flops [salida de un stack parecido] [muestra]
//!
//! `flops`, separados por comas, son la mitad de los que se miden en cada ronda en un bote sin resubir; en los
//! resubidos, un tercio. Las primeras rondas solo buscan los rangos: con pocos basta. `muestra` cambia los flops, para
//! repetir el cálculo por otro camino y ver cuánto se mueve. Con `-` en vez de flops no se mide nada: se
//! resuelve otra vez con lo que ya hay en la salida que se le pase.
use apex_engine::cards::combos;
use apex_engine::preflop::*;
use apex_engine::solver::{Solver as Flop, Spot};
use apex_engine::tree::Menu;
use std::collections::BTreeMap;
use std::fmt::Write;
use std::sync::Mutex;
use std::time::Instant;

type Key = (usize, usize, usize);
/// Valor y equity de cada clase en un flop, en botes: [quien manda, quien paga][valor, equity].
type Worths = [[[f64; CLASSES]; 2]; 2];
/// Rivers que se recorren por cada turn y grupos de manos en el river. Doblarlos mueve el reparto menos de
/// una centésima; las vueltas, en cambio, cuentan: con 30, los ases cobran un 12 % de más en algún cruce.
const DETAIL: (usize, usize) = (2, 16);

/// Los 1.755 flops distintos y cuántas veces sale cada uno, los parecidos seguidos.
fn flops() -> Vec<([u8; 3], f64)> {
    let suits: Vec<[u8; 4]> = (0..256u32).map(|x| [x & 3, x >> 2 & 3, x >> 4 & 3, x >> 6].map(|s| s as u8)).filter(|p| (0..4).all(|s| p.contains(&s))).collect();
    let mut seen: BTreeMap<Vec<(u8, u8)>, ([u8; 3], f64)> = BTreeMap::new();
    for a in 0..52u8 {
        for b in 0..a {
            for c in 0..b {
                // Forma canónica: la menor de las 24 maneras de renombrar los palos.
                let form = suits.iter().map(|p| {
                    let mut v: Vec<(u8, u8)> = [a, b, c].iter().map(|x| (12 - (x >> 2), p[(x & 3) as usize])).collect();
                    v.sort_unstable();
                    v
                }).min().unwrap();
                seen.entry(form).or_insert(([a, b, c], 0.0)).1 += 1.0;
            }
        }
    }
    seen.into_values().collect()
}

/// Muestra sistemática: a partes iguales por todos los flops, y distinta en cada ronda.
fn sample(all: &[([u8; 3], f64)], count: usize, round: usize) -> Vec<[u8; 3]> {
    let whole: f64 = all.iter().map(|f| f.1).sum();
    let start = (0.31 + round as f64 * 0.618_034) % 1.0;
    let (mut sum, mut out) = (0.0, vec![]);
    for f in all {
        sum += f.1;
        while out.len() < count && (out.len() as f64 + start) / count as f64 * whole < sum {
            out.push(f.0);
        }
    }
    out
}

/// Los tamaños que estudia la app (src/solver/menus.ts), salvo que quien manda tiene siempre dos en el flop.
fn menus(first_leads: bool) -> Vec<[Menu; 2]> {
    let m = |bets: &[f64], first: bool, shove: f64| Menu { bets: bets.to_vec(), donks: first.then(Vec::new), raises: vec![0.75], max_raises: 1, shove };
    let start: &[f64] = if first_leads { &[0.33, 0.75] } else { &[0.33] };
    vec![[m(start, true, 0.0), m(&[0.33, 0.75], false, 1.0)], [m(&[0.66], true, 1.0), m(&[0.66], false, 1.0)], [m(&[0.75], true, 1.0), m(&[0.75], false, 1.0)]]
}

struct Job {
    key: Key,
    ranges: [Vec<f32>; 2],
    pot: f64,
    behind: f64,
    /// Lugar que ocupa quien manda después del flop.
    raiser: usize,
}

impl Job {
    /// Manos de cada uno, de media.
    fn hands(&self) -> usize {
        self.ranges.iter().flatten().filter(|x| **x > 0.0).count() / 2
    }
    /// Los rangos estrechos necesitan más vueltas: cada mano pesa más en lo que hace el otro.
    fn times(&self) -> u32 {
        (24_000 / self.hands().max(1)).clamp(35, 80) as u32
    }
    /// Un bote grande con pocas manos es barato de resolver, y ahí el mismo error cuesta más ciegas.
    fn flops(&self, base: usize) -> usize {
        base * if self.key.0 > 1 { 3 } else { 2 }
    }
}

/// Manos por rango a partir de las que se agrupan. Con menos, es barato jugarlas todas.
const WIDE: usize = 400;

/// Una mano por cada grupo que se juega igual en ese flop, con el peso de todas: mismos valores y mismas
/// opciones de color. El coste crece con el cuadrado de las manos y aquí solo interesa la media por clase:
/// un botón contra ciega grande tarda ocho veces menos y el reparto cambia menos de dos centésimas, cuando
/// el azar de los flops lo mueve entre cinco y diez. La representante se sortea en cada flop, para que lo que
/// bloquea no tire siempre hacia el mismo lado.
fn gather(range: &[f32], board: &[u8; 3], seed: u64) -> Vec<f32> {
    let mut groups: BTreeMap<(usize, u8), Vec<usize>> = BTreeMap::new();
    for (i, (a, b)) in combos().enumerate() {
        if range[i] > 0.0 && !board.contains(&a) && !board.contains(&b) {
            let on = |c: u8| board.iter().filter(|x| **x & 3 == c & 3).count() as u8;
            let four = |c: u8| if on(c) == 3 { 1 } else { 0 };
            let (hi, lo) = if a >> 2 >= b >> 2 { (a, b) } else { (b, a) };
            let pair = a >> 2 == b >> 2;
            // Dos del mismo palo cuentan si hay alguna en la mesa; una sola, si hay tres.
            let colour = if a & 3 == b & 3 { on(a) } else if pair { 8 + four(a) + four(b) } else { 8 + 2 * four(hi) + four(lo) };
            groups.entry((class_of(a, b), colour)).or_default().push(i);
        }
    }
    let mut state = seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1;
    let mut out = vec![0.0; range.len()];
    for list in groups.values() {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        out[list[(state % list.len() as u64) as usize]] = list.iter().map(|i| range[*i]).sum();
    }
    out
}

fn play(job: &Job, board: [u8; 3]) -> Worths {
    let code = board.iter().fold(7u64, |n, c| n * 53 + *c as u64);
    let ranges = if job.hands() <= WIDE { job.ranges.clone() } else { [0, 1].map(|p: usize| gather(&job.ranges[p], &board, code + 1000 * p as u64)) };
    let quiet = Menu { bets: vec![], donks: None, raises: vec![], max_raises: 0, shove: 0.0 };
    let mut out = [[[0.0; CLASSES]; 2]; 2];
    for (k, bets) in [true, false].into_iter().enumerate() {
        let spot = Spot {
            board: board.to_vec(), weights: ranges.clone(), pot: job.pot, stack: job.behind,
            menus: if bets { menus(job.raiser == 0) } else { vec![[quiet.clone(), quiet.clone()]; 3] },
            initiative: (job.key.0 > 0).then_some(job.raiser), rivers: if bets { DETAIL.0 } else { 1 }, buckets: if bets { DETAIL.1 } else { 8 }, ..Default::default()
        };
        let Ok(mut s) = Flop::new(spot) else { continue };
        let times = if bets { job.times() } else { 1 };
        s.horizon = times as f32;
        for _ in 0..times {
            s.iterate(1);
        }
        for (me, (value, _)) in s.worth(1).into_iter().enumerate() {
            let side = usize::from(me != job.raiser);
            for (h, v) in value.iter().enumerate() {
                let [a, b] = s.hands[me].cards[h];
                out[side][k][class_of(a, b)] += (s.hands[me].w[h] * v) as f64 / job.pot;
            }
        }
    }
    out
}

/// Reparte entre los núcleos. Un resultado por cruce y flop.
fn measure(jobs: &[Job], all: &[([u8; 3], f64)], base: usize, round: usize) -> Vec<Vec<Worths>> {
    let boards: Vec<_> = jobs.iter().map(|j| sample(all, j.flops(base), round)).collect();
    let mut order: Vec<_> = (0..jobs.len()).flat_map(|j| (0..boards[j].len()).map(move |b| (j, b))).collect();
    // Los más largos primero, para que al final no quede un núcleo solo.
    order.sort_by_key(|&(j, _)| jobs[j].hands());
    let queue = Mutex::new(order);
    let out = Mutex::new(boards.iter().map(|b| vec![[[[0.0; CLASSES]; 2]; 2]; b.len()]).collect::<Vec<_>>());
    std::thread::scope(|t| {
        for _ in 0..std::thread::available_parallelism().map_or(1, |n| n.get()) {
            t.spawn(|| loop {
                let Some((j, b)) = queue.lock().unwrap().pop() else { break };
                let r = play(&jobs[j], boards[j][b]);
                out.lock().unwrap()[j][b] = r;
            });
        }
    });
    out.into_inner().unwrap()
}

/// Peso de una mano que podría estar en el rango y no está: no cambia cómo juega el otro, pero se mide lo
/// que valdría. Sin esto, «pagar con ases» no se corregiría nunca, porque nadie lo hace.
const TOKEN: f32 = 0.003;
/// Combinaciones dudosas que se miden, como parte de las que ya están y como mínimo: cada una cuesta tiempo.
const DOUBTFUL: (f64, f64) = (0.25, 40.0);
/// Un cruce que se juega menos veces no se mide. Salvo el de una resubida que no hace nadie: se mide con las
/// manos que menos perderían por hacerla, hasta estas combinaciones, por si es que no se sabía lo que valía.
const LEAST: f64 = 1e-4;
const IDLE: f64 = 50.0;

/// Lo que cada clase deja de ganar por seguir la línea que lleva a `end` en la última decisión de `p`.
fn regret(s: &Solver, reports: &BTreeMap<usize, Report>, end: usize, p: usize) -> Row {
    let (mut node, mut last) = (0, None);
    for step in &s.game.path[end] {
        let Step::Decision { player, moves } = &s.game.steps[node] else { unreachable!() };
        let k = moves.iter().position(|m| m.0 == step.1 && m.1 == step.2).unwrap();
        if *player == p {
            last = Some((node, k));
        }
        node = moves[k].2;
    }
    let (node, k) = last.unwrap();
    let ev = &reports[&node].ev;
    std::array::from_fn(|c| ev.iter().map(|r| r[c]).fold(f32::NEG_INFINITY, f32::max) - ev[k][c])
}

/// Para cada cruce de puestos, el bote de ese tipo que más veces se juega.
fn jobs(s: &mut Solver, pairs: &Pairs, shares: &Measured) -> Vec<Job> {
    let reports: BTreeMap<usize, Report> = s.report(&|_, _| true).into_iter().map(|r| (r.node, r)).collect();
    let s = &*s;
    let n = s.game.table.players();
    let mut top: BTreeMap<Key, (f64, usize)> = BTreeMap::new();
    for (i, step) in s.game.steps.iter().enumerate() {
        if let Step::End { end: End::Flop { who, pot, .. }, .. } = step {
            let (p, k) = (s.probability(i), pot.key(n));
            if who.len() == 2 && p > top.get(&k).map_or(-1.0, |x| x.0) {
                top.insert(k, (p, i));
            }
        }
    }
    top.iter().filter(|(k, x)| x.0 >= LEAST || k.0 == 2).map(|(&key, &(p, i))| {
        let Step::End { end: End::Flop { pot, size, behind, .. }, .. } = &s.game.steps[i] else { unreachable!() };
        let table = &s.game.table;
        let first = if table.order(pot.raiser) < table.order(pot.caller) { [pot.raiser, pot.caller] } else { [pot.caller, pot.raiser] };
        let ranges = [0, 1].map(|k: usize| {
            let r = s.range(i, first[k]);
            let top = r.iter().fold(0f32, |m, x| m.max(*x));
            let idle = p < LEAST && first[k] == pot.raiser;
            let mut out = r.map(|x| if idle || x < 0.005 * top { 0.0 } else { x / top });
            let lost = regret(s, &reports, i, first[k]);
            let equity = pairs.equity(s.range(i, first[1 - k]));
            let mut sorted = equity;
            sorted.sort_by(f32::total_cmp);
            let side = usize::from(first[k] != pot.raiser);
            let combos = |c: usize| pairs.size(c) as f64 * 1326.0;
            if idle {
                let mut easy: Vec<usize> = (0..CLASSES).collect();
                easy.sort_by(|x, y| lost[*x].total_cmp(&lost[*y]));
                let mut sum = 0.0;
                for c in easy.into_iter().take_while(|c| { sum += combos(*c); sum <= IDLE }) {
                    out[c] = 1.0;
                }
            }
            let mut left = ((0..CLASSES).filter(|c| out[*c] > 0.0).map(combos).sum::<f64>() * DOUBTFUL.0).max(DOUBTFUL.1);
            // Primero las fuertes que nunca se hayan medido; después, las que menos pierden por jugarse así.
            let mut outside: Vec<usize> = (0..CLASSES).filter(|c| out[*c] == 0.0).collect();
            let strong = |c: usize| equity[c] > sorted[CLASSES * 9 / 10] && !shares.knows(key, side, c);
            outside.sort_by(|x, y| strong(*y).cmp(&strong(*x)).then(lost[*x].total_cmp(&lost[*y])));
            for c in outside {
                left -= combos(c);
                if left < 0.0 {
                    break;
                }
                out[c] = TOKEN;
            }
            expand(&out)
        });
        Job { key, ranges, pot: *size, behind: *behind, raiser: usize::from(first[1] == pot.raiser) }
    }).collect()
}

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let num = |k: usize| a[k].parse::<f64>().unwrap();
    let e: Vec<f64> = std::fs::read_to_string(&a[1]).unwrap().split_whitespace().map(|x| x.parse().unwrap()).collect();
    let pairs = Pairs::new(|i, j| e[i * CLASSES + j]);
    let (depth, ante, open) = (num(3), num(4), num(5));
    let rounds: Vec<usize> = a[6].split(',').filter_map(|x| x.parse().ok()).collect();
    let table = Table::standard(vec![depth; 8], vec![ante; 8], Worth::Chips { loss: 1.0 }, open);
    let all = flops();
    let mut shares = Measured::default();
    // El reparto de otro stack parecido es mejor punto de partida que la equity.
    if let Some(from) = a.get(7) {
        read(&mut shares, &std::fs::read_to_string(from).unwrap());
    }
    let salt = a.get(8).map_or(0, |x| x.parse().unwrap());
    let mut before: Option<Vec<f64>> = None;
    let mut moved = 1.0;
    let compare = |s: &Solver, before: &mut Option<Vec<f64>>| {
        let now = summary(s, &pairs);
        let d = before.as_ref().map_or(1.0, |b| b.iter().zip(&now).map(|(x, y)| (x - y).abs()).fold(0.0, f64::max));
        *before = Some(now);
        d
    };
    for (round, count) in rounds.into_iter().enumerate() {
        let start = Instant::now();
        let mut s = Solver::new(Game::new(table.clone()), &pairs, &shares);
        s.solve(200);
        let solved = start.elapsed().as_secs_f64();
        moved = compare(&s, &mut before);
        let jobs = jobs(&mut s, &pairs, &shares);
        let boards: usize = jobs.iter().map(|j| j.flops(count)).sum();
        for (job, worths) in jobs.iter().zip(measure(&jobs, &all, count, round + salt)) {
            shares.add(job.key, &worths);
        }
        eprintln!("ronda {round}: {} cruces y {boards} flops en {solved:.0} + {:.0} s; las frecuencias se han movido hasta {:.1} puntos", jobs.len(), start.elapsed().as_secs_f64() - solved, 100.0 * moved);
    }
    let mut s = Solver::new(Game::new(table), &pairs, &shares);
    s.solve(1000);
    moved = moved.min(compare(&s, &mut before));
    s.ease(300);
    let gain = s.gains().iter().map(|g| g.0).fold(0.0, f64::max);
    eprintln!("nadie ganaría más de {gain:.4} ciegas por mano; última ronda, {:.1} puntos", 100.0 * moved);
    show(&s, &pairs);
    std::fs::write(&a[2], write_out(&mut s, &shares, gain, moved)).unwrap();
}

/// Un reparto por línea: `reparto nivel manda paga` y 338 números. Una decisión por línea: `decide`, camino,
/// movimientos, y para cada clase la frecuencia y el EV de cada uno. Lo empaqueta scripts/make-preflop.mts.
fn write_out(s: &mut Solver, shares: &Measured, gain: f64, moved: f64) -> String {
    let mut out = format!("mesa {gain} {moved}\n");
    for ((level, a, b), rows) in shares.rows() {
        let _ = writeln!(out, "reparto {level} {a} {b} {}", rows.iter().flatten().map(|x| format!("{x:.4}")).collect::<Vec<_>>().join(" "));
    }
    let name = |m: Move| ["fold", "call", "raise", "allin"][m as usize];
    for r in s.report(&main_line) {
        let Step::Decision { player, moves } = &s.game.steps[r.node] else { unreachable!() };
        let path: Vec<String> = s.game.path[r.node].iter().filter(|x| x.1 != Move::Fold).map(|x| format!("{}:{}:{}", x.0, name(x.1), x.2)).collect();
        let _ = write!(out, "decide {player} {} {}", if path.is_empty() { "-".into() } else { path.join(",") }, moves.iter().map(|m| format!("{}:{}", name(m.0), m.1)).collect::<Vec<_>>().join(","));
        for c in 0..CLASSES {
            for k in 0..moves.len() {
                let _ = write!(out, " {:.4} {:.4}", r.strategy[k][c], r.ev[k][c]);
            }
        }
        out.push('\n');
    }
    out
}

fn read(shares: &mut Measured, text: &str) {
    for line in text.lines().filter_map(|l| l.strip_prefix("reparto ")) {
        let v: Vec<f32> = line.split(' ').map(|x| x.parse().unwrap()).collect();
        let row = |k: usize| std::array::from_fn(|c| v[3 + k * CLASSES + c]);
        shares.insert((v[0] as usize, v[1] as usize, v[2] as usize), [row(0), row(1)]);
    }
}

/// Frecuencia de cada movimiento en las decisiones con una acción o ninguna por delante.
fn summary(s: &Solver, pairs: &Pairs) -> Vec<f64> {
    s.game.steps.iter().enumerate().filter_map(|(i, step)| {
        let Step::Decision { player, .. } = step else { return None };
        if s.game.path[i].iter().filter(|x| x.1 != Move::Fold).count() > 1 {
            return None;
        }
        let from = s.range(i, *player);
        let all = pairs.share(from);
        Some(s.strategy(i).iter().map(|r| pairs.share(&std::array::from_fn(|c| from[c] * r[c])) / all).collect::<Vec<_>>())
    }).flatten().collect()
}

fn show(s: &Solver, pairs: &Pairs) {
    const NAMES: [&str; 8] = ["UTG", "UTG1", "LJ", "HJ", "CO", "BTN", "SB", "BB"];
    for (i, step) in s.game.steps.iter().enumerate() {
        let Step::Decision { player, moves } = step else { continue };
        let live: Vec<_> = s.game.path[i].iter().filter(|x| x.1 != Move::Fold).collect();
        if live.len() > 1 || (live.len() == 1 && ![0, 2, 4, 5, 6].contains(&live[0].0)) {
            continue;
        }
        let from = s.range(i, *player);
        let all = pairs.share(from);
        let line: Vec<String> = moves.iter().zip(s.strategy(i)).map(|(m, r)| format!("{:?} {:.1}: {:.1} %", m.0, m.1, 100.0 * pairs.share(&std::array::from_fn(|c| from[c] * r[c])) / all)).collect();
        println!("    {:5} tras {:16} {}", NAMES[*player], live.iter().map(|x| format!("{} {:.1}", NAMES[x.0], x.2)).collect::<Vec<_>>().join(", "), line.join("  "));
    }
}
