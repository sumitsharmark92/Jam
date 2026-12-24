package me.sumitlabs.humtaal

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** How much picture everyone gets. The phone sends it to each of them by itself, so with more people, or on mobile data, it's less. */
data class Quality(val side: Int, val fps: Int, val kbps: Int) {
    companion object {
        /** More than this, and nobody would see anything worth seeing. */
        const val MOST = 12

        fun whenWatchedBy(people: Int, mobileData: Boolean = false) = when {
            people <= 2 -> Quality(720, 30, 2500)
            people <= 4 -> Quality(720, 24, 1500)
            people <= 8 -> Quality(540, 20, 900)
            else -> Quality(360, 15, 500)
        }.let { if (mobileData) it.copy(fps = min(it.fps, 20), kbps = it.kbps / 2) else it }

        /** The picture's size: the shape of the screen, its short side as asked, in steps of 16 because video chips like that. */
        fun size(width: Int, height: Int, side: Int): Pair<Int, Int> {
            val shrink = min(1.0, side.toDouble() / min(width, height))
            fun step(n: Int) = max(16, (n * shrink / 16).roundToInt() * 16)
            return step(width) to step(height)
        }
    }
}
