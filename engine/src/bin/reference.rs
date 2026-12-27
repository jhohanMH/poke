//! Solución exacta de una situación: todas las cartas, cada mano por separado y muchas vueltas. Es la vara
//! con la que se mide lo que calcula la app.
//!
//! reference situacion.bin solucion.bin vueltas      (lo llama scripts/make-references.mts)
use apex_engine::port::{read_spot, write_reports};
use apex_engine::solver::Solver;
use std::{fs, time::Instant};

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let input: Vec<f64> = fs::read(&a[1]).expect("situación").chunks_exact(8).map(|b| f64::from_le_bytes(b.try_into().unwrap())).collect();
    let mut spot = read_spot(&input).expect("situación");
    (spot.rivers, spot.buckets) = (0, 0);
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get());
    let start = Instant::now();
    let mut s = Solver::new(spot).expect("situación");
    let solved = s.solve(a[3].parse().expect("vueltas"), threads);
    let error = s.exploitability(threads);
    let mut out = vec![error as f32];
    out.extend(write_reports(&s, &solved.iter().collect::<Vec<_>>()));
    fs::write(&a[2], out.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>()).expect("solución");
    println!("{} | {:.0} s | a {:.3} % del bote del equilibrio", s.describe(), start.elapsed().as_secs_f64(), error * 100.0);
}
