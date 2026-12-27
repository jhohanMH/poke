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
        setAutoSizeTextTypeUniformWithConfiguration(14, 80, 1, TypedValue.COMPLEX_UNIT_SP)
        setTextColor(Color.WHITE)
        setBackgroundColor(0xF20B201B.toInt())
        text = "leyendo…"
    }
    // En vertical, queda entre el tablero y los botones de la mesa, fuera de los recortes del perfil.
    private val params = WindowManager.LayoutParams(
        WindowManager.LayoutParams.MATCH_PARENT, screenHeight / 12,
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.TRANSLUCENT
    ).apply {
        gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        y = screenHeight * 2 / 3
        alpha = 0.77f
        title = "ApexPoker En vivo"
    }

    init { windows.addView(label, params) }

    fun render(message: String, visible: Boolean) {
        if (label.text != message) label.text = message
        label.visibility = if (visible) View.VISIBLE else View.GONE
    }

    fun resize(height: Int) {
        params.height = height / 12
        params.y = height * 2 / 3
        windows.updateViewLayout(label, params)
    }

    fun close() = windows.removeViewImmediate(label)
}
