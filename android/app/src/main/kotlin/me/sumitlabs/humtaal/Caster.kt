package me.sumitlabs.humtaal

import android.content.Context
import android.content.Intent
import android.hardware.display.DisplayManager
import android.media.projection.MediaProjection
import android.os.Build
import android.util.Log
import android.view.Display
import android.view.Surface
import kotlin.math.max
import org.json.JSONObject
import org.webrtc.CapturerObserver
import org.webrtc.DataChannel
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnection.PeerConnectionState
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpParameters
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SoftwareVideoDecoderFactory
import org.webrtc.SurfaceTextureHelper
import org.webrtc.TextureBufferImpl
import org.webrtc.VideoFrame
import org.webrtc.audio.JavaAudioDeviceModule

/**
 * The screen, sent straight to everyone who watches. Browsers in the room ask for it, and each of them gets a connection of its
 * own. They're introduced to each other through the live server, with the same messages a laptop uses (src/features/share).
 *
 * Like everything about a share, it lives on the thread `work`.
 */
class Caster(
    private val context: Context, consent: Intent, private val sound: PhoneSound?, ways: List<Way>,
    private val work: Work, private val on: Listener,
) {
    interface Listener {
        fun say(to: String, data: JSONObject)
        fun watching(people: Int)
        /** Android ended it: the person did, in the status bar, or the phone was locked. Or it never began. */
        fun stopped()
    }

    private inner class Watcher(val id: String) : PeerConnection.Observer {
        lateinit var line: PeerConnection
        var tries = 0
        private val born = System.nanoTime()
        fun age() = (System.nanoTime() - born) / 1_000_000
        private var pictures = 0L
        private var since = born // when the last picture was packed for them
        fun packed(sum: Long) { if (sum > pictures) { pictures = sum; since = System.nanoTime() } }
        fun waits() = (System.nanoTime() - since) / 1_000_000
        private var answered = false
        private val early = ArrayList<IceCandidate>()

        fun offer() = line.createOffer(done { offer -> line.setLocalDescription(done { on.say(id, JSONObject().put("kind", "offer").put("sdp", JSONObject().put("type", "offer").put("sdp", offer!!.description))) }, offer) }, MediaConstraints())
        fun answer(sdp: String) = line.setRemoteDescription(done { answered = true; early.forEach(line::addIceCandidate); early.clear(); limit() }, SessionDescription(SessionDescription.Type.ANSWER, sdp))
        /** WebRTC answers on a thread of its own. By then this line may be gone. */
        private fun done(then: (SessionDescription?) -> Unit) = object : SdpObserver {
            override fun onCreateSuccess(sdp: SessionDescription) = soon { if (alive()) then(sdp) }
            override fun onSetSuccess() = soon { if (alive()) then(null) }
            override fun onCreateFailure(why: String?) { Log.w("Humtaal", "offer: $why") }
            override fun onSetFailure(why: String?) { Log.w("Humtaal", "description: $why") }
        }
        /** No more than everyone's share. */
        fun limit() {
            for (s in line.senders) if (s.track()?.kind() == "video") s.parameters = s.parameters.apply {
                degradationPreference = RtpParameters.DegradationPreference.BALANCED
                encodings.forEach { it.maxBitrateBps = quality.kbps * 1000; it.maxFramerate = quality.fps }
            }
        }
        fun ice(c: JSONObject) { val ice = IceCandidate(c.optString("sdpMid"), c.optInt("sdpMLineIndex"), c.optString("candidate")); if (answered) line.addIceCandidate(ice) else early += ice }
        fun alive() = watchers[id] === this
        fun connected() = line.connectionState() == PeerConnectionState.CONNECTED

        override fun onIceCandidate(c: IceCandidate) = soon { if (alive()) on.say(id, JSONObject().put("kind", "ice").put("candidate", JSONObject().put("candidate", c.sdp).put("sdpMid", c.sdpMid).put("sdpMLineIndex", c.sdpMLineIndex))) }
        override fun onConnectionChange(state: PeerConnectionState) = soon {
            if (!alive()) return@soon
            Log.i("Humtaal", "a viewer: $state")
            count()
            when (state) {
                PeerConnectionState.CONNECTED -> { tries = 0; since = System.nanoTime(); limit() }
                PeerConnectionState.DISCONNECTED -> soon(4_000) { if (alive() && !connected()) again(this) }
                PeerConnectionState.FAILED -> again(this)
                else -> {}
            }
        }
        override fun onSignalingChange(s: PeerConnection.SignalingState?) {}
        override fun onIceConnectionChange(s: PeerConnection.IceConnectionState?) {}
        override fun onIceConnectionReceivingChange(b: Boolean) {}
        override fun onIceGatheringChange(s: PeerConnection.IceGatheringState?) {}
        override fun onIceCandidatesRemoved(c: Array<out IceCandidate>?) {}
        override fun onAddStream(s: MediaStream?) {}
        override fun onRemoveStream(s: MediaStream?) {}
        override fun onDataChannel(c: DataChannel?) {}
        override fun onRenegotiationNeeded() {}
        override fun onAddTrack(r: RtpReceiver?, s: Array<out MediaStream>?) {}
    }

    private val watchers = LinkedHashMap<String, Watcher>()
    private var mobileData = false
    private var quality = Quality.whenWatchedBy(0)
    private var size = 0 to 0
    @Volatile private var over = false
    private var rounds = 0
    @Volatile private var lastFrame = 0L
    @Volatile private var last: TextureBufferImpl? = null // what the last picture was like

    init { PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context.applicationContext).createInitializationOptions()) } // before anything else of it
    private val egl = EglBase.create()
    private val packer = Packer(egl.eglBaseContext)
    private val ears: JavaAudioDeviceModule? = sound?.let {
        JavaAudioDeviceModule.builder(context).setAudioBufferCallback(it).setInputSampleRate(SOUND_RATE).setUseStereoInput(true)
            .setUseHardwareAcousticEchoCanceler(false).setUseHardwareNoiseSuppressor(false).createAudioDeviceModule().apply { setAudioRecordEnabled(false) } // no microphone
    }
    private val factory: PeerConnectionFactory = PeerConnectionFactory.builder().setVideoEncoderFactory(packer).setVideoDecoderFactory(SoftwareVideoDecoderFactory())
        .apply { ears?.let(::setAudioDeviceModule) }.createPeerConnectionFactory()
    private val setup = PeerConnection.RTCConfiguration(ways.map { PeerConnection.IceServer.builder(it.urls).setUsername(it.user).setPassword(it.password).createIceServer() }).apply {
        sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY // finds new ways by itself when the phone changes networks
    }
    private val frames = SurfaceTextureHelper.create("screen", egl.eglBaseContext)
    private val source = factory.createVideoSource(false) // films and games should move; text stays sharp enough at this size
    private val picture = factory.createVideoTrack("picture", source)
    private val hearing = sound?.let {
        val asItIs = MediaConstraints().apply { for (k in listOf("googEchoCancellation", "googAutoGainControl", "googNoiseSuppression", "googHighpassFilter")) mandatory += MediaConstraints.KeyValuePair(k, "false") }
        factory.createAudioSource(asItIs)
    }
    private val music = hearing?.let { factory.createAudioTrack("sound", it) }
    private val camera = ScreenCapturerAndroid(consent, object : MediaProjection.Callback() { override fun onStop() = soon { if (!over) on.stopped() } })

    fun start() {
        size = wanted()
        camera.initialize(frames, context, object : CapturerObserver {
            override fun onCapturerStarted(ok: Boolean) = source.capturerObserver.onCapturerStarted(ok)
            override fun onCapturerStopped() = source.capturerObserver.onCapturerStopped()
            override fun onFrameCaptured(frame: VideoFrame) {
                if (deaf && nudges == 0) return
                val t = frame.buffer as TextureBufferImpl
                last = t; hand(t); fresh++
                when (Packer.trying) { // TEMPORARY
                    "flush" -> android.opengl.GLES20.glFlush()
                    "finish" -> android.opengl.GLES20.glFinish()
                    "draw" -> {
                        android.opengl.GLES20.glBindFramebuffer(android.opengl.GLES20.GL_FRAMEBUFFER, tiny.frameBufferId)
                        drawer.drawOes(t.textureId, org.webrtc.RendererCommon.convertMatrixFromAndroidGraphicsMatrix(t.transformMatrix), 4, 4, 0, 0, 4, 4)
                        android.opengl.GLES20.glBindFramebuffer(android.opengl.GLES20.GL_FRAMEBUFFER, 0); android.opengl.GLES20.glFlush()
                    }
                    "read" -> t.cropAndScale(0, 0, t.width, t.height, 16, 16).run { toI420()?.release(); release() }
                }
            }
        })
        camera.startCapture(size.first, size.second, quality.fps)
        listen()
        source.adaptOutputFormat(size.first, size.second, quality.fps)
        lookAfter()
    }

    /** What the phone plays. Right after Android's yes it isn't always ready, so there are a few tries. */
    private fun listen(tries: Int = 1) {
        if (sound == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || camera.mediaProjection?.let(sound::open) == true) return
        if (tries < 8) soon(1_000) { listen(tries + 1) } else Log.w("Humtaal", "no sound from the phone")
    }

    /** Twice a second: has the phone been turned? And does anything move? Android sends a picture only when something changes, but whoever comes in while nothing moves has to see something, too. */
    private fun lookAfter() {
        soon(500) { lookAfter() }
        rounds++
        if (last == null) {
            if (rounds > 24) on.stopped() else if (rounds % 3 == 0) nudge()
            return
        }
        fit()
        if (packer.chip && rounds % 4 == 0) checkPacker()
        if (rounds % 4 == 0) for (w in watchers.values) if (w.connected()) w.line.getStats { all -> // TEMPORARY
            val v = all.statsMap.values.filter { it.type == "outbound-rtp" && it.members["kind"] == "video" }
            soon { Log.i("Humtaal", "LOOK ${Packer.trying} ${System.nanoTime() / 1_000_000 % 1_000_000} fresh $fresh repeated $repeated packed ${v.map { it.members["framesEncoded"] }} time ${v.map { it.members["totalEncodeTime"] }} limit ${v.map { it.members["qualityLimitationReason"] }} ${v.map { "${it.members["frameWidth"]}x${it.members["frameHeight"]}" }} in use ${frames.isTextureInUse}") }
        }
        if (watchers.isNotEmpty() && System.nanoTime() - lastFrame > 400_000_000) frames.handler.post(::repeat)
    }

    /** Android said yes, but on a slow start it sometimes doesn't send a single picture. Another size for a moment, and it sets the capture up again. */
    private fun nudge() {
        val right = wanted()
        size = if (size == right) right.first to right.second - 16 else right // (once pictures come, `fit` puts it right)
        Log.i("Humtaal", "no picture yet: a nudge"); nudges++ // TEMPORARY
        camera.changeCaptureFormat(size.first, size.second, quality.fps)
    }

    // ----- on the capture's own thread -----
    /** Every picture gets a time of its own, also one that's shown again. */
    private fun hand(buffer: VideoFrame.Buffer) {
        lastFrame = max(System.nanoTime(), lastFrame + 1)
        source.capturerObserver.onFrameCaptured(VideoFrame(buffer, 0, lastFrame))
    }
    /**
     * The last picture once more. It's still where it was, so Android isn't asked for it. And a tiny copy is drawn along the way: on
     * new virtual phones Android waits for the memory of an old picture until something is really drawn here, and shows nothing new meanwhile.
     */
    private fun repeat() {
        val was = last
        if (over || was == null || frames.isTextureInUse) return
        val again = TextureBufferImpl(was.width, was.height, was.type, was.textureId, was.transformMatrix, was.toI420Handler, was.yuvConverter, null)
        hand(again)
        again.cropAndScale(0, 0, was.width, was.height, 16, 16).run { toI420()?.release(); release() }; repeated++
        again.release()
    }

    fun heard(from: String, data: JSONObject) {
        val w = watchers[from]
        when (data.optString("kind")) {
            "request" -> offer(from, 0)
            "answer" -> data.optJSONObject("sdp")?.optString("sdp")?.let { w?.answer(it) }
            "ice" -> data.optJSONObject("candidate")?.let { w?.ice(it) }
        }
    }

    /** Somebody closed the page. */
    fun gone(id: String) { if (drop(id)) count() }

    /**
     * The live server hears us again. From one good network to the next, WebRTC moves over without a gap. But when the old one was `cut`,
     * it takes five seconds to notice, so everyone gets a new connection at once. And later so does whoever still can't see the picture.
     */
    fun back(cut: Boolean) {
        if (cut) watchers.keys.toList().forEach { offer(it, 0) }
        for (ms in listOf(0L, 1_500L, 4_000L)) soon(ms) { watchers.values.filter { !it.connected() && it.age() > 3_000 }.forEach { offer(it.id, it.tries) } }
    }
    /** On mobile data it costs somebody money. */
    fun onMobileData(yes: Boolean) { mobileData = yes; count() }

    private fun offer(to: String, tries: Int) {
        drop(to)
        if (watchers.size >= Quality.MOST) return on.say(to, JSONObject().put("kind", "full"))
        val w = Watcher(to)
        w.tries = tries
        w.line = factory.createPeerConnection(setup, w) ?: return
        w.line.setBitrate(null, quality.kbps * 500, null) // where it starts looking for the right amount. (By itself it would start with a blur.)
        watchers[to] = w
        val out = RtpTransceiver.RtpTransceiverInit(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY, listOf("screen"))
        val codecs = factory.getRtpSenderCapabilities(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO).codecs.sortedBy { if (it.name.equals(packer.favourite, true)) 0 else 1 }
        w.line.addTransceiver(picture, out).apply { runCatching { setCodecPreferences(codecs) } }
        music?.let { w.line.addTransceiver(it, out) }
        w.offer()
        count()
    }
    /** It broke. Tries again for a while: they may be in a tunnel. */
    private fun again(w: Watcher) { if (w.tries < 6) soon(500L * w.tries) { if (w.alive() && !w.connected()) offer(w.id, w.tries + 1) } else gone(w.id) }
    private fun drop(id: String): Boolean { val w = watchers.remove(id) ?: return false; w.line.dispose(); return true }

    /** Does anything come out of the packer? There's always something to pack (see lookAfter), so silence means that this phone's chip lets us down. */
    private fun checkPacker() {
        for (w in watchers.values) if (w.connected()) w.line.getStats { all ->
            val packed = all.statsMap.values.filter { it.type == "outbound-rtp" && it.members["kind"] == "video" }.sumOf { (it.members["framesEncoded"] as? Number)?.toLong() ?: 0 }
            soon { w.packed(packed) }
        }
        if (watchers.values.none { it.connected() && it.waits() > 6_000 }) return
        Log.w("Humtaal", "the video chip delivers nothing, so the processor takes over")
        packer.chip = false
        watchers.keys.toList().forEach { offer(it, 0) }
    }

    private fun count() {
        on.watching(watchers.values.count { it.connected() })
        val now = Quality.whenWatchedBy(watchers.size, mobileData)
        if (now != quality) { quality = now; fit(true); watchers.values.forEach { it.limit() } }
    }

    /** The phone was turned or unfolded, or (`anyway`) more people are watching. */
    private fun fit(anyway: Boolean = false) {
        val now = wanted(); val same = now == size
        if (size == 0 to 0 || (same && !anyway)) return // (not started yet, or nothing new)
        size = now
        if (!same) camera.changeCaptureFormat(now.first, now.second, quality.fps)
        source.adaptOutputFormat(now.first, now.second, quality.fps)
    }
    private fun wanted(): Pair<Int, Int> {
        val screen = context.getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
        val lying = screen.rotation == Surface.ROTATION_90 || screen.rotation == Surface.ROTATION_270
        val (w, h) = screen.mode.physicalWidth to screen.mode.physicalHeight
        return if (lying) Quality.size(h, w, quality.side) else Quality.size(w, h, quality.side)
    }

    fun stop() {
        if (over) return
        over = true
        runCatching { camera.stopCapture() } // first of all: from here on nobody sees anything, whatever happens below
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) sound?.stop()
        watchers.keys.toList().forEach(::drop)
        camera.dispose()
        picture.dispose(); music?.dispose()
        source.dispose(); hearing?.dispose()
        frames.dispose()
        factory.dispose()
        ears?.release()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) sound?.forget()
        egl.release()
    }

    private fun soon(ms: Long = 0, what: () -> Unit) { work.soon(ms) { if (!over) what() } }
    @Volatile private var nudges = 0 // TEMPORARY
    @Volatile private var fresh = 0; @Volatile private var repeated = 0
    private val drawer by lazy { org.webrtc.GlRectDrawer() }; private val tiny by lazy { org.webrtc.GlTextureFrameBuffer(android.opengl.GLES20.GL_RGBA).apply { setSize(4, 4) } }
    companion object { @Volatile internal var deaf = false } // TEMPORARY
}
