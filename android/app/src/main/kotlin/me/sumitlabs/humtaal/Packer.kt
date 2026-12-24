package me.sumitlabs.humtaal

import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.SoftwareVideoEncoderFactory
import org.webrtc.VideoCodecInfo
import org.webrtc.VideoEncoder
import org.webrtc.VideoEncoderFactory

/**
 * Makes video out of pictures. Nearly every phone has a chip for that (H.264), which saves battery and heat. But there are hundreds
 * of different ones, and some say yes to everything and then deliver nothing. Then the processor takes over, with VP8.
 */
class Packer(egl: EglBase.Context) : VideoEncoderFactory {
    private val both = withChip(egl)
    private val processor = SoftwareVideoEncoderFactory()
    @Volatile var chip = both.supportedCodecs.any { it.name.equals("H264", true) } // (the processor alone doesn't offer it)
    val favourite get() = if (chip) "H264" else "VP8"

    override fun getSupportedCodecs(): Array<VideoCodecInfo> = both.supportedCodecs
    override fun createEncoder(info: VideoCodecInfo): VideoEncoder? = (if (chip) both else processor).createEncoder(info)

    companion object {
        /** (A virtual phone has no chip, so a test puts something in its place.) */
        internal var trying = "" // TEMPORARY: experiments
        internal var withChip: (EglBase.Context) -> VideoEncoderFactory = { DefaultVideoEncoderFactory(it, true, false) }
    }
}
