package me.sumitlabs.humtaal

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import android.widget.Toast
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import com.google.androidbrowserhelper.trusted.TwaProviderPicker

/** Keeps a share going while the person is in other apps, with a notice that says who sees the screen and has a button to stop. */
class ScreenService : Service(), Show.Listener {
    private val main = Handler(Looper.getMainLooper())
    private var show: Show? = null

    override fun onBind(intent: Intent?): IBinder? = null
    override fun onCreate() { super.onCreate(); getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.channel), NotificationManager.IMPORTANCE_LOW)) }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val consent = intent?.let { IntentCompat.getParcelableExtra(it, CONSENT, Intent::class.java) }
        when {
            intent?.action == STOP -> show?.stop() ?: stopSelf()
            consent == null -> stopSelf()
            else -> {
                show?.stop() // a new ticket takes over from the old one
                ServiceCompat.startForeground(this, NOTICE, notice(Show.State()), if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0)
                val sound = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && intent.getBooleanExtra(SOUND, false)) PhoneSound(browsers(intent.getStringExtra(FROM))) else null
                show = Show(this, consent, intent.getStringExtra(TICKET).orEmpty(), sound, this).also { it.start() }
            }
        }
        return START_NOT_STICKY // Android's yes counts once, so there's nothing to go on with after a restart
    }

    /**
     * The app was swiped away: whoever does that wants it to be over. But Android also calls this when it tidies up the page with
     * the question (it isn't in the list of recent apps, so it goes when another app opens), or when the small video is closed.
     */
    override fun onTaskRemoved(rootIntent: Intent?) {
        val page = rootIntent?.component?.className?.substringAfterLast('.')
        Log.i("OneMeet", "put away: $page")
        if (rootIntent?.component?.className == HomeActivity::class.java.name) show?.stop()
    }
    override fun onDestroy() { show?.stop(); show = null; super.onDestroy() }

    // (Once another share has taken over, nobody needs to hear about the old one.)
    override fun changed(show: Show, now: Show.State) { main.post { if (show === this.show) getSystemService(NotificationManager::class.java).notify(NOTICE, notice(now)) } }
    override fun ended(show: Show, why: String) {
        main.post {
            if (show !== this.show) return@post
            this.show = null
            say(why)?.let { Toast.makeText(this, it, Toast.LENGTH_LONG).show() }
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
    }
    private fun say(why: String) = when (why) {
        "app", "page", "again" -> null // they know
        "alone" -> getString(R.string.ended_alone)
        "over" -> getString(R.string.ended_over)
        "left" -> getString(R.string.ended_left)
        "lost" -> getString(R.string.ended_lost)
        "locked" -> getString(R.string.ended_locked)
        else -> why.ifEmpty { null }
    }

    private fun notice(now: Show.State): Notification {
        val open = PendingIntent.getActivity(this, 0, packageManager.getLaunchIntentForPackage(packageName), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, ScreenService::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_screen).setColor(getColor(R.color.spot)).setOngoing(true).setShowWhen(false).setCategory(Notification.CATEGORY_SERVICE)
            .setContentTitle(if (now.room.isEmpty()) getString(R.string.channel) else getString(R.string.on_title, now.room))
            .setContentText(if (now.room.isEmpty()) getString(R.string.on_starting) else if (!now.line) getString(R.string.on_away) else if (now.watching == 0) getString(R.string.on_nobody) else resources.getQuantityString(R.plurals.on_people, now.watching, now.watching))
            .setContentIntent(open).addAction(Notification.Action.Builder(null, getString(R.string.stop), stop).build())
            .apply { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE) }.build()
    }

    /** The browser that has the room open, so that its music isn't sent along: everyone in the room hears it already. */
    private fun browsers(from: String?) = setOfNotNull(from, TwaProviderPicker.pickProvider(packageManager).provider).mapNotNull { try { packageManager.getApplicationInfo(it, 0).uid } catch (_: PackageManager.NameNotFoundException) { null } }.toSet()

    companion object {
        private const val STOP = "stop"
        private const val TICKET = "ticket"
        private const val CONSENT = "consent"
        private const val SOUND = "sound"
        private const val FROM = "from"
        private const val CHANNEL = "screen"
        private const val NOTICE = 1

        fun start(context: Context, ticket: String, consent: Intent, sound: Boolean, from: String?) =
            ContextCompat.startForegroundService(context, Intent(context, ScreenService::class.java).putExtra(TICKET, ticket).putExtra(CONSENT, consent).putExtra(SOUND, sound).putExtra(FROM, from))
    }
}
