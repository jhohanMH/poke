package app.apexpoker.live

import android.Manifest
import android.app.Activity
import android.app.ActivityManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.activity.result.ActivityResult
import com.getcapacitor.*
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.lang.ref.WeakReference

@CapacitorPlugin(name = "Capture")
class CapturePlugin : Plugin() {
    companion object {
        var current = WeakReference<CapturePlugin>(null)
            private set
    }

    private val main = Handler(Looper.getMainLooper())
    private var pending: PluginCall? = null
    private var resumed = false
    private var retryOnResume = false
    var attached = false
        private set
    var background = false
        private set

    private fun log(message: String) = CaptureLog.record(context, message)

    override fun load() {
        current = WeakReference(this)
        log("Arranque Android ${Build.VERSION.SDK_INT} canDrawOverlays=${Settings.canDrawOverlays(context)}")
        if (Build.VERSION.SDK_INT >= 30) {
            runCatching {
                val last = context.getSystemService(ActivityManager::class.java)
                    .getHistoricalProcessExitReasons(context.packageName, 0, 1).firstOrNull()
                if (last != null) log("Última salida de proceso: motivo=${last.reason} fecha=${last.timestamp}")
            }
        }
    }

    @PluginMethod fun shouldResume(call: PluginCall) {
        call.resolve(JSObject().put("resume", CaptureService.requested(context)))
    }

