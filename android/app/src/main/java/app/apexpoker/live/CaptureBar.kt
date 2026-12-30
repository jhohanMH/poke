package app.apexpoker.live

import android.content.Context
import android.graphics.Color
import android.graphics.PixelFormat
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.TextView

/** La barra pertenece al servicio. No depende de que el WebView procese el primer lote. */
internal class CaptureBar(context: Context, screenHeight: Int) {
    private val windows = context.getSystemService(WindowManager::class.java)
    private val label = TextView(context).apply {
        gravity = Gravity.CENTER
        includeFontPadding = false
        maxLines = 1
        setAutoSizeTextTypeUniformWithConfiguration(14, 48, 1, TypedValue.COMPLEX_UNIT_SP)
        setTextColor(Color.WHITE)
        setBackgroundColor(0xF20B201B.toInt())
        text = "leyendo…"
    }
    // Franja 100..240 en el lienzo 1080×2340. Android excluye la superficie segura
    // de MediaProjection. La posible máscara negra queda fuera de todas las zonas.
    private val params = WindowManager.LayoutParams(
        WindowManager.LayoutParams.MATCH_PARENT, screenHeight * 140 / 2340,
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_SECURE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.TRANSLUCENT
    ).apply {
        gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        y = screenHeight * 100 / 2340
        alpha = 0.77f
        title = "ApexPoker En vivo"
    }

    init {
        if (android.os.Build.VERSION.SDK_INT >= 35) label.setContentSensitivity(View.CONTENT_SENSITIVITY_SENSITIVE)
        windows.addView(label, params)
        CaptureLog.record(context, "Barra FLAG_SECURE=${params.flags and WindowManager.LayoutParams.FLAG_SECURE != 0} y=${params.y} alto=${params.height}")
    }

    fun render(message: String, visible: Boolean) {
        if (label.text != message) {
            label.text = message
            if (Diagnostic.active) CaptureLog.record(label.context, "Texto grabando=${label.text}")
        }
        label.visibility = if (visible) View.VISIBLE else View.GONE
    }

    fun resize(height: Int) {
        params.height = height * 140 / 2340
        params.y = height * 100 / 2340
        windows.updateViewLayout(label, params)
    }

    fun close() = windows.removeViewImmediate(label)
}
