package me.sumitlabs.humtaal

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.util.Log
import java.io.IOException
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

    private val work = Work()
    private var state = State()
    private var pass = ""
    private var ways = Way.USUAL
    private var caster: Caster? = null
    private var patience: ScheduledFuture<*>? = null
    private val unsent = ArrayList<JSONObject>()
    private var mobileData = false
    private var cut = false // the network was gone, and not just replaced by a better one
    private var over = false

    private val live: Live = Live(context.http, BuildConfig.LIVE, work, object : Live.Listener {
        override fun up() = comeIn()
        override fun down() { Log.i("OneMeet", "no line"); show(state.copy(line = false)); giveUpAfter(5 * 60_000) }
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
        override fun onLost(network: Network) = soon { cut = true }
        override fun onAvailable(network: Network) { val new = was != null && was != network; was = network; if (new) soon { Log.i("OneMeet", "another network"); live.again() } }
        override fun onCapabilitiesChanged(network: Network, can: NetworkCapabilities) {
            val costs = !can.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
            soon { if (costs != mobileData) { mobileData = costs; caster?.onMobileData(costs) } }
        }
    }

    fun start() = soon {
        giveUpAfter(90_000)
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
            r == null -> soon(2_000) { if (!state.line) live.again() }
            r.optBoolean("ok") -> {
                Log.i("OneMeet", "in the room")
                pass = r.getString("pass")
                patience?.cancel(false)
                show(state.copy(room = r.getString("room"), line = true))
                unsent.forEach { live.say("rtc:signal", it) }
                unsent.clear()
                caster?.back(cut) ?: begin()
                cut = false
            }
            r.optString("reason") == "slow_down" -> soon(15_000) { live.again() }
            else -> end(r.optString("error"))
        }
    }
    private fun begin(): Unit = try {
        val it = Caster(context, consent, sound, ways, work, object : Caster.Listener {
            /** While the line is away, it waits: the phone's new address is just what the others need to hear once we're back. */
            override fun say(to: String, data: JSONObject) { val it = JSONObject().put("to", to).put("data", data); if (state.line) live.say("rtc:signal", it) else if (unsent.size < 300) unsent += it }
            override fun watching(people: Int) = show(state.copy(watching = people))
            override fun stopped() { live.say("screen:stop"); end("locked") }
        })
        caster = it // from here on, ending the share stops it, however far it got
        it.onMobileData(mobileData)
        it.start()
    } catch (e: Throwable) { // Android took its yes back in the meantime, or something doesn't work on this phone: either way, nobody should wait for a picture
        Log.w("OneMeet", "capture", e)
        live.say("screen:stop")
        end("locked")
    }

    private fun show(now: State) { if (now != state && !over) { state = now; on.changed(this, now) } }
    private fun end(why: String) {
        if (over) return
        over = true
        Log.i("OneMeet", "over: $why")
        runCatching { caster?.stop() }.onFailure { Log.w("OneMeet", "stopping", it) } // whatever happens, the rest has to happen as well
        runCatching { networks.unregisterNetworkCallback(moved) }
        live.close()
        work.end()
        on.ended(this, why)
    }
    private fun soon(ms: Long = 0, what: () -> Unit) { work.soon(ms) { if (!over) what() } }
    private fun giveUpAfter(ms: Long) { patience?.cancel(false); patience = work.soon(ms) { end("lost") } }
}
