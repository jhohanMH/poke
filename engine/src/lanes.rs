//! Vector corto de ancho fijo con las pocas operaciones que usa el solver. Escrito a mano porque el
//! compilador, si lo decide él, acaba leyendo la memoria a saltos.
use std::ops::{Add, AddAssign, Mul, Sub};

pub use arch::L;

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
    /// Los `L` enteros pequeños que empiezan en `x`, como números.
    #[inline(always)]
    pub fn widen(x: &[u8; L]) -> V {
        V(arch::widen(x))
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
    #[inline(always)]
    pub fn widen(x: &[u8; L]) -> R {
        unsafe { _mm512_cvtepi32_ps(_mm512_cvtepu8_epi32(_mm_loadu_si128(x.as_ptr() as *const __m128i))) }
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
    #[inline(always)]
    pub fn widen(x: &[u8; L]) -> R {
        let v = u32x4(x[0] as u32 | (x[1] as u32) << 8 | (x[2] as u32) << 16 | (x[3] as u32) << 24, 0, 0, 0);
        f32x4_convert_i32x4(u32x4_extend_low_u16x8(u16x8_extend_low_u8x16(v)))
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
    #[inline(always)]
    pub fn widen(x: &[u8; L]) -> R {
        x.map(|x| x as f32)
    }
}
