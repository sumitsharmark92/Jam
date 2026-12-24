package me.sumitlabs.humtaal

import android.content.Context
import android.content.Intent
import android.hardware.display.DisplayManager
import android.media.projection.MediaProjection
import android.opengl.GLES20
import android.os.Build
import android.util.Log
import android.view.Display
import android.view.Surface
import kotlin.math.max
import org.json.JSONObject
import org.webrtc.CapturerObserver
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoEncoderFactory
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
import org.webrtc.VideoEncoderFactory
import org.webrtc.VideoFrame
import org.webrtc.audio.JavaAudioDeviceModule

/** What packs the picture: the phone's video chip, or its processor where the chip can't. (A virtual phone has no chip, so a test puts something in its place.) */
internal var packing: (EglBase.Context) -> VideoEncoderFactory = { DefaultVideoEncoderFactory(it, true, false) }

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
        /** Android ended it: the person did, in the status bar, or the phone was locked. */
        fun stopped()
    }

    private inner class Watcher(val id: String) : PeerConnection.Observer {
        lateinit var line: PeerConnection
        var tries = 0
        private val born = System.nanoTime()
        fun age() = (System.nanoTime() - born) / 1_000_000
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
                PeerConnectionState.CONNECTED -> { tries = 0; limit() }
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
    private var over = false
    @Volatile private var lastFrame = 0L

    init { PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context.applicationContext).createInitializationOptions()) } // before anything else of it
    private val egl = EglBase.create()
    private val packer = packing(egl.eglBaseContext)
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
                lastFrame = max(System.nanoTime(), lastFrame + 1)
                source.capturerObserver.onFrameCaptured(VideoFrame(frame.buffer, frame.rotation, lastFrame)) // (a picture that's shown again needs a time of its own)
                GLES20.glFinish()
            }
        })
        camera.startCapture(size.first, size.second, quality.fps)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) camera.mediaProjection?.let { sound?.open(it) }
        source.adaptOutputFormat(size.first, size.second, quality.fps)
        lookAfter()
    }

    /** Twice a second: has the phone been turned? And does anything move? Android sends a picture only when something changes, but whoever comes in while nothing moves has to see something, too. */
    private fun lookAfter() {
        soon(500) { lookAfter() }
        fit()
        if (watchers.isNotEmpty() && System.nanoTime() - lastFrame > 400_000_000) { Log.i("Humtaal", "nothing new for ${(System.nanoTime() - lastFrame) / 1_000_000} ms, in use: ${frames.isTextureInUse}"); frames.forceFrame() }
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
        w.line.addTransceiver(picture, out).apply { if (chip) runCatching { setCodecPreferences(favourites) } }
        music?.let { w.line.addTransceiver(it, out) }
        w.offer()
        count()
    }
    /** It broke. Tries again for a while: they may be in a tunnel. */
    private fun again(w: Watcher) { if (w.tries < 6) soon(500L * w.tries) { if (w.alive() && !w.connected()) offer(w.id, w.tries + 1) } else gone(w.id) }
    private fun drop(id: String): Boolean { val w = watchers.remove(id) ?: return false; w.line.dispose(); return true }

    /** Most phones have a chip that packs H.264, which saves battery and heat. Then that's what we'd like to use. */
    private val chip = packer.supportedCodecs.any { it.name.equals("H264", true) } // (the processor alone doesn't offer it)
    private val favourites by lazy { factory.getRtpSenderCapabilities(MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO).codecs.sortedBy { if (it.name.equals("H264", true)) 0 else 1 } }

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
}
