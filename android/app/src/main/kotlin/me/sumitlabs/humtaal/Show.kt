package me.sumitlabs.humtaal

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.util.Log
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Request
import okhttp3.Response
import org.json.JSONObject

/**
 * One shared screen, from its ticket to its end. It holds the line to the live server and the picture together.
 * Everything happens on one thread of its own, so nothing gets in anything else's way.
 */
class Show(private val context: Context, private val consent: Intent, private val ticket: String, private val sound: PhoneSound?, private val on: Listener) {
    data class State(val room: String = "", val watching: Int = 0, val line: Boolean = false)
    /** Called on the share's own thread. */
    interface Listener {
        fun changed(show: Show, now: State)
        /** `why`: what the live server says (over, left, page, …), or: locked, lost, app, or a sentence for the person. */
        fun ended(show: Show, why: String)
    }

    private val work = Executors.newSingleThreadScheduledExecutor { Thread(it, "screen") }
    private var state = State()
    private var pass = ""
    private var ways = Way.USUAL
    private var caster: Caster? = null
    private var patience: ScheduledFuture<*>? = null
    private var mobileData = false
    private var over = false

    private val live: Live = Live(context.http, BuildConfig.LIVE, work, object : Live.Listener {
        override fun up() = comeIn()
        override fun down() { show(state.copy(line = false)); patience = later(5 * 60_000) { end("lost") } }
        override fun said(event: String, data: JSONObject) {
            when (event) {
                "rtc:signal" -> data.optJSONObject("data")?.let { caster?.heard(data.optString("from"), it) }
                "user:left" -> caster?.gone(data.optString("id"))
                "screen:end" -> end(data.optString("why"))
            }
        }
    })
    private val networks = context.getSystemService(ConnectivityManager::class.java)
    private val moved = object : ConnectivityManager.NetworkCallback() {
        private var was: Network? = null
        override fun onAvailable(network: Network) { val new = was != null && was != network; was = network; if (new) soon { live.again() } }
        override fun onCapabilitiesChanged(network: Network, can: NetworkCapabilities) {
            val costs = !can.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
            soon { if (costs != mobileData) { mobileData = costs; caster?.onMobileData(costs) } }
        }
    }

    fun start() = soon {
        patience = later(90_000) { end("lost") }
        networks.registerDefaultNetworkCallback(moved)
        // First the ways through home networks, because whoever watches asks for the picture the moment we're in.
        val quick = context.http.newBuilder().callTimeout(8, TimeUnit.SECONDS).build()
        quick.newCall(Request.Builder().url("${BuildConfig.SITE}/api/config").build()).enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) = soon { live.open() } // the usual way will do
            override fun onResponse(call: Call, response: Response) { val said = runCatching { response.use { it.body?.string() } }.getOrNull(); soon { ways = Way.read(said.orEmpty()); live.open() } }
        })
    }
    /** The person stops it, here in the app. */
    fun stop() = soon { live.say("screen:stop"); end("app") }

    private fun comeIn(): Unit = live.ask("screen:join", if (pass.isEmpty()) JSONObject().put("ticket", ticket) else JSONObject().put("pass", pass)) { r ->
        when {
            over -> {}
            r == null -> later(2_000) { if (!state.line) live.again() }
            r.optBoolean("ok") -> {
                pass = r.getString("pass")
                patience?.cancel(false)
                show(state.copy(room = r.getString("room"), line = true))
                caster?.back() ?: begin()
            }
            r.optString("reason") == "slow_down" -> later(15_000) { live.again() }
            else -> end(r.optString("error"))
        }
    }
    private fun begin(): Unit = try {
        caster = Caster(context, consent, sound, ways, work, object : Caster.Listener {
            override fun say(to: String, data: JSONObject) = live.say("rtc:signal", JSONObject().put("to", to).put("data", data))
            override fun watching(people: Int) = show(state.copy(watching = people))
            override fun stopped() { live.say("screen:stop"); end("locked") }
        }).also { it.onMobileData(mobileData); it.start() }
    } catch (e: RuntimeException) { // Android took its yes back in the meantime
        Log.w("Humtaal", "capture", e)
        live.say("screen:stop")
        end("locked")
    }

    private fun show(now: State) { if (now != state && !over) { state = now; on.changed(this, now) } }
    private fun end(why: String) {
        if (over) return
        over = true
        runCatching { networks.unregisterNetworkCallback(moved) }
        caster?.stop()
        live.close()
        work.shutdownNow()
        on.ended(this, why)
    }
    private fun soon(what: () -> Unit) { try { work.execute { if (!over) what() } } catch (_: RejectedExecutionException) { /* it's over */ } }
    private fun later(ms: Long, what: () -> Unit) = work.schedule({ if (!over) what() }, ms, TimeUnit.MILLISECONDS)
}
