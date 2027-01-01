package me.sumitlabs.humtaal

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings

/**
 * Android's own page about the browser that plays the music, where "Unrestricted" keeps it from being stopped after a while with the
 * phone locked. A web page can't open it, so the room's sheet asks the app to (src/features/lock). Nothing is taken from the link.
 */
class BatteryActivity : Activity() {
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        browser()?.let {
            val app = Uri.fromParts("package", it, null)
            // Since Android 12 there's a page with just that choice. Not every phone lets other apps open it: then it's one tap further.
            open(Intent("android.settings.VIEW_ADVANCED_POWER_USAGE_DETAIL", app)) || open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, app))
        }
        finish()
    }
    /**
     * Beside the room and not on top of it: "back" leads to the room, and so does the app's icon, for whoever went to the home screen
     * from there. Opened a second time, it takes the place of the first. The person's own settings stay where they had them.
     */
    private fun open(page: Intent) = runCatching {
        startActivity(page.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NEW_DOCUMENT or Intent.FLAG_ACTIVITY_CLEAR_TASK))
    }.isSuccess
}
