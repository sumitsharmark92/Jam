package me.sumitlabs.humtaal

import android.Manifest.permission.POST_NOTIFICATIONS
import android.Manifest.permission.RECORD_AUDIO
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.content.res.Configuration
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.net.ConnectivityManager
import android.os.Build
import android.os.Bundle
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.Button
import android.widget.Switch
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.core.view.updateLayoutParams
import androidx.core.view.updatePadding
import org.json.JSONObject

/**
 * The question before anything is shown. The room's page opens it with a ticket; what stands here comes from the live server,
 * not from the link, so another site or a trick link can't pretend to be a room of yours. Then Android asks once more itself.
 */
class ScreenActivity : Activity() {
    private val work = Work()
    private var live: Live? = null
    private var ticket = ""
    private var tries = 0

    private val sheet by lazy { findViewById<View>(R.id.sheet) }
    private val title by lazy { findViewById<TextView>(R.id.title) }
    private val people by lazy { findViewById<TextView>(R.id.people) }
    private val text by lazy { findViewById<TextView>(R.id.text) }
    private val data by lazy { findViewById<TextView>(R.id.data) }
    private val sound by lazy { findViewById<Switch>(R.id.sound) }
    private val soundWhy by lazy { findViewById<TextView>(R.id.sound_why) }
    private val go by lazy { findViewById<Button>(R.id.go) }
    private val no by lazy { findViewById<Button>(R.id.no) }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        setContentView(R.layout.screen)
        fit()
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(R.id.around)) { v, all ->
            val bars = all.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            v.updatePadding(top = bars.top)
            sheet.updatePadding(left = bars.left, right = bars.right, bottom = bars.bottom)
            all
        }
        findViewById<View>(R.id.around).setOnClickListener { finish() } // a tap beside the sheet
        no.setOnClickListener { finish() }
        begin()
    }
    override fun onConfigurationChanged(now: Configuration) { super.onConfigurationChanged(now); fit() }
    /** On a tablet, or a phone lying on its side, the sheet needn't stretch from edge to edge. */
    private fun fit() = sheet.updateLayoutParams { width = if (resources.configuration.screenWidthDp > 600) (560 * resources.displayMetrics.density).toInt() else MATCH_PARENT }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); begin() }
    override fun onDestroy() { work.soon { live?.close(); work.end() }; super.onDestroy() }

    private fun begin() {
        ticket = Ticket.of(intent.data?.getQueryParameter("ticket"))
        if (ticket.isEmpty()) trouble(getString(R.string.no_ticket), again = false) else look()
    }

    /** Which room is it, and who would be sharing? */
    private fun look() {
        draw(getString(R.string.looking), "", ready = false)
        go.isVisible = false
        no.setText(R.string.not_now)
        work.soon {
            live?.close()
            live = Live(http, BuildConfig.LIVE, work, object : Live.Listener {
                override fun up() { live?.ask("screen:look", JSONObject().put("ticket", ticket)) { r -> live?.close(); runOnUiThread { if (!isDestroyed) heard(r) } } }
            }).also { it.open() }
        }
        val mine = ++tries
        go.postDelayed({ if (!isDestroyed && mine == tries) { work.soon { live?.close() }; heard(null) } }, 25_000)
    }
    private fun heard(r: JSONObject?) {
        tries++ // whoever still waits for an answer needn't any more
        if (r == null) return trouble(getString(R.string.no_line), again = true)
        if (!r.optBoolean("ok")) return trouble(r.optString("error"), again = false)
        val others = r.optInt("others"); val name = r.optString("name")
        draw(getString(R.string.ask_title, r.optString("room")), getString(R.string.ask_text), ready = true)
        // Whose ticket it is: with a link that somebody else made, this isn't your name.
        people.text = if (others > 0) resources.getQuantityString(R.plurals.ask_people, others, name, others) else getString(R.string.ask_nobody, name)
        go.setText(R.string.go)
        go.setOnClickListener { permissions() }
        go.isVisible = true
        no.setText(R.string.not_now)
    }
    private fun trouble(why: String, again: Boolean) {
        draw(getString(R.string.share_label), why, ready = false)
        go.isVisible = again
        go.setText(R.string.retry)
        go.setOnClickListener { look() }
        no.setText(R.string.back)
    }
    private fun draw(head: String, body: String, ready: Boolean) {
        title.text = head
        text.text = body
        text.isVisible = body.isNotEmpty()
        people.isVisible = ready
        data.isVisible = ready && getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered
        sound.isVisible = ready && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
        soundWhy.isVisible = sound.isVisible
    }

    private fun permissions() {
        val wanted = buildList {
            if (sound.isVisible && sound.isChecked) add(RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(POST_NOTIFICATIONS) // for the notice with the button to stop
        }.filter { checkSelfPermission(it) != PERMISSION_GRANTED }
        if (wanted.isEmpty()) consent() else requestPermissions(wanted.toTypedArray(), PERMISSIONS)
    }
    override fun onRequestPermissionsResult(request: Int, wanted: Array<out String>, answers: IntArray) {
        if (request != PERMISSIONS || answers.isEmpty()) return
        if (checkSelfPermission(RECORD_AUDIO) != PERMISSION_GRANTED) sound.isChecked = false // no sound, then
        consent()
    }
    private fun consent() {
        val manager = getSystemService(MediaProjectionManager::class.java)
        // The whole screen, as it says here, and not one app only
        val ask = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) manager.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay()) else manager.createScreenCaptureIntent()
        startActivityForResult(ask, CONSENT)
    }
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        if (request != CONSENT) return
        if (result != RESULT_OK || data == null) { go.isVisible = true; return } // they changed their mind: the sheet is still there
        ScreenService.start(this, ticket, data, sound.isVisible && sound.isChecked, referrer?.takeIf { it.scheme == "android-app" }?.host)
        finish()
    }

    private companion object { const val PERMISSIONS = 1; const val CONSENT = 2 }
}
