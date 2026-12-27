import type { Pixels } from "./atlas";

// Huella local del rótulo fijo (por ejemplo NLHE 1834), sin incluir
// ciegas, reloj ni jugadores. Una ocultación no constituye otra mesa.
function signature({data,width,height}: Pixels) {
  const mask = new Uint8Array(width*height);
  // Ignorar cuadros de diálogo y mensajes opacos sobre el nombre.
  let felt = 0;
  for (let i=0; i<data.length; i+=4) {
    const g = data[i+1];
    if (g > 60 && g < 195 && g > data[i]+8 && g > data[i+2]+8) felt++;
  }
  if (felt < width*height*.96) return null;
  let area = 0;
  for (let x=0; x<width; x++) {
    const bottom = ((height-1)*width+x)*4;
    const background = (data[4*x+1]+data[bottom+1])/2;
    for (let y=1; y<height-1; y++) {
      const p = y*width+x, i = p*4;
      if (data[i+1] > background+16 && data[i+1] >= data[i] && data[i+1] >= data[i+2]) {
        mask[p] = 1;
        area++;
      }
    }
  }
  return area >= 350 && area <= mask.length*.38 ? mask : null;
}

function similar(a: Uint8Array,b: Uint8Array) {
  let diff = 0, total = 0;
  for (let i=0; i<a.length; i++) {
    diff += a[i]^b[i];
    total += a[i]+b[i];
  }
  return diff < total*.18;
}

export class TableIdentity {
  private known?: Uint8Array;
  private candidate?: Uint8Array;
  private count = 0;

  changed(tile: Pixels) {
    const current = signature(tile);
    if (!current || (this.known && similar(this.known,current))) {
      this.count = 0;
      return false;
    }
    if (!this.count || !this.candidate || !similar(this.candidate,current)) {
      this.candidate = current;
      this.count = 1;
      return false;
    }
    if (++this.count < 3) return false;
    const changed = !!this.known;
    this.known = current;
    this.count = 0;
    return changed;
  }
}
