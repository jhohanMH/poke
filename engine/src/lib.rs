//! Solver de ApexPoker Vision. Sin dependencias: el mismo código calcula las referencias y las
//! tablas en el ordenador y se compila a WebAssembly para el móvil.
pub mod cards;
pub mod deal;
pub mod lanes;
pub mod layer;
pub mod port;
pub mod preflop;
pub mod river;
pub mod solver;
pub mod tree;
#[cfg(target_arch = "wasm32")]
mod wasm;
