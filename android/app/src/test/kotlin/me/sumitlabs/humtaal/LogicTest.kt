package me.sumitlabs.humtaal

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LogicTest {
    @Test fun `understands the live server`() {
        assertEquals(Wire.Hello(20_000, 40_000), Wire.read("""0{"sid":"x","upgrades":[],"pingInterval":20000,"pingTimeout":40000,"maxPayload":1000000}"""))
        assertEquals(Wire.Ready, Wire.read("""40{"sid":"y"}"""))
        assertEquals(Wire.StillThere, Wire.read("2"))
        assertEquals(Wire.Bye, Wire.read("41"))
        assertEquals(Wire.Bye, Wire.read("""44{"message":"no"}"""))
        val event = Wire.read("""42["rtc:signal",{"from":"abc","data":{"kind":"request"}}]""") as Wire.Event
        assertEquals("rtc:signal", event.name)
        assertEquals("request", event.data.getJSONObject("data").getString("kind"))
        val answer = Wire.read("""4317[{"ok":true,"id":"screen-1"}]""") as Wire.Answer
        assertEquals(17, answer.id)
        assertTrue(answer.data.getBoolean("ok"))
        assertEquals("room:paused", (Wire.read("""42["room:paused"]""") as Wire.Event).name)
    }

    @Test fun `nonsense stops nothing`() {
        for (text in listOf("", "4", "42", "42[", "42{}", "42[]", "43", "43[", "43x[1]", "0", "0{}", "9", "hello", "42[7]")) Wire.read(text)
        assertEquals(Wire.Nothing, Wire.read("42["))
    }

    @Test fun `speaks to it`() {
        assertEquals("""42["screen:stop",{}]""", Wire.event("screen:stop"))
        assertEquals("""425["screen:join",{"ticket":"a.b"}]""", Wire.event("screen:join", JSONObject().put("ticket", "a.b"), 5))
    }

    @Test fun `the more people watch, the less each of them costs`() {
        val steps = (1..Quality.MOST).map(Quality::whenWatchedBy)
        steps.zipWithNext { a, b -> assertTrue(b.side <= a.side && b.fps <= a.fps && b.kbps <= a.kbps) }
        assertTrue("a phone can send this much", (1..Quality.MOST).all { it * Quality.whenWatchedBy(it).kbps <= 7200 })
        for (n in 0..Quality.MOST) { val here = Quality.whenWatchedBy(n); val out = Quality.whenWatchedBy(n, mobileData = true); assertTrue(out.kbps * 2 == here.kbps && out.fps <= here.fps && out.side == here.side) }
        assertTrue("what the app says about mobile data", (Quality.whenWatchedBy(1, mobileData = true).kbps + 128) * 3600 / 8 <= 650_000) // kB an hour, with the sound
    }

    @Test fun `the picture keeps the screen's shape`() {
        assertEquals(720 to 1600, Quality.size(1080, 2400, 720))
        assertEquals(1600 to 720, Quality.size(2400, 1080, 720))
        assertEquals(720 to 1568, Quality.size(1080, 2340, 720))
        assertEquals("never larger than the screen itself", 480 to 848, Quality.size(480, 854, 720))
        for ((w, h) in listOf(1440 to 3200, 1080 to 2400, 2208 to 1840, 1600 to 2560)) for (side in listOf(720, 540, 360)) {
            val (x, y) = Quality.size(w, h, side)
            assertTrue(x % 16 == 0 && y % 16 == 0)
            assertEquals("$w x $h", w.toDouble() / h, x.toDouble() / y, 0.03)
        }
    }

    @Test fun `only what looks like a ticket is passed on`() {
        val good = "eyJpZCI6InNjcmVlbi0xMjM0NTY3ODkwIn0.abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG"
        assertEquals(good, Ticket.of(good))
        for (bad in listOf(null, "", "x", "a.b", "$good.x", "$good ", "../../$good", "$good&live=https://elsewhere.example", "a".repeat(5000) + ".b")) assertEquals("", Ticket.of(bad))
    }

    @Test fun `only a video and a time come out of a link to the small window`() {
        assertEquals(Video("dQw4w9WgXcQ", 61.5, 9_200), Video.of("dQw4w9WgXcQ", "61.5", "9200", 10_000))
        assertEquals("a clock that makes no sense counts for nothing", Video("dQw4w9WgXcQ", 0.0, 10_000), Video.of("dQw4w9WgXcQ", "NaN", "99999", 10_000))
        assertEquals(Video("dQw4w9WgXcQ", 0.0, 10_000), Video.of("dQw4w9WgXcQ", "-5", "x", 10_000))
        for (bad in listOf(null, "", "short", "dQw4w9WgXcQ1", "';alert(1);'", "dQw4w9WgXc'", "dQw4w9WgXc\n")) assertEquals(null, Video.of(bad, "1", null, 10_000))
    }

    @Test fun `finds the way through home networks`() {
        val config = """{"version":"5.2.0","iceServers":[{"urls":["stun:a:1","stun:b:2"]},{"urls":"turn:c:3","username":"u","credential":"p"},{"nothing":1}]}"""
        assertEquals(listOf(Way(listOf("stun:a:1", "stun:b:2"), "", ""), Way(listOf("turn:c:3"), "u", "p")), Way.read(config))
        for (odd in listOf("", "[]", "{}", """{"iceServers":[]}""", "<html>")) assertEquals(Way.USUAL, Way.read(odd))
    }
}
