package org.webrtc // where the library keeps what drives a chip

import android.media.MediaCodecList
import android.util.Log

/**
 * Only in the build for tests. Android's own H.264 encoder plays the video chip that a virtual phone doesn't have: it works in
 * software, but it's driven by the same code as a real chip. Or (`delivers` = false) a chip that takes every picture and gives nothing back.
 */
class PretendChip(private val egl: EglBase.Context, private val delivers: Boolean, private val direct: Boolean) : VideoEncoderFactory {
    companion object { var finish = false }
    private val processor = DefaultVideoEncoderFactory(egl, false, false)
    override fun getSupportedCodecs(): Array<VideoCodecInfo> = arrayOf(VideoCodecInfo("H264", H264Utils.getDefaultH264Params(false), emptyList<String>())) + processor.supportedCodecs
    override fun createEncoder(info: VideoCodecInfo): VideoEncoder? {
        if (info.name != "H264") return processor.createEncoder(info)
        val codec = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.first { it.isEncoder && it.supportedTypes.any { t -> t.equals("video/avc", true) } }
        val can = codec.getCapabilitiesForType("video/avc")
        return Counted(delivers, HardwareVideoEncoder(
            MediaCodecWrapperFactoryImpl(), codec.name, VideoCodecMimeType.H264,
            MediaCodecUtils.selectColorFormat(MediaCodecUtils.TEXTURE_COLOR_FORMATS, can), MediaCodecUtils.selectColorFormat(MediaCodecUtils.ENCODER_COLOR_FORMATS, can),
            info.params, 3600, 0, BaseBitrateAdjuster(), if (direct) egl as EglBase14.Context else null, // (without it, the pictures are copied to it one by one)
        ))
    }

    /** Writes down what goes into the encoder and what comes out, for when a picture stands still. */
    private class Counted(private val delivers: Boolean, private val real: HardwareVideoEncoder) : VideoEncoder {
        private var given = 0
        @Volatile private var made = 0
        private val began = System.nanoTime()
        private fun note(what: String) { Log.i("Humtaal", "encoder ${System.identityHashCode(this) % 1000}, ${(System.nanoTime() - began) / 1_000_000} ms: $what") }
        override fun initEncode(settings: VideoEncoder.Settings, on: VideoEncoder.Callback): VideoCodecStatus =
            real.initEncode(settings) { image, info -> made++; if (made < 6 || made % 30 == 0) note("picture $made is ready"); on.onEncodedFrame(image, info) }.also { note("start ${settings.width} x ${settings.height}: $it") }
        override fun encode(frame: VideoFrame, info: VideoEncoder.EncodeInfo): VideoCodecStatus = (if (delivers) real.encode(frame, info) else VideoCodecStatus.OK).also { if (finish) android.opengl.GLES20.glFinish()
             given++; if (given < 6 || given % 30 == 0 || it != VideoCodecStatus.OK) note("given $given, $made ready: $it") }
        override fun release(): VideoCodecStatus = real.release().also { note("the end, given $given, $made ready: $it") }
        override fun setRateAllocation(rate: VideoEncoder.BitrateAllocation, fps: Int): VideoCodecStatus = real.setRateAllocation(rate, fps)
        override fun setRates(rates: VideoEncoder.RateControlParameters): VideoCodecStatus = real.setRates(rates).also { note("rate ${rates.bitrate.sum} at ${rates.framerateFps}: $it") }
        override fun getScalingSettings(): VideoEncoder.ScalingSettings = real.scalingSettings
        override fun getResolutionBitrateLimits(): Array<VideoEncoder.ResolutionBitrateLimits> = real.resolutionBitrateLimits
        override fun getEncoderInfo(): VideoEncoder.EncoderInfo = real.encoderInfo
        override fun getImplementationName(): String = real.implementationName
    }
}
