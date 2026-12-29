package app.apexpoker.live

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Rect
import android.media.*
import android.net.Uri
import android.os.SystemClock
import android.view.Surface
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

// Una copia como máximo. El hilo de vídeo nunca retiene un Image del lector.
internal object Diagnostic {
    private val io = Executors.newSingleThreadExecutor()
    private val busy = AtomicBoolean()
    @Volatile private var folder: File? = null
    val active get() = folder != null
    @Volatile var error = ""
        private set
    private var bitmap: Bitmap? = null
    private var video: Segment? = null
    private var part = 0
    private fun root(c: Context) = File(c.noBackupFilesDir,"sessions")
    private fun events(dir: File) = File(dir,"events.jsonl")
    private const val reserve = 1_073_741_824L

    @Synchronized fun start(c: Context) {
        check(!active && c.noBackupFilesDir.usableSpace > reserve)
        val dir = File(root(c),System.currentTimeMillis().toString())
        check(dir.mkdirs())
        error = ""
        val info = JSONObject().put("session",dir.name).put("version",c.packageManager.getPackageInfo(c.packageName,0).versionName)
            .put("elapsedMs",SystemClock.elapsedRealtime()).put("utcMs",System.currentTimeMillis())
            .put("fps",8).put("audio",false).put("schema",1)
        File(dir,"manifest.json").writeText(info.toString())
        File(dir,"hands.csv").writeText("hand,turn,frame,elapsedMs,call,stack,pot,position,action,reason,paid\n")
        io.execute { part = 0 }
        folder = dir
    }

    @Synchronized fun stop() {
        val dir = folder ?: return
        folder = null
        val oldBitmap = bitmap
        bitmap = null
        io.execute {
            runCatching { video?.close() }.onFailure { error = it.toString() }
            video = null
            oldBitmap?.recycle()
            runCatching { events(dir).appendText(JSONObject().put("end",SystemClock.elapsedRealtime()).put("error",error).toString()+"\n") }
        }
    }

    @Synchronized private fun fail(dir: File, e: Throwable) {
        if (folder != dir) return
        error = e.toString()
        android.util.Log.e("ApexPoker","Diagnóstico detenido",e)
        stop()
    }

    @Synchronized fun event(data: JSONObject) {
        val dir = folder ?: return
        val now = SystemClock.elapsedRealtime()
        io.execute {
            try {
                data.put("elapsedMs",now)
                events(dir).appendText(data.toString()+"\n")
                if (data.optBoolean("summary")) {
                    val keys = listOf("hand","turn","frame","elapsedMs","call","stack","pot","position","action","reason","paid")
                    File(dir,"hands.csv").appendText(keys.joinToString(",") { "\"" + data.optString(it).replace("\"","\"\"") + "\"" }+"\n")
                }
            } catch (e: Exception) { fail(dir,e) }
        }
    }

    @Synchronized fun frame(image: Image, id: Long) {
        val dir = folder ?: return
        if (!busy.compareAndSet(false,true)) {
            event(JSONObject().put("skipped",id))
            return
        }
        try {
            val w = image.width
            val h = image.height
            val p = image.planes[0]
            val stride = p.rowStride / 4
            val src = p.buffer.duplicate()
            val padded = src.remaining() >= stride*h*4
            val width = if (padded) stride else w
            val b = bitmap?.takeIf { it.width == width && it.height == h } ?:
                Bitmap.createBitmap(width,h,Bitmap.Config.ARGB_8888).also { bitmap = it }
            if (padded) b.copyPixelsFromBuffer(src)
            else {
                val buf = java.nio.ByteBuffer.allocateDirect(w*h*4)
                for (y in 0 until h) {
                    src.limit(y*p.rowStride+w*4).position(y*p.rowStride)
                    buf.put(src)
                }
                buf.flip()
                b.copyPixelsFromBuffer(buf)
            }
            io.execute {
                try {
                    check(dir.usableSpace > reserve) { "Espacio libre inferior a 1 GiB" }
                    val old = video
                    if (old == null || id-old.start >= 120000 || old.w != w || old.h != h) {
                        old?.close()
                        val file = File(dir,"video-${++part}.mp4")
                        video = Segment(file,w,h,id).also { video = it; it.open() }
                    }
                    video!!.write(b,id)
                } catch (e: Exception) { fail(dir,e) }
                finally { busy.set(false) }
            }
        } catch (e: Exception) { busy.set(false); fail(dir,e) }
    }

