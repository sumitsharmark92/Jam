package me.sumitlabs.humtaal

import org.json.JSONArray
import org.json.JSONObject

/** The note that the room's page got from the live server and passed on in a link. Only the live server can tell if it's genuine. */
object Ticket {
    private val LOOKS_RIGHT = Regex("[A-Za-z0-9_-]{20,1900}\\.[A-Za-z0-9_-]{20,100}")
    fun of(text: String?) = text?.takeIf(LOOKS_RIGHT::matches) ?: ""
}

/** Where to find a way through home networks (STUN and TURN), as the site says it in /api/config. */
data class Way(val urls: List<String>, val user: String, val password: String) {
    companion object {
        val USUAL = listOf(Way(listOf("stun:stun.l.google.com:19302"), "", ""))

        fun read(config: String): List<Way> {
            val list = runCatching { JSONObject(config).getJSONArray("iceServers") }.getOrNull() ?: return USUAL
            return (0 until list.length()).mapNotNull { list.optJSONObject(it) }.map { s ->
                val urls = when (val u = s.opt("urls")) { is JSONArray -> (0 until u.length()).map(u::getString); is String -> listOf(u); else -> emptyList() }
                Way(urls, s.optString("username"), s.optString("credential"))
            }.filter { it.urls.isNotEmpty() }.ifEmpty { USUAL }
        }
    }
}
