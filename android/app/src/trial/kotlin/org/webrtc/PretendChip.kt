package org.webrtc // where the library keeps what drives a chip

import android.media.MediaCodecList

/**
 * Only in the build for tests. Android's own H.264 encoder plays the video chip that a virtual phone doesn't have: it works in
 * software, but it's driven by the same code as a real chip. Or (`delivers` = false) a chip that takes every picture and gives nothing back.
 */
class PretendChip(private val egl: EglBase.Context, private val delivers: Boolean, private val direct: Boolean = true) : VideoEncoderFactory {
    private val processor = DefaultVideoEncoderFactory(egl, false, false)
    override fun getSupportedCodecs(): Array<VideoCodecInfo> = arrayOf(VideoCodecInfo("H264", H264Utils.getDefaultH264Params(false), emptyList<String>())) + processor.supportedCodecs
    override fun createEncoder(info: VideoCodecInfo): VideoEncoder? {
        if (info.name != "H264") return processor.createEncoder(info)
        val codec = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.first { it.isEncoder && it.supportedTypes.any { t -> t.equals("video/avc", true) } }
        val can = codec.getCapabilitiesForType("video/avc")
        val chip = HardwareVideoEncoder(
            MediaCodecWrapperFactoryImpl(), codec.name, VideoCodecMimeType.H264,
            MediaCodecUtils.selectColorFormat(MediaCodecUtils.TEXTURE_COLOR_FORMATS, can), MediaCodecUtils.selectColorFormat(MediaCodecUtils.ENCODER_COLOR_FORMATS, can),
            info.params, 3600, 0, BaseBitrateAdjuster(), if (direct) egl as EglBase14.Context else null,
        )
        return if (delivers) chip else object : VideoEncoder by chip { override fun encode(frame: VideoFrame, info: VideoEncoder.EncodeInfo) = VideoCodecStatus.OK }
    }
}
