package me.sumitlabs.humtaal

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.os.Build
import android.util.Log
import androidx.annotation.RequiresApi
import java.nio.ByteBuffer
import org.webrtc.audio.JavaAudioDeviceModule

const val SOUND_RATE = 48_000

/**
 * What the phone itself plays: a film, a game. Never the microphone. The browser is left out, because the room's music comes
 * from there and everyone hears it already.
 *
 * WebRTC asks for sound in pieces of ten milliseconds, on a thread of its own, and waits here until a piece is there.
 */
@RequiresApi(Build.VERSION_CODES.Q)
class PhoneSound(private val without: Set<Int>) : JavaAudioDeviceModule.AudioBufferCallback {
    @Volatile private var record: AudioRecord? = null
    private var next = 0L

    /** False when Android isn't ready yet. */
    @SuppressLint("MissingPermission") // asked for before; without it Android refuses here, and the screen is shared without sound
    fun open(projection: MediaProjection): Boolean = try {
        val what = AudioPlaybackCaptureConfiguration.Builder(projection)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA).addMatchingUsage(AudioAttributes.USAGE_GAME).addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
            .apply { without.forEach(::excludeUid) }.build()
        val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_16BIT).setSampleRate(SOUND_RATE).setChannelMask(AudioFormat.CHANNEL_IN_STEREO).build()
        val r = AudioRecord.Builder().setAudioPlaybackCaptureConfig(what).setAudioFormat(format).setBufferSizeInBytes(SOUND_RATE / 5 * 4).build()
        if (r.state == AudioRecord.STATE_INITIALIZED) r.startRecording()
        if (r.recordingState == AudioRecord.RECORDSTATE_RECORDING) record = r else r.release()
        record != null
    } catch (e: RuntimeException) { Log.i("Humtaal", "sound", e); false }

    override fun onBuffer(buffer: ByteBuffer, format: Int, channels: Int, rate: Int, bytes: Int, time: Long): Long {
        buffer.clear()
        if (record?.read(buffer, buffer.capacity(), AudioRecord.READ_BLOCKING) == buffer.capacity()) { next = 0; return time }
        // Nothing to hear (yet): the piece stays silent, but it still has to take its ten milliseconds.
        val now = System.nanoTime()
        if (next < now - 100_000_000) next = now
        next += 10_000_000
        if (next > now) Thread.sleep((next - now) / 1_000_000, ((next - now) % 1_000_000).toInt())
        return time
    }

    /** First this, so that WebRTC's thread doesn't wait for sound any more. Then, once WebRTC is gone, `forget`. */
    fun stop() { runCatching { record?.stop() } }
    fun forget() { record?.release(); record = null }
}