    // Un subtítulo solo para una imagen codificada con observación del mismo id.
    private fun subtitles(dir: File, zip: ZipOutputStream) {
        val frames = File(dir,"frames.csv")
        if (!frames.exists() || !events(dir).exists()) return
        fun time(t: Long) = String.format(java.util.Locale.ROOT,"%02d:%02d:%02d,%03d",
            t/3600000,t/60000%60,t/1000%60,t%1000)
        events(dir).bufferedReader().use { input ->
            fun next(): JSONObject? {
                while (true) {
                    val line = input.readLine() ?: return null
                    val obj = runCatching { JSONObject(line) }.getOrNull()
                    if (obj != null && obj.has("frame")) return obj
                }
            }
            var obs = next()
            var current = ""
            var n = 0
            frames.useLines { lines ->
                for (line in lines) {
                    val row = line.split(',')
                    if (row.size != 5) continue
                    val id = row[0].toLongOrNull() ?: continue
                    val ms = (row[2].toLongOrNull() ?: continue)/1000
                    while ((obs?.optLong("frame") ?: Long.MAX_VALUE) < id) obs = next()
                    val event = obs ?: break
                    if (event.optLong("frame") != id) continue
                    if (current != row[1]) {
                        if (current.isNotEmpty()) zip.closeEntry()
                        current = row[1]
                        zip.putNextEntry(ZipEntry(dir.name+"/"+current.substringBeforeLast('.')+".srt"))
                        n = 0
                    }
                    val label = listOf(event.optString("action"),event.optString("reason"))
                        .filter { it.isNotBlank() }.joinToString(" · ")
                    val cue = "${++n}\n${time(ms)} --> ${time(ms+124)}\n$id  $label\n\n"
                    zip.write(cue.toByteArray())
                }
            }
            if (current.isNotEmpty()) zip.closeEntry()
        }
    }

    fun files(c: Context, uri: Uri?, done: (String?)->Unit) {
        io.execute {
            try {
                val dirs = root(c).listFiles()?.filter { it.isDirectory && it != folder }.orEmpty()
                check(dirs.isNotEmpty()) { "Sin sesiones cerradas" }
                if (uri == null) dirs.forEach { check(it.deleteRecursively()) }
                else ZipOutputStream(requireNotNull(c.contentResolver.openOutputStream(uri)).buffered()).use { zip ->
                    zip.setLevel(0)
                    for (dir in dirs) subtitles(dir,zip)
                    for (dir in dirs) for (f in dir.listFiles().orEmpty()) {
                        zip.putNextEntry(ZipEntry(dir.name+"/"+f.name))
                        f.inputStream().use { it.copyTo(zip,65536) }
                        zip.closeEntry()
                    }
                }
                done(null)
            } catch (e: Exception) { done(e.message ?: "Error de archivo") }
        }
    }
}

private class Segment(val file: File,val w: Int,val h: Int,val start: Long) {
    private val codec = MediaCodec.createEncoderByType("video/avc")
    private var surface: Surface? = null
    private var mux: MediaMuxer? = null
    private var track = -1
    private val info = MediaCodec.BufferInfo()
    private val ids = ArrayDeque<Long>()
    private var running = false
    fun open() {
        val format = MediaFormat.createVideoFormat("video/avc",w,h).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT,MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE,3000000)
            setInteger(MediaFormat.KEY_FRAME_RATE,8)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL,2)
        }
        codec.configure(format,null,null,MediaCodec.CONFIGURE_FLAG_ENCODE)
        surface = codec.createInputSurface()
        mux = MediaMuxer(file.path,MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        codec.start()
        running = true
    }
    fun write(b: Bitmap,id: Long) {
        drain(false)
        val s = requireNotNull(surface)
        val canvas = s.lockHardwareCanvas()
        try { canvas.drawBitmap(b,Rect(0,0,w,h),Rect(0,0,w,h),null) }
        finally { s.unlockCanvasAndPost(canvas) }
        ids.addLast(id)
        check(ids.size < 24) { "Codificador sin respuesta" }
        drain(false)
    }
    private fun drain(end: Boolean) {
        val deadline = SystemClock.elapsedRealtime()+2000
        while (true) {
            val i = codec.dequeueOutputBuffer(info,if (end) 20000L else 0L)
            if (i == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                track = mux!!.addTrack(codec.outputFormat)
                mux!!.start()
            } else if (i >= 0) {
                if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                    val id = ids.removeFirst()
                    info.presentationTimeUs = (id-start)*1000
                    mux!!.writeSampleData(track,requireNotNull(codec.getOutputBuffer(i)),info)
                    File(file.parentFile,"frames.csv").appendText("$id,${file.name},${info.presentationTimeUs},$w,$h\n")
                }
                codec.releaseOutputBuffer(i,false)
                if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
            } else if (!end) return
            check(SystemClock.elapsedRealtime()<deadline)
        }
    }
    fun close() {
        try {
            if (running) { codec.signalEndOfInputStream(); drain(true); check(ids.isEmpty()) }
        } finally {
            runCatching { codec.stop() }
            codec.release()
            surface?.release()
            try { if (track >= 0) mux?.stop() } finally { mux?.release() }
        }
    }
}
