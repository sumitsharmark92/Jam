package me.sumitlabs.humtaal

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import kotlin.math.PI
import kotlin.math.sin
import org.webrtc.PretendChip

/** Only in the build for tests: "some other app", all in one colour, playing one tone on the left and a higher one on the right. So the test knows what friends should see and hear. */
class StageActivity : Activity() {
    private var tone: AudioTrack? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        play(intent)
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); play(intent) }
    override fun onDestroy() { tone?.release(); super.onDestroy() }

    private fun play(intent: Intent) {
        intent.getStringExtra("chip")?.let { chip -> Caster.deaf = chip == "deaf"; Packer.trying = chip; Packer.withChip = { if (chip == "none") org.webrtc.DefaultVideoEncoderFactory(it, true, false) else PretendChip(it, delivers = chip != "broken", direct = chip != "copies") } }
        setContentView(if (intent.getBooleanExtra("film", false)) Film(this) else View(this))
        findViewById<View>(android.R.id.content).setBackgroundColor(Color.parseColor(intent.getStringExtra("colour") ?: "#000000"))
        val hz = intent.getIntExtra("tone", 0)
        if (hz == 0) return
        tone?.release()
        val second = ShortArray(48_000 * 2) { (12_000 * sin(2 * PI * (if (it % 2 == 0) hz else hz * 3 / 2) * (it / 2) / 48_000)).toInt().toShort() } // whole waves, so it can go round and round
        tone = AudioTrack.Builder().setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).build())
            .setAudioFormat(AudioFormat.Builder().setSampleRate(48_000).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build())
            .setTransferMode(AudioTrack.MODE_STATIC).setBufferSizeInBytes(second.size * 2).build().apply { write(second, 0, second.size); setLoopPoints(0, 48_000, -1); play() }
    }
}

/** Twenty-five pictures a second, and no two after each other are alike: each has its number on it, as eight fields in black or white (next to each other only one field changes). */
private class Film(context: Context) : View(context) {
    private val paint = Paint()
    private var drawn = 0
    override fun onDraw(canvas: Canvas) {
        val number = (SystemClock.uptimeMillis() / 40).toInt() and 255
        if (++drawn % 25 == 0) android.util.Log.i("Humtaal", "DRAWN $drawn ${System.nanoTime() / 1_000_000 % 1_000_000}") // TEMPORARY
        canvas.drawColor(Color.HSVToColor(floatArrayOf(number * 360 / 256f, .6f, .7f)))
        for (i in 0 until 8) {
            paint.color = if ((number xor (number shr 1)) shr i and 1 == 1) Color.WHITE else Color.BLACK
            canvas.drawRect(width * i / 8f, height * .4f, width * (i + 1) / 8f, height * .6f, paint)
        }
        postInvalidateOnAnimation()
    }
}
