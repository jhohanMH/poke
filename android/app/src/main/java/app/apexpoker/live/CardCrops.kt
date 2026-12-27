package app.apexpoker.live

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.media.Image
import android.util.Base64
import org.json.JSONArray
import java.nio.ByteBuffer
import java.util.zip.Deflater
import kotlin.math.roundToInt

/** Un único hilo reutiliza los búferes. Nunca se materializa un bitmap de la pantalla. */
internal class CardCrops(json: String, width: Int, height: Int) {
    private val regions: List<Rect>
    private val tiles: List<Bitmap>
    init {
        val array = JSONArray(json)
        // 38 zonas originales, globo, ciegas, acciones y dos asientos alternativos.
        require(array.length() == 47)
        tiles = List(array.length()) { i ->
            val z = array.getJSONObject(i)
            val w = z.getInt("w")
            val h = z.getInt("h")
            require(w in 1..540 && h in 1..176)
            Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        }
        regions = List(array.length()) { i ->
            val z = array.getJSONObject(i)
            val x = z.getDouble("x")
            val y = z.getDouble("y")
            val dx = z.getDouble("width")
            val dy = z.getDouble("height")
            require(dx in 0.01..0.6 && dy in 0.01..0.2 && x >= 0 && y >= 0 && x+dx <= 1 && y+dy <= 1)
            Rect((x*width).roundToInt(), (y*height).roundToInt(),
                ((x+dx)*width).roundToInt(), ((y+dy)*height).roundToInt())
        }
    }

    private val raw = regions.map { Bitmap.createBitmap(it.width(), it.height(), Bitmap.Config.ARGB_8888) }
    private val canvases = tiles.map { Canvas(it) }
    private val destinations = tiles.map { Rect(0, 0, it.width, it.height) }
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val rgba = ByteBuffer.allocate(tiles.maxOf { it.byteCount })

    private val previous = raw.map { ByteArray(it.byteCount) }
    private val scratch = raw.map { ByteArray(it.byteCount) }
    private val compressed = ByteArray(rgba.capacity())

    // DEFLATE sin cabecera por tesela. Si no reduce el tráfico, enviar los bytes originales.
    private fun pack(bytes: ByteArray, size: Int, compressor: Deflater): String {
        compressor.reset()
        compressor.setInput(bytes, 0, size)
        compressor.finish()
        val length = compressor.deflate(compressed, 0, size)
        if (compressor.finished() && length < size) {
            return "\"~${Base64.encodeToString(compressed, 0, length, Base64.NO_WRAP)}\""
        }
        return "\"${Base64.encodeToString(bytes, 0, size, Base64.NO_WRAP)}\""
    }

    // Solo se reutiliza un recorte idéntico al último confirmado por el WebView.
    fun encode(image: Image, full: Boolean): String {
        val plane = image.planes[0]
        require(plane.pixelStride == 4)
        val src = plane.buffer.duplicate()
        val compressor = Deflater(Deflater.BEST_SPEED, true)
        try {
            return regions.indices.joinToString(",", "[", "]") { i ->
                val zone = regions[i]
                val pixels = scratch[i]
                val rowBytes = zone.width() * 4
                for (row in zone.top until zone.bottom) {
                    src.position(row * plane.rowStride + zone.left * 4)
                    src.get(pixels, (row - zone.top) * rowBytes, rowBytes)
                }
                if (!full && previous[i].contentEquals(pixels)) return@joinToString "null"
                pixels.copyInto(previous[i])
                val tile = tiles[i]
                if (zone.width() == tile.width && zone.height() == tile.height) {
                    return@joinToString pack(pixels, pixels.size, compressor)
                }
                raw[i].copyPixelsFromBuffer(ByteBuffer.wrap(pixels))
                tile.eraseColor(0)
                canvases[i].drawBitmap(raw[i], null, destinations[i], paint)
                rgba.clear()
                tile.copyPixelsToBuffer(rgba)
                pack(rgba.array(), tile.byteCount, compressor)
            }
        } finally {
            compressor.end()
        }
    }
}
