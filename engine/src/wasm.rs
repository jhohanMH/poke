//! Puerta de entrada desde JavaScript: números en memoria compartida, sin nada más.
//!
//! El que llama escribe la situación en un bloque (ver `port.rs`), pide vueltas y lee el resultado en
//! otro. Un flop puede repartirse entre varios workers: cada uno guarda unas cartas de turn y entre
//! todos suman lo que vale cada línea.
use crate::port::{read_spot, read_table, write_reports, write_table};
use crate::preflop::{Game, Pairs, Solver as Table, CLASSES};
use crate::river::Mode;
use crate::solver::{Report, Solver};

struct State {
    solver: Option<Solver>,
    /// Decisiones de cada jugador tras la última evaluación.
    reports: [Vec<Report>; 2],
    /// Una mesa preflop y la tabla de equity que usan todas.
    table: Option<Table<'static>>,
    pairs: Option<&'static Pairs>,
    input: Vec<f64>,
    output: Vec<f32>,
    /// Lo que vale cada línea: sale de `open` y vuelve, ya sumado entre todos, a `close`.
    lines: Vec<f64>,
    error: String,
}

static mut STATE: State = State { solver: None, reports: [vec![], vec![]], table: None, pairs: None, input: vec![], output: vec![], lines: vec![], error: String::new() };

#[allow(static_mut_refs)]
fn state() -> &'static mut State {
    // SAFETY: cada worker tiene su propia instancia y un solo hilo.
    unsafe { &mut STATE }
}

/// Reserva la entrada y devuelve su dirección.
#[no_mangle]
pub extern "C" fn input(len: usize) -> *mut f64 {
    let s = state();
    s.input = vec![0.0; len];
    s.input.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn output() -> *const f32 {
    state().output.as_ptr()
}

#[no_mangle]
pub extern "C" fn lines() -> *mut f64 {
    state().lines.as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn error() -> *const u8 {
    state().error.as_ptr()
}

/// Prepara la situación escrita en `input`. `horizon` son las vueltas previstas; `from` y `to`, de qué
/// parte de las cartas siguientes se ocupa este worker, de 0 a 1. Devuelve 0, o la longitud del mensaje de error.
#[no_mangle]
pub extern "C" fn load(horizon: u32, from: f64, to: f64) -> usize {
    let s = state();
    s.solver = None;
    match read_spot(&s.input).and_then(|spot| Solver::partial(spot, from, to)) {
        Ok(mut solver) => {
            solver.horizon = horizon as f32;
            s.solver = Some(solver);
            0
        }
        Err(e) => {
            s.error = e;
            s.error.len()
        }
    }
}

/// Cambia las vueltas previstas sin perder lo hecho: hasta la primera no se sabe cuánto tarda cada una.
#[no_mangle]
pub extern "C" fn plan(horizon: u32) {
    solver().horizon = horizon as f32;
}

fn solver() -> &'static mut Solver {
    state().solver.as_mut().expect("sin situación")
}

/// Megas que ocupan las tablas.
#[no_mangle]
pub extern "C" fn megabytes() -> f64 {
    solver().memory_mb()
}

fn mode(kind: u32) -> Mode {
    match kind {
        0 => solver().training(),
        1 => Mode::Average,
        _ => Mode::Best,
    }
}

/// Primera mitad de una vuelta repartida: deja en `lines` lo que vale cada línea con las cartas de
/// este worker y devuelve cuántos números son. `kind`: 0 entrena, 1 sigue la media, 2 responde lo mejor.
#[no_mangle]
pub extern "C" fn open(me: usize, kind: u32) -> usize {
    if kind == 0 && me == 0 {
        solver().tick();
    }
    state().lines = solver().open(me, mode(kind), 1);
    state().lines.len()
}

/// Segunda mitad: `lines` trae ya la suma de todos los workers. Devuelve el valor medio de `me`.
#[no_mangle]
pub extern "C" fn close(me: usize, kind: u32) -> f64 {
    let value = solver().close(me, mode(kind), &state().lines);
    if kind > 0 {
        state().reports[me] = solver().decisions(me);
    }
    solver().weighted(me, &value)
}

/// Escribe en `output` las decisiones de la calle de partida, según la última evaluación de cada
/// jugador, y devuelve cuántos números son.
#[no_mangle]
pub extern "C" fn report() -> usize {
    let mut list: Vec<&Report> = state().reports.iter().flatten().collect();
    list.sort_by_key(|r| r.node);
    state().output = write_reports(solver(), &list);
    state().output.len()
}

/// Guarda la tabla de equity entre clases, escrita en `input` por filas: [clase mía][clase suya].
#[no_mangle]
pub extern "C" fn preflop_equity() {
    let s = state();
    let table = std::mem::take(&mut s.input);
    // Se carga una vez y sirve para todas las mesas que se resuelvan después.
    s.pairs = Some(Box::leak(Box::new(Pairs::new(|i, j| table[i * CLASSES + j]))));
}

/// Prepara la mesa escrita en `input`. Devuelve sus decisiones, o cero si falta la tabla de equity.
#[no_mangle]
pub extern "C" fn preflop_load() -> usize {
    let s = state();
    let Some(pairs) = s.pairs else { return 0 };
    let (table, shares) = read_table(&s.input);
    let table = Table::new(Game::new(table), pairs, &shares);
    let count = table.game.decisions();
    s.table = Some(table);
    count
}

fn table() -> &'static mut Table<'static> {
    state().table.as_mut().expect("sin mesa")
}

/// Da `times` vueltas de las `horizon` previstas.
#[no_mangle]
pub extern "C" fn preflop_run(times: u32, horizon: u32) {
    (0..times).for_each(|_| table().iterate(horizon));
}

/// Da `times` vueltas repartiendo entre jugadas que valen casi lo mismo. Va después de `preflop_run`.
#[no_mangle]
pub extern "C" fn preflop_ease(times: u32) {
    table().ease(times);
}

/// Escribe en `output` las decisiones principales y devuelve cuántos números son.
#[no_mangle]
pub extern "C" fn preflop_report() -> usize {
    state().output = write_table(table());
    state().output.len()
}
