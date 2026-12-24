package me.sumitlabs.humtaal

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The live server speaks Socket.IO. Over a WebSocket that's little more than JSON with a number in front of it. */
object Wire {
    sealed interface Said
    /** The first thing it says: how often it asks whether we're still here. */
    data class Hello(val everyMs: Long, val patienceMs: Long) : Said
    /** We're in, and can talk. */
    data object Ready : Said
    data object StillThere : Said
    /** It wants nothing more from us. */
    data object Bye : Said
    data class Event(val name: String, val data: JSONObject) : Said
    data class Answer(val id: Int, val data: JSONObject) : Said
    data object Nothing : Said

    const val COME_IN = "40"
    const val HERE = "3"

    fun read(text: String): Said = try {
        when {
            text.startsWith("0") -> JSONObject(text.substring(1)).let { Hello(it.getLong("pingInterval"), it.getLong("pingTimeout")) }
            text == "2" -> StillThere
            text.startsWith("40") -> Ready
            text == "1" || text.startsWith("41") || text.startsWith("44") -> Bye
            text.startsWith("42") -> JSONArray(text.substring(2)).let { Event(it.getString(0), it.optJSONObject(1) ?: JSONObject()) }
            text.startsWith("43") -> text.indexOf('[').let { at -> Answer(text.substring(2, at).toInt(), JSONArray(text.substring(at)).optJSONObject(0) ?: JSONObject()) }
            else -> Nothing
        }
    } catch (_: JSONException) { Nothing } catch (_: NumberFormatException) { Nothing } catch (_: IndexOutOfBoundsException) { Nothing }

    /** `id`: when we want an answer. */
    fun event(name: String, data: JSONObject = JSONObject(), id: Int? = null) = "42${id ?: ""}${JSONArray().put(name).put(data)}"
}
