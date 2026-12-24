package me.sumitlabs.humtaal

import android.util.Log
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit.MILLISECONDS

/** One thread on which everything about a share happens, so nothing gets in anything else's way. A mistake in one task is written down, and the rest goes on. */
class Work {
    private val thread = Executors.newSingleThreadScheduledExecutor { Thread(it, "screen") }

    /** Null once it's over. */
    fun soon(ms: Long = 0, what: () -> Unit): ScheduledFuture<*>? = try {
        thread.schedule({ try { what() } catch (e: Throwable) { Log.w("Humtaal", "a mistake", e) } }, ms, MILLISECONDS)
    } catch (_: RejectedExecutionException) { null }

    fun end() { thread.shutdownNow() }
}