    @PluginMethod fun start(call: PluginCall) {
        main.post {
            if (pending != null) {
                call.reject("Ya hay una solicitud de permiso")
                return@post
            }
            pending = call
            retryOnResume = false
            val allowed = Settings.canDrawOverlays(context)
            log("En vivo canDrawOverlays=$allowed")
            if (Build.VERSION.SDK_INT >= 28) logPermission(Manifest.permission.FOREGROUND_SERVICE)
            if (Build.VERSION.SDK_INT >= 34) logPermission(Manifest.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION)
            try {
                when {
                    !allowed -> startActivityForResult(call, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                        Uri.parse("package:" + context.packageName)), "overlayResult")
                    CaptureService.active?.running == true -> {
                        pending = null
                        state("live")
                        call.resolve()
                    }
                    else -> requestCapture(call)
                }
            } catch (e: Exception) {
                reject(call, "No se pudieron abrir los permisos", e)
            }
        }
    }

    private fun logPermission(name: String) {
        log("$name=${context.checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED}")
    }

    private fun reject(call: PluginCall, message: String, error: Exception? = null) {
        log("$message ${error ?: ""}")
        pending = null
        attached = false
        retryOnResume = false
        CaptureService.remember(context, false)
        context.stopService(Intent(context, CaptureService::class.java))
        call.reject(message)
    }

    @ActivityCallback private fun overlayResult(call: PluginCall?, result: ActivityResult) {
        if (call == null || call !== pending) return
        // El código de resultado de Ajustes no indica si se concedió el permiso.
        main.postDelayed({
            if (call !== pending) return@postDelayed
            val allowed = Settings.canDrawOverlays(context)
            log("Resultado superposición=${result.resultCode} canDrawOverlays=$allowed")
            if (allowed) requestCapture(call)
            else reject(call, "Activa Mostrar sobre otras aplicaciones para continuar")
        }, 250L)
    }

    private fun requestCapture(call: PluginCall) {
        try {
            val manager = context.getSystemService(MediaProjectionManager::class.java)
            val intent = if (Build.VERSION.SDK_INT >= 34) {
                manager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay())
            } else manager.createScreenCaptureIntent()
            log("Solicitando proyección de pantalla")
            startActivityForResult(call, intent, "captureResult")
        } catch (e: Exception) {
            reject(call, "No se pudo solicitar la captura", e)
        }
    }

    @ActivityCallback private fun captureResult(call: PluginCall?, result: ActivityResult) {
        if (call == null || call !== pending) return
        val approved = result.resultCode == Activity.RESULT_OK && result.data != null
        log("Resultado mediaProjection=${result.resultCode} concedido=$approved canDrawOverlays=${Settings.canDrawOverlays(context)}")
        if (!approved || !Settings.canDrawOverlays(context)) {
            reject(call, "Se necesitan los permisos de captura y superposición")
            return
        }
        try {
            context.startForegroundService(Intent(context, CaptureService::class.java)
                .putExtra("grant", result.data).putExtra("zones", call.getArray("zones").toString()))
            pending = null
            call.resolve()
        } catch (e: Exception) {
            reject(call, "No se pudo iniciar el servicio", e)
        }
    }

    fun wake() {
        val webView = bridge.webView
        webView.onResume()
        webView.resumeTimers()
        webView.setKeepScreenOn(true)
    }

    fun state(value: String) {
        log("Estado=$value")
        // Un fallo de arranque deja un botón de reintento, sin encadenar diálogos.
        retryOnResume = value == "retry" && attached
        attached = value == "live"
        if (attached) wake() else bridge.webView.setKeepScreenOn(false)
        notifyListeners("state", JSObject().put("status", value))
        retryWhenVisible()
    }

    private fun retryWhenVisible() {
        if (!resumed || !retryOnResume || pending != null) return
        retryOnResume = false
        log("Reintentando con consentimiento nuevo")
        notifyListeners("state", JSObject().put("status", "restart"))
    }

    @PluginMethod fun update(call: PluginCall) {
        main.post {
            call.getString("config")?.let { log("Configuración $it") }
            if (call.hasOption("text") || call.hasOption("zones")) {
                CaptureService.active?.update(call.getString("text"), call.getArray("zones")?.toString())
            }
            call.resolve()
        }
    }

    @PluginMethod fun rejected(call: PluginCall) {
        CaptureLog.recordBatch(context, call.getString("detail").orEmpty().split('|').map { "Importe rechazado $it" })
        call.resolve()
    }

    @PluginMethod fun diagnostic(call: PluginCall) {
        main.post {
            try {
                when (call.getString("op")) {
                    "start" -> {
                        check(attached && resumed) { "Abre En vivo primero" }
                        Diagnostic.start(context)
                        log("Diagnóstico activo")
                    }
                    "stop" -> Diagnostic.stop()
                    "delete" -> {
                        check(!Diagnostic.active)
                        files(call,null)
                        return@post
                    }
                    "export" -> {
                        check(!Diagnostic.active)
                        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "application/zip"
                            putExtra(Intent.EXTRA_TITLE,"ApexPoker-${System.currentTimeMillis()}.zip")
                        }
                        startActivityForResult(call,intent,"exportResult")
                        return@post
                    }
                }
                if (call.getString("op") in listOf("start","stop")) CaptureService.active?.visibilityChanged()
                call.resolve(JSObject().put("active",Diagnostic.active).put("error",Diagnostic.error))
            } catch (e: Exception) { call.reject(e.message ?: "Error de diagnóstico") }
        }
    }

    private fun files(call: PluginCall, uri: Uri?) {
        Diagnostic.files(context,uri) { error ->
            if (error == null) call.resolve() else call.reject(error)
        }
    }

    @ActivityCallback private fun exportResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null) call.reject("Exportación cancelada")
        else files(call,uri)
    }

    @PluginMethod fun observation(call: PluginCall) {
        Diagnostic.event(call.data)
        call.resolve()
    }

    @PluginMethod fun copyLog(call: PluginCall) {
        log("Copiar registro")
        CaptureLog.snapshot { text ->
            main.post {
                try {
                    context.getSystemService(ClipboardManager::class.java)
                        .setPrimaryClip(ClipData.newPlainText("ApexPoker", text))
                    call.resolve()
                } catch (e: Exception) {
                    log("Error de portapapeles: $e")
                    call.reject("No se pudo copiar el registro")
                }
            }
        }
    }

    @PluginMethod fun stop(call: PluginCall) {
        main.post {
            pending = null
            retryOnResume = false
            CaptureService.remember(context, false)
            val service = CaptureService.active
            if (service != null) service.finishCapture("Detener desde En vivo")
            else {
                context.stopService(Intent(context, CaptureService::class.java))
                state("stopped")
            }
            call.resolve()
        }
    }

    override fun handleOnPause() { resumed = false }

    override fun handleOnResume() {
        resumed = true
        if (attached) CaptureService.active?.checkOverlay()
        retryWhenVisible()
    }

    override fun handleOnStop() {
        background = true
        if (attached) {
            log("Segundo plano, reactivando WebView")
            wake()
        }
        CaptureService.active?.visibilityChanged()
    }

    override fun handleOnStart() {
        background = false
        if (attached) log("Interfaz visible")
        CaptureService.active?.visibilityChanged()
    }

    override fun handleOnDestroy() {
        log("Actividad destruida")
        main.removeCallbacksAndMessages(null)
        attached = false
        if (current.get() === this) current.clear()
    }
}
