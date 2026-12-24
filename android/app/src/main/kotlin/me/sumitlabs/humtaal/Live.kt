package me.sumitlabs.humtaal

import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit.MILLISECONDS
import kotlin.math.min
import kotlin.random.Random
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

/**
 * The line to the live server. When it breaks it comes back by itself, for as long as it's wanted.
 * Everything here happens on one thread, `work`, and that's where it has to be called.
 */
class Live(private val http: OkHttpClient, private val base: String, private val work: ScheduledExecutorService, private val on: Listener) {
    interface Listener {
        fun up()
        fun down() {}
        fun said(event: String, data: JSONObject) {}
    }

    private var line: WebSocket? = null
    private var wanted = false
    private var up = false
    private var tries = 0
    private var asked = 0
    private var patience = 65_000L // before it's up: a free server that was asleep needs a minute
    private var silence: ScheduledFuture<*>? = null
    private val waiting = HashMap<Int, (JSONObject?) -> Unit>()

    fun open() { wanted = true; connect() }

    /** What was said last still gets there. */
    fun close() { wanted = false; val old = line; hangUp(); old?.close(1000, null) }

    /** The phone is on another network now. The old line may take a minute to notice that it's dead, so don't wait for it. */
    fun again() { if (!wanted) return; val old = line; hangUp(); old?.cancel(); tries = 0; connect() }

    fun say(event: String, data: JSONObject = JSONObject()) { if (up) line?.send(Wire.event(event, data)) }

    /** Asks and hears the answer, or null if none came. */
    fun ask(event: String, data: JSONObject, ms: Long = 10_000, then: (JSONObject?) -> Unit) {
        if (!up) return then(null)
        val id = asked++
        waiting[id] = then
        line?.send(Wire.event(event, data, id))
        later(ms) { waiting.remove(id)?.invoke(null) }
    }

    private fun connect() {
        line = http.newWebSocket(Request.Builder().url("$base/api/socket-io?EIO=4&transport=websocket").build(), object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) = here(webSocket) { heard(text) }
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = here(webSocket) { webSocket.close(1000, null); lost() }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = here(webSocket) { lost() }
        })
        patience = 65_000
        listen()
    }

    private fun here(from: WebSocket, what: () -> Unit) { try { work.execute { if (from === line) what() } } catch (_: RejectedExecutionException) { /* it's over */ } }
    private fun later(ms: Long, what: () -> Unit) = try { work.schedule({ what() }, ms, MILLISECONDS) } catch (_: RejectedExecutionException) { null }

    /** Nothing heard for too long means the line is dead, even if nobody said so. */
    private fun listen() { silence?.cancel(false); val mine = line; silence = later(patience) { if (mine === line && wanted) { mine?.cancel(); lost() } } }

    private fun heard(text: String) {
        listen()
        when (val said = Wire.read(text)) {
            is Wire.Hello -> { patience = said.everyMs + min(said.patienceMs, 15_000); line?.send(Wire.COME_IN) }
            Wire.Ready -> { up = true; tries = 0; on.up() }
            Wire.StillThere -> line?.send(Wire.HERE)
            is Wire.Event -> on.said(said.name, said.data)
            is Wire.Answer -> waiting.remove(said.id)?.invoke(said.data)
            Wire.Bye -> { line?.cancel(); lost() }
            Wire.Nothing -> {}
        }
    }

    private fun hangUp() {
        line = null
        silence?.cancel(false)
        val was = up
        up = false
        waiting.values.toList().also { waiting.clear() }.forEach { it(null) }
        if (was) on.down()
    }

    private fun lost() {
        hangUp()
        // (not all at the same moment, when it was the server that went away)
        if (wanted) later(min(400L shl min(tries++, 5), 8_000) + Random.nextLong(400)) { if (wanted && line == null) connect() }
    }
}
