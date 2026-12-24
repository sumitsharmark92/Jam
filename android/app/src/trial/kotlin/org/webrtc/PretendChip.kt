package org.webrtc // where the library keeps what drives a chip

import android.media.MediaCodecList

/** Only in the build for tests. Android's own H.264 encoder plays the video chip that a virtual phone doesn't have: it works in software, but it's driven by the same code as a real chip. */
class PretendChip(private val egl: EglBase.Context) : VideoEncoderFactory {
    init { Logging.enableLogToDebugOutput(Logging.Severity.LS_INFO) }
    private val processor = DefaultVideoEncoderFactory(egl, false, false)
    override fun getSupportedCodecs(): Array<VideoCodecInfo> = arrayOf(VideoCodecInfo("H264", H264Utils.getDefaultH264Params(false), emptyList<String>())) + processor.supportedCodecs
    override fun createEncoder(info: VideoCodecInfo): VideoEncoder? {
        if (info.name != "H264") return processor.createEncoder(info)
        val codec = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.first { it.isEncoder && it.supportedTypes.any { t -> t.equals("video/avc", true) } }
        val can = codec.getCapabilitiesForType("video/avc")
        return HardwareVideoEncoder(
            MediaCodecWrapperFactoryImpl(), codec.name, VideoCodecMimeType.H264,
            MediaCodecUtils.selectColorFormat(MediaCodecUtils.TEXTURE_COLOR_FORMATS, can), MediaCodecUtils.selectColorFormat(MediaCodecUtils.ENCODER_COLOR_FORMATS, can),
            info.params, 3600, 0, BaseBitrateAdjuster(), egl as EglBase14.Context,
        )
    }
}
