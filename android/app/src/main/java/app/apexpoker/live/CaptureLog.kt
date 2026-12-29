package app.apexpoker.live

import android.content.Context
import android.util.AtomicFile
import android.util.Log
import java.io.File
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter
import java.util.concurrent.Executors

/** Solo metadatos. La cola ordena las escrituras y la copia, fuera del hilo de la interfaz. */
internal object CaptureLog {
    private val io = Executors.newSingleThreadExecutor()
    private val format = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss.SSS")
    private val lines = ArrayDeque<String>()
    private var loaded = false

    fun record(context: Context, message: String) {
        recordBatch(context, listOf(message))
    }

    fun recordBatch(context: Context, messages: List<String>) {
        if (Diagnostic.active) messages.forEach { Diagnostic.event(org.json.JSONObject().put("log",it)) }
        val time = LocalDateTime.now().format(format)
        val path = File(context.noBackupFilesDir, "capture.log")
        io.execute {
            val file = AtomicFile(path)
            if (!loaded) {
                runCatching { file.openRead().bufferedReader().use { lines.addAll(it.readLines().takeLast(500)) } }
                loaded = true
            }
            for (message in messages) {
                if (lines.size >= 500) lines.removeFirst()
                lines.addLast("$time " + message.replace(Regex("[\r\n]+"), " ").take(320))
            }
            try {
                val out = file.startWrite()
                try {
                    out.write(lines.joinToString("\n", postfix = "\n").toByteArray())
                    file.finishWrite(out)
                } catch (e: Exception) {
                    file.failWrite(out)
                    throw e
                }
            } catch (e: Exception) {
                Log.e("ApexPoker", "Error al guardar el registro", e)
            }
        }
    }

    fun snapshot(done: (String) -> Unit) = io.execute { done(lines.joinToString("\n")) }
}
