//! Mismo algoritmo que src/worker/evaluator.ts, para comparar lenguajes y no trucos.
//! rustc --target wasm32-unknown-unknown -O --crate-type cdylib lib.rs [-C target-feature=+simd128]
#![no_std]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { loop {} }

static mut SLOTS: [u16; 1 << 19] = [0; 1 << 19];
static mut OFFSETS: [i32; 1 << 16] = [0; 1 << 16];
static mut FLUSH: [u16; 8192] = [0; 8192];
static mut KEY: [i32; 52] = [0; 52];

#[no_mangle] pub extern "C" fn slots() -> *mut u16 { &raw mut SLOTS as *mut u16 }
#[no_mangle] pub extern "C" fn offsets() -> *mut i32 { &raw mut OFFSETS as *mut i32 }
#[no_mangle] pub extern "C" fn flush() -> *mut u16 { &raw mut FLUSH as *mut u16 }
#[no_mangle] pub extern "C" fn keys() -> *mut i32 { &raw mut KEY as *mut i32 }

#[inline(always)]
unsafe fn eval(c: &[u8; 7]) -> u16 {
    let key = &raw const KEY as *const i32;
    let (mut k, mut s) = (0i32, 0x3333i32);
    for &x in c { k += *key.add(x as usize); s += 1 << ((x & 3) * 4); }
    let hit = (s & 0x8888) as u32;
    if hit != 0 {
        let suit = ((31 - hit.leading_zeros()) >> 2) as u8;
        let mut m = 0usize;
        for &x in c { if x & 3 == suit { m |= 1 << (x >> 2); } }
        return *(&raw const FLUSH as *const u16).add(m);
    }
    let o = *(&raw const OFFSETS as *const i32).add((k >> 9) as usize);
    *(&raw const SLOTS as *const u16).add((o + (k & 511)) as usize)
}

struct Rng(u32, u32, u32, u32);
impl Rng {
    #[inline(always)]
    fn next(&mut self) -> u32 {
        let t = self.0.wrapping_add(self.1).wrapping_add(self.3);
        self.3 = self.3.wrapping_add(1);
        self.0 = self.1 ^ (self.1 >> 9);
        self.1 = self.2.wrapping_add(self.2 << 3);
        self.2 = self.2.rotate_left(21).wrapping_add(t);
        t
    }
}

/// Monte Carlo preflop contra `players` rivales aleatorios. Devuelve equity en millonésimas.
#[no_mangle]
pub unsafe extern "C" fn monte_carlo(h0: u8, h1: u8, players: usize, n: u32) -> u32 {
    let mut r = Rng(0x9e3779b9, 0x243f6a88, 0xb7e15162, 7);
    let base = 1u64 << h0 | 1u64 << h1;
    let mut sum = 0f64;
    for _ in 0..n {
        let mut used = base;
        let mut c = [0u8; 21];
        for slot in c.iter_mut().take(5 + players * 2) {
            loop {
                let x = ((r.next() as u64 * 52) >> 32) as u8;
                if used >> x & 1 == 0 { used |= 1 << x; *slot = x; break; }
            }
        }
        let h = eval(&[h0, h1, c[0], c[1], c[2], c[3], c[4]]);
        let (mut eq, mut lost) = (1, false);
        for p in 0..players {
            let v = eval(&[c[5 + p * 2], c[6 + p * 2], c[0], c[1], c[2], c[3], c[4]]);
            if v > h { lost = true; break; }
            if v == h { eq += 1; }
        }
        if !lost { sum += 1.0 / eq as f64; }
    }
    (sum / n as f64 * 1e6) as u32
}

/// Enumeración exacta en el flop contra cualquier mano.
#[no_mangle]
pub unsafe extern "C" fn exact_flop(h0: u8, h1: u8, b0: u8, b1: u8, b2: u8) -> u32 {
    let used = 1u64 << h0 | 1u64 << h1 | 1u64 << b0 | 1u64 << b1 | 1u64 << b2;
    let mut d = [0u8; 47];
    let mut n = 0;
    for c in 0..52u8 { if used >> c & 1 == 0 { d[n] = c; n += 1; } }
    let (mut score, mut total) = (0u64, 0u64);
    for i in 1..47 { for j in 0..i {
        let h = eval(&[h0, h1, b0, b1, b2, d[i], d[j]]);
        for a in 1..47 { if a == i || a == j { continue; } for b in 0..a {
            if b == i || b == j { continue; }
            let v = eval(&[d[a], d[b], b0, b1, b2, d[i], d[j]]);
            total += 2;
            score += if h > v { 2 } else if h == v { 1 } else { 0 };
        } }
    } }
    (score as f64 / total as f64 * 1e6) as u32
}
