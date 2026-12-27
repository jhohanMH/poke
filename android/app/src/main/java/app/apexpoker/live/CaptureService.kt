package app.apexpoker.live

import android.app.*
import android.content.Intent
import android.graphics.*
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.*
import android.os.*
import android.provider.Settings
import android.util.Base64
import android.util.DisplayMetrics
import android.view.*
import android.widget.TextView
import com.getcapacitor.JSObject
import org.json.JSONArray
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.roundToInt

class CaptureService : Service() {
    companion object { @Volatile var active: CaptureService? = null }
    private val windows by lazy { getSystemService(WindowManager::class.java) }
    private val worker = HandlerThread("Card crops")
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var label: TextView? = null
    private val flight = AtomicReference<String?>(null)
    private var last = -125L
    @Volatile private var zones = emptyList<Rect>()
    private val metrics = DisplayMetrics()
    private val callback = object : MediaProjection.Callback() {
        override fun onStop() = stopSelf()
        override fun onCapturedContentResize(width: Int, height: Int) {
            if (width != metrics.widthPixels || height != metrics.heightPixels) stopSelf()
        }
    }

    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            val notifications = getSystemService(NotificationManager::class.java)
            notifications.createNotificationChannel(NotificationChannel("live", "En vivo", NotificationManager.IMPORTANCE_LOW))
            val stop = PendingIntent.getService(this, 0, Intent(this, javaClass).setAction("stop"), PendingIntent.FLAG_IMMUTABLE)
            if (intent?.action == "stop" || active != null) {
                stopSelf()
                return START_NOT_STICKY
            }
            startForeground(7, Notification.Builder(this, "live")
                .setSmallIcon(android.R.drawable.ic_menu_camera).setContentTitle("ApexPoker · Captura activa")
                .addAction(Notification.Action.Builder(null, "Detener", stop).build()).setOngoing(true).build())
            active = this
            windows.defaultDisplay.getRealMetrics(metrics)
            val w = metrics.widthPixels
            val h = metrics.heightPixels
            label = TextView(this).apply {
                textSize = 80f
                gravity = Gravity.CENTER
                setTextColor(Color.WHITE)
                setBackgroundColor(0xBB101820.toInt())
                visibility = View.GONE
            }
            val params = WindowManager.LayoutParams(w, h / 5, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
                PixelFormat.TRANSLUCENT).apply {
                gravity = Gravity.TOP
                y = h * 2 / 3
                alpha = 0.79f
            }
            windows.addView(label, params)
            update("", requireNotNull(intent?.getStringExtra("zones")))
            val grant = requireNotNull(intent?.getParcelableExtra<Intent>("grant"))
            val session = requireNotNull(getSystemService(MediaProjectionManager::class.java)
                .getMediaProjection(Activity.RESULT_OK, grant))
            projection = session
            session.registerCallback(callback, Handler(mainLooper))
            worker.start()
            val source = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
            reader = source
            source.setOnImageAvailableListener({ input ->
                try { input.acquireLatestImage()?.use { capture(it) } }
                catch (e: Exception) { stopSelf() }
            }, Handler(worker.looper))
            display = requireNotNull(session.createVirtualDisplay("Cards", w, h, metrics.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, source.surface, null, null))
        } catch (e: Exception) { stopSelf() }
        return START_NOT_STICKY
    }

    fun update(text: String?, json: String?) {
        if (!Settings.canDrawOverlays(this)) return stopSelf()
        if (json != null) {
            try {
                val array = JSONArray(json)
                require(array.length() == 7)
                zones = List(7) { i ->
                    val z = array.getJSONObject(i)
                    val w = metrics.widthPixels
                    val h = metrics.heightPixels
                    val x = z.getDouble("x")
                    val y = z.getDouble("y")
                    val dx = z.getDouble("width")
                    val dy = z.getDouble("height")
                    require(dx in 0.01..0.25 && dy in 0.01..0.2 && x >= 0 && y >= 0 && x+dx <= 1 && y+dy <= 1)
                    Rect((x*w).roundToInt(), (y*h).roundToInt(), ((x+dx)*w).roundToInt(), ((y+dy)*h).roundToInt())
                }
            } catch (e: Exception) { return stopSelf() }
        }
        label?.let {
            if (text != null) it.text = text
            it.visibility = if (it.text.isNotEmpty() && CapturePlugin.current.get()?.background == true) View.VISIBLE else View.GONE
        }
    }

    fun ack(id: String?) {
        val token = flight.get()
        if (id == token) flight.compareAndSet(token, null)
    }

    private fun capture(image: Image) {
        val plugin = CapturePlugin.current.get() ?: return stopSelf()
        val now = SystemClock.elapsedRealtime()
        if (!plugin.background || now - last < 125) return
        if (flight.get() != null) {
            if (now - last > 5000) stopSelf()
            return
        }
        val id = now.toString()
        flight.set(id)
        last = now
        val crops = JSONArray()
        val plane = image.planes[0]
        require(plane.pixelStride == 4)
        for (zone in zones) {
            val pixels = ByteBuffer.allocate(zone.width() * zone.height() * 4)
            val src = plane.buffer.duplicate()
            for (row in zone.top until zone.bottom) {
                val offset = row * plane.rowStride + zone.left * 4
                src.limit(offset + zone.width() * 4).position(offset)
                pixels.put(src)
            }
            pixels.rewind()
            val raw = Bitmap.createBitmap(zone.width(), zone.height(), Bitmap.Config.ARGB_8888)
            raw.copyPixelsFromBuffer(pixels)
            val tile = Bitmap.createScaledBitmap(raw, 128, 176, true)
            val rgba = ByteBuffer.allocate(128 * 176 * 4)
            tile.copyPixelsToBuffer(rgba)
            crops.put(Base64.encodeToString(rgba.array(), Base64.NO_WRAP))
            if (tile !== raw) tile.recycle()
            raw.recycle()
        }
        plugin.emit("frame", JSObject().apply { put("id", id); put("crops", crops) })
    }

    override fun onDestroy() {
        active = null
        display?.release()
        reader?.close()
        worker.quitSafely()
        projection?.unregisterCallback(callback)
        projection?.stop()
        label?.let { if (it.isAttachedToWindow) windows.removeView(it) }
        CapturePlugin.current.get()?.emit("stopped")
        super.onDestroy()
    }
}
