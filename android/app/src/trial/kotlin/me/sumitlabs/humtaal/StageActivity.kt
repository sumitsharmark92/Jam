package me.sumitlabs.humtaal

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Bundle
import android.util.Log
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
        setContentView(View(this))
        play(intent)
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); play(intent) }
    override fun onDestroy() { tone?.release(); super.onDestroy() }

    private fun play(intent: Intent) {
        intent.getStringExtra("chip")?.let { chip -> Packer.trying = chip; PretendChip.finish = chip == "finish"; Packer.withChip = { PretendChip(it, delivers = chip != "broken", direct = chip != "copies") } }
        if (intent.getBooleanExtra("threads", false)) { // what everyone in the video library is doing right now, for when nothing moves
            for ((thread, at) in Thread.getAllStackTraces()) if (at.any { "webrtc" in it.className }) Log.i("Humtaal", "${thread.name}: ${at.take(16).joinToString(" < ") { "${it.className.substringAfterLast('.')}.${it.methodName}:${it.lineNumber}" }}")
        }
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
