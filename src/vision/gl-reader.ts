import type { Pixels, Roi, Tile } from "./atlas";

/** Un mosaico: su tamaño y qué zona del video va a cada tesela. */
export interface Mosaic {
  width: number;
  height: number;
  parts: readonly { roi: Roi; tile: Tile }[];
}

/** Los dos mosaicos de un fotograma; el segundo, solo si se pidió. */
export interface Read {
  first: Pixels;
  second: Pixels | null;
}

/** Un fotograma ya pedido a la GPU y sin recoger. */
export interface Pending {
  buffer: WebGLBuffer;
  fence: WebGLSync;
  /** Si trae también el segundo mosaico. */
  both: boolean;
}

/** El navegador ha soltado la GPU, o no responde: lo que se le había pedido se ha perdido. */
export class GpuLost extends Error {
  constructor() {
    super("El navegador ha soltado la GPU. Vuelve a intentarlo sin salir de la app.");
  }
}

/**
 * Sin GPU no salta ningún error: los píxeles llegan a cero y se leerían como una mesa sin cartas. En una lectura buena
 * todos son opacos.
 */
export function assertRead(context: { isContextLost?: () => boolean }, { data }: Pixels) {
  if (context.isContextLost?.() || data[3] !== 255) throw new GpuLost();
}

const VERTEX = `#version 300 es
in vec4 place;
out vec2 at;
void main() {
  gl_Position = vec4(place.xy, 0.0, 1.0);
  at = place.zw;
}`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D frame;
in vec2 at;
out vec4 color;
void main() {
  color = vec4(texture(frame, at).rgb, 1.0);
}`;

/**
 * Compone los dos mosaicos con WebGL y trae los píxeles sin pararse a esperar.
 *
 * Con un lienzo normal, pedir los píxeles detiene al worker hasta que la GPU termina: en un Galaxy A56 son 90 ms
 * por fotograma, y mientras tanto ni se decodifica ni se analiza. Aquí se pide la copia, se sigue con el fotograma
 * siguiente y se recoge cuando ya está.
 */
export class GlReader {
  private readonly free: WebGLBuffer[] = [];
  private readonly size: number;

  private constructor(private readonly gl: WebGL2RenderingContext, private readonly first: Mosaic, private readonly second: Mosaic) {
    this.size = 4 * (first.width * first.height + second.width * second.height);
  }

  /** null si el navegador no ofrece WebGL 2 dentro de un worker. */
  static create(first: Mosaic, second: Mosaic): GlReader | null {
    const [width, height] = [Math.max(first.width, second.width), first.height + second.height];
    const gl = new OffscreenCanvas(1, 1).getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
    if (!gl) return null;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);

    // La fila cero del lienzo de destino es la de arriba del mosaico, así que lo leído ya sale en su orden.
    const place = ({ roi: r, tile: t }: Mosaic["parts"][number], top: number) => {
      const [x0, x1] = [t.x, t.x + t.width].map((x) => (2 * x) / width - 1);
      const [y0, y1] = [t.y, t.y + t.height].map((y) => (2 * (top + y)) / height - 1);
      const [u0, u1, v0, v1] = [r.x, r.x + r.width, r.y, r.y + r.height];
      return [x0, y0, u0, v0, x1, y0, u1, v0, x0, y1, u0, v1, x0, y1, u0, v1, x1, y0, u1, v0, x1, y1, u1, v1];
    };
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...first.parts.flatMap((p) => place(p, 0)), ...second.parts.flatMap((p) => place(p, first.height))]), gl.STATIC_DRAW);
    const attribute = gl.getAttribLocation(program, "place");
    gl.enableVertexAttribArray(attribute);
    gl.vertexAttribPointer(attribute, 4, gl.FLOAT, false, 0, 0);

    const target = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, target);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
    gl.viewport(0, 0, width, height);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const)
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    return new GlReader(gl, first, second);
  }

  /** Pide los mosaicos de un fotograma. Vuelve enseguida, y el fotograma ya se puede cerrar. */
  submit(frame: VideoFrame, both: boolean): Pending {
    const { gl, first, second } = this;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame);
    gl.drawArrays(gl.TRIANGLES, 0, 6 * (first.parts.length + (both ? second.parts.length : 0)));
    let buffer = this.free.pop();
    if (buffer) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    else {
      buffer = gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, this.size, gl.STREAM_READ);
    }
    gl.readPixels(0, 0, first.width, first.height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    if (both) gl.readPixels(0, first.height, second.width, second.height, gl.RGBA, gl.UNSIGNED_BYTE, 4 * first.width * first.height);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    if (!fence) throw new GpuLost();
    return { buffer, fence, both };
  }

  /** Espera, parando el worker, a que la GPU haya dibujado todo lo pedido. Leer un píxel es lo único que lo asegura. */
  settle() {
    this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  /** Recoge lo pedido. Si aún no está, espera sin bloquear el worker. */
  async collect(pending: Pending): Promise<Read> {
    const { gl } = this;
    for (;;) {
      const state = gl.clientWaitSync(pending.fence, 0, 0);
      if (state !== gl.TIMEOUT_EXPIRED) break;
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    return this.fetch(pending);
  }

  /** Recoge lo pedido ya mismo, aunque haya que parar el worker hasta que la GPU termine. */
  fetch({ buffer, fence, both }: Pending): Read {
    const { gl } = this;
    gl.deleteSync(fence);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    const take = ({ width, height }: Mosaic, from: number): Pixels => {
      const data = new Uint8Array(4 * width * height);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, from, data);
      return { data, width, height };
    };
    const first = take(this.first, 0);
    const second = both ? take(this.second, first.data.length) : null;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    assertRead(gl, first);
    this.free.push(buffer);
    return { first, second };
  }

  dispose() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
