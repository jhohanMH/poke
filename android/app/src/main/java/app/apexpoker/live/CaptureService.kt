package app.apexpoker.live

import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.*
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.WindowManager

class CaptureService : Service() {
    companion object {
        var active: CaptureService? = null
            private set

        fun requested(context: Context) =
            context.getSharedPreferences("capture", MODE_PRIVATE).getBoolean("requested", false)

        fun remember(context: Context, enabled: Boolean) {
            context.getSharedPreferences("capture", MODE_PRIVATE).edit().putBoolean("requested", enabled).apply()
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private var projection: MediaProjection? = null
    private var callback: MediaProjection.Callback? = null
    private var pump: FramePump? = null
    private var bar: CaptureBar? = null
    private var message = ""
    private var firstSecond = false
    private var retrying = false
    private var hasFrame = false
    private var stopping = false
    val running get() = pump != null && !stopping
    private fun log(message: String) = CaptureLog.record(this, message)

    override fun onBind(intent: Intent?) = null

    override fun onCreate() {
        super.onCreate()
        active = this
        log("Servicio creado, canDrawOverlays=${Settings.canDrawOverlays(this)}")
    }

    private fun foreground() {
        val notifications = getSystemService(NotificationManager::class.java)
        notifications.createNotificationChannel(NotificationChannel("live", "En vivo", NotificationManager.IMPORTANCE_LOW))
        val stop = PendingIntent.getService(this, 0, Intent(this, javaClass).setAction("stop"), PendingIntent.FLAG_IMMUTABLE)
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, "live")
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle("ApexPoker · Captura activa")
            .setContentIntent(open)
            .addAction(Notification.Action.Builder(null, "Detener", stop).build())
            .setOngoing(true).build()
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(7, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        } else {
            startForeground(7, notification)
        }
        log("Primer plano mediaProjection activo")
    }

    @Suppress("DEPRECATION")
    private fun screen(): DisplayMetrics {
        val windows = getSystemService(WindowManager::class.java)
        return DisplayMetrics().apply {
            windows.defaultDisplay.getRealMetrics(this)
            if (Build.VERSION.SDK_INT >= 30) {
                val bounds = windows.maximumWindowMetrics.bounds
                widthPixels = bounds.width()
                heightPixels = bounds.height()
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop") {
            finishCapture("Detener desde notificación")
            return START_NOT_STICKY
        }
        if (intent == null) {
            // START_STICKY no restaura la autorización. No guardar ni reutilizar el token.
            if (!requested(this)) {
                stopSelf()
                return START_NOT_STICKY
            }
            recover("Reinicio del servicio tras muerte del proceso")
            return START_STICKY
        }
        if (running) return START_STICKY
        try {
            stopping = false
            main.removeCallbacksAndMessages(null)
            foreground()
            check(Settings.canDrawOverlays(this)) { "Sin permiso de superposición" }
            val grant = requireNotNull(intent.getParcelableExtra<Intent>("grant"))
            val session = requireNotNull(getSystemService(MediaProjectionManager::class.java)
                .getMediaProjection(Activity.RESULT_OK, grant))
            projection = session
            val events = object : MediaProjection.Callback() {
                override fun onStop() {
                    if (projection === session) recover("MediaProjection.onStop: permiso revocado o sesión finalizada")
                }

                override fun onCapturedContentResize(width: Int, height: Int) {
                    if (projection !== session) return
                    try {
                        log("Contenido ${width}x$height")
                        pump?.resize(width, height)
                        bar?.resize(screen().heightPixels)
                    } catch (e: Exception) {
                        recover("Cambio de tamaño: $e")
                    }
                }
            }
            callback = events
            session.registerCallback(events, main)
            val metrics = screen()
            log("Pantalla ${metrics.widthPixels}x${metrics.heightPixels} dpi=${metrics.densityDpi}")
            if (bar == null) bar = CaptureBar(this, metrics.heightPixels)
            firstSecond = true
            retrying = false
            hasFrame = false
            message = ""
            render()
            log("Barra nativa visible: leyendo…")
            main.postDelayed({ firstSecond = false; render() }, 1200L)
            val loop = FramePump(this, metrics.densityDpi, requireNotNull(intent.getStringExtra("zones")))
            pump = loop
            loop.start(session, metrics.widthPixels, metrics.heightPixels)
            remember(this, true)
            CapturePlugin.current.get()?.state("live")
        } catch (e: Exception) {
            recover("Arranque: $e")
        }
        return START_STICKY
    }

    fun update(text: String?, json: String?) {
        if (!running) return
        if (text != null && text != message) {
            message = text
            log("Mensaje de barra=$message")
        }
        if (json != null) {
            try {
                pump?.configure(json)
            } catch (e: Exception) {
                log("Error de zonas, se conservan las anteriores: $e")
            }
        }
        render()
    }

    fun checkOverlay(): Boolean {
        if (Settings.canDrawOverlays(this)) return true
        recover("canDrawOverlays=false")
        return false
    }

    fun frameReady() {
        if (!hasFrame) {
            hasFrame = true
            render()
        }
    }

    fun frameStatus(retry: Boolean) {
        retrying = retry
        if (retry) hasFrame = false
        render()
    }

    fun visibilityChanged() {
        hasFrame = false
        render()
    }

    private fun render() {
        val background = CapturePlugin.current.get()?.background != false
        val text = when {
            Diagnostic.error.isNotEmpty() -> "Grabación detenida · Revisa diagnóstico"
            projection == null -> "Reautoriza en ApexPoker"
            firstSecond -> "leyendo…"
            retrying -> "Reintentando…"
            !hasFrame || message.isBlank() -> "leyendo…"
            else -> message
        }
        // La vista propia tiene controles en el tercio inferior. Al salir se muestra siempre.
        bar?.render(if (Diagnostic.active) "● Grabando diagnóstico" else text, firstSecond || background)
    }

    private fun releaseProjection() {
        Diagnostic.stop()
        val previous = projection
        projection = null
        main.removeCallbacksAndMessages(null)
        pump?.close()
        pump = null
        if (previous != null) {
            callback?.let { previous.unregisterCallback(it) }
            previous.stop()
        }
        callback = null
        stopForeground(STOP_FOREGROUND_REMOVE)
    }

    fun recover(reason: String) {
        if (stopping || active !== this) return
        log("Recuperación: $reason")
        releaseProjection()
        firstSecond = false
        if (Settings.canDrawOverlays(this) && bar == null) {
            runCatching { bar = CaptureBar(this, screen().heightPixels) }
                .onFailure { log("Error de barra: $it") }
        }
        render()
        CapturePlugin.current.get()?.state("retry")
        // Sin autorización vigente Android no permite seguir en primer plano como mediaProjection.
        // Si el usuario vuelve más tarde el plugin conserva la solicitud de reautorización.
        main.postDelayed({ if (!running) stopSelf() }, 60000L)
    }

    fun finishCapture(reason: String) {
        log(reason)
        stopping = true
        remember(this, false)
        CapturePlugin.current.get()?.state("stopped")
        stopSelf()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        finishCapture("Tarea cerrada")
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        log("Servicio destruido, solicitado=$stopping activo=$running")
        val unexpected = running
        active = null
        releaseProjection()
        runCatching { bar?.close() }.onFailure { log("Error al retirar barra: $it") }
        bar = null
        if (unexpected) CapturePlugin.current.get()?.state("retry")
        super.onDestroy()
    }
}
