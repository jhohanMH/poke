package app.apexpoker.live

import android.app.Activity
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.net.Uri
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
    }

    @Volatile var background = false
    private var pending = false

    @PluginMethod fun start(call: PluginCall) {
        current = WeakReference(this)
        pending = true
        if (Settings.canDrawOverlays(context)) requestCapture(call)
        else startActivityForResult(call, Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:" + context.packageName)), "overlayResult")
    }

    @ActivityCallback private fun overlayResult(call: PluginCall, result: ActivityResult) {
        if (!Settings.canDrawOverlays(context)) call.reject("Sin permiso de superposición")
        else requestCapture(call)
    }

    private fun requestCapture(call: PluginCall) {
        val manager = context.getSystemService(MediaProjectionManager::class.java)
        startActivityForResult(call, manager.createScreenCaptureIntent(), "captureResult")
    }

    @ActivityCallback private fun captureResult(call: PluginCall, result: ActivityResult) {
        if (!pending || result.resultCode != Activity.RESULT_OK || result.data == null) {
            call.reject("Captura cancelada")
            return
        }
        try {
            context.startForegroundService(Intent(context, CaptureService::class.java)
                .putExtra("grant", result.data).putExtra("zones", call.getArray("zones").toString()))
            call.resolve()
        } catch (e: Exception) { call.reject("Captura no disponible", e) }
    }

    fun emit(name: String, data: JSObject = JSObject()) = notifyListeners(name, data)

    @PluginMethod fun ack(call: PluginCall) {
        CaptureService.active?.ack(call.getString("id"))
        call.resolve()
    }

    @PluginMethod fun update(call: PluginCall) {
        activity.runOnUiThread {
            CaptureService.active?.update(call.getString("text"), call.getArray("zones")?.toString())
            call.resolve()
        }
    }

    @PluginMethod fun stop(call: PluginCall) {
        shutdown()
        call.resolve()
    }

    private fun shutdown() {
        pending = false
        context.stopService(Intent(context, CaptureService::class.java))
    }

    override fun handleOnDestroy() = shutdown()
    override fun handleOnStop() {
        background = true
        CaptureService.active?.update(null, null)
    }
    override fun handleOnStart() {
        background = false
        CaptureService.active?.update(null, null)
    }
}
