//! Vector corto de ancho fijo con las pocas operaciones que usa el solver. Escrito a mano porque el
//! compilador, si lo decide él, acaba leyendo la memoria a saltos.
use std::ops::{Add, AddAssign, Mul, Sub};

pub use arch::L;
/// Enteros que se multiplican de una vez en `dots`.
pub use arch::W;

#[derive(Clone, Copy)]
#[repr(transparent)]
pub struct V(arch::R);

impl V {
    pub const ZERO: V = V(arch::ZERO);

    #[inline(always)]
    pub fn splat(x: f32) -> V {
        V(arch::splat(x))
    }
    #[inline(always)]
    pub fn max(self, o: V) -> V {
        V(arch::max(self.0, o.0))
    }
    /// `self * a + b`.
    #[inline(always)]
    pub fn mul_add(self, a: V, b: V) -> V {
        V(arch::mul_add(self.0, a.0, b.0))
    }
    /// Inverso de cada suma, o cero si no hay nada que repartir; y uno justo donde no lo hay.
    #[inline(always)]
    pub fn inverse(self) -> (V, V) {
        let (a, b) = arch::inverse(self.0);
        (V(a), V(b))
    }
    pub fn from_array(x: [f32; L]) -> V {
        // SAFETY: los dos tipos son `L` números de 32 bits seguidos.
        unsafe { std::mem::transmute_copy(&x) }
    }
    pub fn to_array(self) -> [f32; L] {
        // SAFETY: igual que arriba.
        unsafe { std::mem::transmute_copy(&self) }
    }
    #[inline(always)]
    pub fn get(&self, l: usize) -> f32 {
        assert!(l < L);
        // SAFETY: `V` ocupa `L` números seguidos y `l` está dentro.
        unsafe { *(self as *const V as *const f32).add(l) }
    }
    #[inline(always)]
    pub fn set(&mut self, l: usize, x: f32) {
        assert!(l < L);
        // SAFETY: igual que en `get`.
        unsafe { *(self as *mut V as *mut f32).add(l) = x }
    }
}

/// Suma de los productos de `a` por los números de cada carril. `b` va por bloques: `W` del primer carril,
/// `W` del segundo... Con `a` por debajo de 89 y `b` de 16.384 caben hasta 1.326 parejas.
#[inline(always)]
pub fn dots(a: &[u8], b: &[i16]) -> [i32; L] {
    assert!(a.len() % W == 0 && b.len() == a.len() * L);
    // SAFETY: justo comprobado, y cada versión lee solo esos números.
    unsafe { arch::dots(a.as_ptr(), b.as_ptr(), a.len() / W) }
}

impl Add for V {
    type Output = V;
    #[inline(always)]
    fn add(self, o: V) -> V {
        V(arch::add(self.0, o.0))
    }
}
impl Sub for V {
    type Output = V;
    #[inline(always)]
    fn sub(self, o: V) -> V {
        V(arch::sub(self.0, o.0))
    }
}
impl Mul for V {
    type Output = V;
    #[inline(always)]
    fn mul(self, o: V) -> V {
        V(arch::mul(self.0, o.0))
    }
}
impl AddAssign for V {
    #[inline(always)]
    fn add_assign(&mut self, o: V) {
        *self = *self + o;
    }
}

#[cfg(all(target_arch = "x86_64", target_feature = "avx512f"))]
mod arch {
    use core::arch::x86_64::*;
    pub const L: usize = 16;
    pub type R = __m512;
    // SAFETY (todo el módulo): `avx512f` está activo al compilar.
    pub const ZERO: R = unsafe { std::mem::transmute([0f32; L]) };
    #[inline(always)]
    pub fn splat(x: f32) -> R {
        unsafe { _mm512_set1_ps(x) }
    }
    #[inline(always)]
    pub fn add(a: R, b: R) -> R {
        unsafe { _mm512_add_ps(a, b) }
    }
    #[inline(always)]
    pub fn sub(a: R, b: R) -> R {
        unsafe { _mm512_sub_ps(a, b) }
    }
    #[inline(always)]
    pub fn mul(a: R, b: R) -> R {
        unsafe { _mm512_mul_ps(a, b) }
    }
    #[inline(always)]
    pub fn mul_add(a: R, b: R, c: R) -> R {
        unsafe { _mm512_fmadd_ps(a, b, c) }
    }
    #[inline(always)]
    pub fn max(a: R, b: R) -> R {
        unsafe { _mm512_max_ps(a, b) }
    }
    #[inline(always)]
    pub fn inverse(a: R) -> (R, R) {
        unsafe {
            // Aproximación de 14 bits y un paso de Newton: el mismo valor que dividir, mucho antes.
            // Por debajo de 1e-30 no hay precisión que salvar y se trata como cero.
            let some = _mm512_cmp_ps_mask::<_CMP_GT_OQ>(a, _mm512_set1_ps(1e-30));
            let x = _mm512_maskz_rcp14_ps(some, a);
            let x = _mm512_fmadd_ps(x, _mm512_fnmadd_ps(a, x, _mm512_set1_ps(1.0)), x);
            (_mm512_maskz_mov_ps(some, x), _mm512_maskz_mov_ps(!some, _mm512_set1_ps(1.0)))
        }
    }
    pub const W: usize = 16;
    #[inline(always)]
    pub unsafe fn dots(a: *const u8, b: *const i16, blocks: usize) -> [i32; L] {
        let mut sum = [_mm256_setzero_si256(); L];
        for k in 0..blocks {
            let x = _mm256_cvtepu8_epi16(_mm_loadu_si128(a.add(k * W) as *const __m128i));
            for (l, s) in sum.iter_mut().enumerate() {
                *s = _mm256_add_epi32(*s, _mm256_madd_epi16(x, _mm256_loadu_si256(b.add((k * L + l) * W) as *const __m256i)));
            }
        }
        sum.map(|s| std::mem::transmute::<__m256i, [i32; 8]>(s).iter().sum())
    }
}

