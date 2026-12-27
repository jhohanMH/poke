package app.apexpoker.live

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.media.Image
import android.util.Base64
import org.json.JSONArray
import java.nio.ByteBuffer
import kotlin.math.roundToInt

/** Un único hilo reutiliza los búferes. Nunca se materializa un bitmap de la pantalla. */
internal class CardCrops(json: String, width: Int, height: Int) {
    private val regions: List<Rect>
    init {
        val array = JSONArray(json)
        require(array.length() == 7)
        regions = List(7) { i ->
            val z = array.getJSONObject(i)
            val x = z.getDouble("x")
            val y = z.getDouble("y")
            val dx = z.getDouble("width")
            val dy = z.getDouble("height")
            require(dx in 0.01..0.25 && dy in 0.01..0.2 && x >= 0 && y >= 0 && x+dx <= 1 && y+dy <= 1)
            Rect((x*width).roundToInt(), (y*height).roundToInt(),
                ((x+dx)*width).roundToInt(), ((y+dy)*height).roundToInt())
        }
    }

    private val raw = regions.map { Bitmap.createBitmap(it.width(), it.height(), Bitmap.Config.ARGB_8888) }
    private val pixels = ByteBuffer.allocate(raw.maxOf { it.byteCount })
    private val tile = Bitmap.createBitmap(128, 176, Bitmap.Config.ARGB_8888)
    private val canvas = Canvas(tile)
    private val destination = Rect(0, 0, tile.width, tile.height)
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val rgba = ByteBuffer.allocate(tile.byteCount)

    fun encode(image: Image): String {
        val plane = image.planes[0]
        require(plane.pixelStride == 4)
        val src = plane.buffer.duplicate()
        // Base64 sin saltos de línea solo contiene caracteres seguros dentro de estas comillas.
        return regions.indices.joinToString(",", "[", "]") { i ->
            val zone = regions[i]
            pixels.clear()
            for (row in zone.top until zone.bottom) {
                val offset = row * plane.rowStride + zone.left * 4
                src.limit(offset + zone.width() * 4)
                src.position(offset)
                pixels.put(src)
            }
            pixels.flip()
            raw[i].copyPixelsFromBuffer(pixels)
            tile.eraseColor(0)
            canvas.drawBitmap(raw[i], null, destination, paint)
            rgba.clear()
            tile.copyPixelsToBuffer(rgba)
            "\"${Base64.encodeToString(rgba.array(), Base64.NO_WRAP)}\""
        }
    }
}
