package me.sumitlabs.humtaal

import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/** The app's line against the real live server. tests/android/line.mjs starts one, makes a room and passes a ticket on. */
class LiveTest {
    @Test fun `comes in with a ticket, hears who asks, and comes back with its pass`() {
        val base: String = System.getenv("HUMTAAL_LIVE") ?: ""; val ticket: String = System.getenv("HUMTAAL_TICKET") ?: ""
        assumeTrue("only with tests/android/line.mjs", base.isNotEmpty() && ticket.isNotEmpty())
        val work = Executors.newSingleThreadScheduledExecutor()
        val news = LinkedBlockingQueue<String>()
        fun next() = news.poll(8, TimeUnit.SECONDS) ?: "nothing"
        fun next(what: String): String { while (true) { val n = next(); if (n == "nothing" || n.startsWith(what)) return n } }
        var pass = ""
        lateinit var live: Live
        fun say(to: String, kind: String) = live.say("rtc:signal", JSONObject().put("to", to).put("data", JSONObject().put("kind", kind)))
        live = Live(OkHttpClient(), base, work, object : Live.Listener {
            override fun up() {
                if (pass.isNotEmpty()) return live.ask("screen:join", JSONObject().put("pass", pass)) { news += "again ${it?.optBoolean("ok")}" }
                live.ask("screen:look", JSONObject().put("ticket", ticket)) { look ->
                    news += "look ${look?.optString("room")}, ${look?.optString("name")}, ${look?.optInt("others")}"
                    live.ask("screen:join", JSONObject().put("ticket", ticket)) { r -> pass = r?.optString("pass").orEmpty(); news += "join ${r?.optBoolean("ok")}" }
                }
            }
            override fun down() { news += "down" }
            override fun said(event: String, data: JSONObject) { news += if (event == "rtc:signal") "asked by ${data.getString("from")}" else "$event ${data.optString("why")}" }
        })
        try {
            work.execute { live.open() }
            assertEquals("look Film “night” 🎬, Asha, 1", next("look"))
            assertEquals("join true", next("join"))
            val who = next("asked by").removePrefix("asked by ")
            work.execute { say(who, "offer") }
            Thread.sleep(300)
            work.execute { live.again() } // as when the phone changes networks
            assertEquals("down", next("down"))
            assertEquals("again true", next("again"))
            assertTrue(next("asked by").endsWith(who))
            work.execute { say(who, "done") } // now the page stops it
            assertEquals("screen:end page", next("screen:end"))
        } finally { work.execute { live.close() }; work.shutdown() }
    }
}