#[cfg(target_arch = "wasm32")]
mod arch {
    use core::arch::wasm32::*;
    pub const L: usize = 4;
    pub type R = v128;
    pub const ZERO: R = f32x4(0.0, 0.0, 0.0, 0.0);
    #[inline(always)]
    pub fn splat(x: f32) -> R {
        f32x4_splat(x)
    }
    #[inline(always)]
    pub fn add(a: R, b: R) -> R {
        f32x4_add(a, b)
    }
    #[inline(always)]
    pub fn sub(a: R, b: R) -> R {
        f32x4_sub(a, b)
    }
    #[inline(always)]
    pub fn mul(a: R, b: R) -> R {
        f32x4_mul(a, b)
    }
    #[inline(always)]
    pub fn mul_add(a: R, b: R, c: R) -> R {
        f32x4_add(f32x4_mul(a, b), c)
    }
    #[inline(always)]
    pub fn max(a: R, b: R) -> R {
        f32x4_pmax(b, a)
    }
    #[inline(always)]
    pub fn inverse(a: R) -> (R, R) {
        let some = f32x4_gt(a, f32x4_splat(1e-30));
        let one = f32x4_splat(1.0);
        (v128_and(f32x4_div(one, a), some), v128_andnot(one, some))
    }
    pub const W: usize = 8;
    #[inline(always)]
    pub unsafe fn dots(a: *const u8, b: *const i16, blocks: usize) -> [i32; L] {
        let mut sum = [i32x4_splat(0); L];
        for k in 0..blocks {
            let x = u16x8_load_extend_u8x8(a.add(k * W));
            for (l, s) in sum.iter_mut().enumerate() {
                *s = i32x4_add(*s, i32x4_dot_i16x8(x, v128_load(b.add((k * L + l) * W) as *const v128)));
            }
        }
        sum.map(|s| std::mem::transmute::<v128, [i32; 4]>(s).iter().sum())
    }
}

#[cfg(not(any(target_arch = "wasm32", all(target_arch = "x86_64", target_feature = "avx512f"))))]
mod arch {
    pub const L: usize = 8;
    pub type R = [f32; L];
    pub const ZERO: R = [0.0; L];
    #[inline(always)]
    fn zip(a: R, b: R, f: impl Fn(f32, f32) -> f32) -> R {
        std::array::from_fn(|i| f(a[i], b[i]))
    }
    #[inline(always)]
    pub fn splat(x: f32) -> R {
        [x; L]
    }
    #[inline(always)]
    pub fn add(a: R, b: R) -> R {
        zip(a, b, |x, y| x + y)
    }
    #[inline(always)]
    pub fn sub(a: R, b: R) -> R {
        zip(a, b, |x, y| x - y)
    }
    #[inline(always)]
    pub fn mul(a: R, b: R) -> R {
        zip(a, b, |x, y| x * y)
    }
    #[inline(always)]
    pub fn mul_add(a: R, b: R, c: R) -> R {
        add(mul(a, b), c)
    }
    #[inline(always)]
    pub fn max(a: R, b: R) -> R {
        zip(a, b, |x, y| if x > y { x } else { y })
    }
    #[inline(always)]
    pub fn inverse(a: R) -> (R, R) {
        (a.map(|x| if x > 1e-30 { 1.0 / x } else { 0.0 }), a.map(|x| if x > 1e-30 { 0.0 } else { 1.0 }))
    }
    pub const W: usize = 8;
    #[inline(always)]
    pub unsafe fn dots(a: *const u8, b: *const i16, blocks: usize) -> [i32; L] {
        let mut sum = [0; L];
        for k in 0..blocks {
            for (l, s) in sum.iter_mut().enumerate() {
                for i in 0..W {
                    *s += *a.add(k * W + i) as i32 * *b.add((k * L + l) * W + i) as i32;
                }
            }
        }
        sum
    }
}
