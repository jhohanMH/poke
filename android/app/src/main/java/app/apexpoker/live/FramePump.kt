package app.apexpoker.live

import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.os.SystemClock
import android.webkit.WebView

/**
 * El hilo principal es dueño del reloj, la pantalla virtual y el WebView. El hilo de
 * recortes posee los Image hasta cerrarlos. No se encola otro lote mientras se evalúa JS.
 */
internal class FramePump(
    private val service: CaptureService,
    private val density: Int,
    private var zones: String
) {
    private val main = Handler(Looper.getMainLooper())
    private val thread = HandlerThread("ApexPoker crops").apply { start() }
    private val worker = Handler(thread.looper)
    private var display: VirtualDisplay? = null
    private var source: ImageReader? = null
    private lateinit var crops: CardCrops
    private var busy = false
    private var evaluating: WebView? = null
    private var sentAt = 0L
    private var lastImage = 0L
    private var lastWake = 0L
    private var lastReport = 0L
    private var received = 0L
    private var delivered = 0L
    private var closed = false
    private var failure = ""
    private var fullFrame = true
    private var lastDelivered = 0L
    private var cropMs = 0L
    private var webMs = 0L
    private var payload = 0

    // Si el lote tarda más de 125 ms, reanudar al confirmarlo en lugar de perder otro periodo.
    private fun finish() {
        busy = false
        if (closed) return
        main.removeCallbacks(tick)
        main.postDelayed(tick, (125L - (SystemClock.elapsedRealtime() - sentAt)).coerceAtLeast(0L))
    }

    private fun log(message: String) = CaptureLog.record(service, message)

    fun start(session: MediaProjection, width: Int, height: Int) {
        replaceReader(width, height)
        display = requireNotNull(session.createVirtualDisplay("Cards", width, height, density,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, source!!.surface, null, main))
        main.post(tick)
    }

    fun resize(width: Int, height: Int) {
        if (closed || width < 100 || height < 100) return
        if (source?.width == width && source?.height == height) return
        replaceReader(width, height)
    }

    // Android 14+ admite una sola createVirtualDisplay por consentimiento. Se cambia la superficie.
    private fun replaceReader(w: Int, h: Int) {
        val next = CardCrops(zones, w, h)
        val old = source
        val reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
        try {
            display?.let {
                it.resize(w, h, density)
                it.surface = reader.surface
            }
        } catch (e: Exception) {
            reader.close()
            throw e
        }
        source = reader
        fullFrame = true
        crops = next
        if (old != null) worker.post { old.close() }
        lastImage = SystemClock.elapsedRealtime()
        log("ImageReader ${w}x$h RGBA_8888 densidad=$density zonas=69")
    }

    fun configure(json: String) {
        if (json == zones) return
        val reader = source ?: return
        fullFrame = true
        crops = CardCrops(json, reader.width, reader.height)
        zones = json
        log("Zonas actualizadas")
    }

    private fun status(reason: String) {
        if (reason == failure) return
        failure = reason
        log(reason.ifEmpty { "Entrega recuperada" })
        service.frameStatus(reason.isNotEmpty())
    }

    private val tick: Runnable = object : Runnable {
        override fun run() {
            if (closed) return
            main.postDelayed(this, 125L)
            val now = SystemClock.elapsedRealtime()
            val plugin = CapturePlugin.current.get()
            if (now - lastReport >= 5000) {
                val fps = (delivered - lastDelivered) * 1000.0 / (now - lastReport)
                lastReport = now
                lastDelivered = delivered
                log("Fotogramas=$received JS=$delivered enVuelo=$busy segundoPlano=${plugin?.background} fps=${"%.2f".format(fps)} recorteMs=$cropMs webMs=$webMs bytes=$payload")
                if (!service.checkOverlay()) return
            }
            // No leer la propia interfaz al volver a corregir cartas.
            if (plugin == null || !plugin.attached) {
                status("Esperando WebView")
                return
            }
            if (!plugin.background) {
                lastImage = now
                fullFrame = true
                return
            }
            if (busy) {
                if (evaluating != null && evaluating !== plugin.getBridge().webView) {
                    evaluating = null
                    fullFrame = true
                    busy = false
                } else if (now - sentAt > 1800 && now - lastWake > 1800) {
                    lastWake = now
                    status("WebView sin respuesta, reactivando")
                    plugin.wake()
                }
                return
            }
            val input = source ?: return
            if (now - lastImage > 5000) {
                lastImage = now
                status("Sin fotogramas, reconectando superficie")
                try {
                    replaceReader(input.width, input.height)
                } catch (e: Exception) {
                    service.recover("Superficie: $e")
                }
                return
            }
            val regions = crops
            val full = fullFrame
            fullFrame = true
            busy = true
            sentAt = now
            worker.post {
                try {
                    val id = SystemClock.elapsedRealtime()
                    val data = input.acquireLatestImage()?.use {
                        Diagnostic.frame(it,id)
                        regions.encode(it, full)
                    }
                    main.post {
                        if (closed || regions !== crops || data == null ||
                            !plugin.background || !plugin.attached) {
                            finish()
                        } else {
                            lastImage = SystemClock.elapsedRealtime()
                            received++
                            send(plugin, data, regions,id)
                        }
                    }
                } catch (e: Exception) {
                    main.post {
                        finish()
                        if (!closed && input === source) status("Error de recorte: $e")
                    }
                }
            }
        }
    }

    private fun send(plugin: CapturePlugin, data: String, regions: CardCrops,id: Long) {
        val webView = plugin.getBridge().webView
        if (webView.url?.startsWith("https://localhost/") != true) {
            finish()
            status("Esperando página local")
            return
        }
        val dispatch = SystemClock.elapsedRealtime()
        cropMs = dispatch - sentAt
        payload = data.length
        evaluating = webView
        try {
            webView.evaluateJavascript("window.__apexFrame($data,$id,${Diagnostic.active})") { result ->
                webMs = SystemClock.elapsedRealtime() - dispatch
                if (closed || evaluating !== webView) return@evaluateJavascript
                evaluating = null
                finish()
                if (result == "true") {
                    fullFrame = regions !== crops || !plugin.background
                    delivered++
                    if (delivered == 1L) log("Primer fotograma procesado: 69 recortes")
                    status("")
                    service.frameReady()
                } else {
                    status(if (result == "false") "Error del lector web" else "Receptor web no disponible")
                }
            }
        } catch (e: Exception) {
            evaluating = null
            finish()
            status("Error de WebView: ${e.javaClass.simpleName}")
        }
    }

    fun close() {
        closed = true
        main.removeCallbacksAndMessages(null)
        display?.release()
        val reader = source
        worker.post { reader?.close() }
        thread.quitSafely()
        log("Bucle cerrado fotogramas=$received JS=$delivered")
    }
}
