package me.sumitlabs.humtaal

import android.app.Application
import android.content.Context
import android.content.Intent
import android.net.Uri
import com.google.androidbrowserhelper.trusted.LauncherActivity
import com.google.androidbrowserhelper.trusted.TwaLauncher
import com.google.androidbrowserhelper.trusted.TwaProviderPicker
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient

class App : Application() {
    /** One for everything: the live server when it was asleep takes up to a minute to answer. */
    val http: OkHttpClient by lazy { OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(70, TimeUnit.SECONDS).build() }
}
val Context.http get() = (applicationContext as App).http

private const val CHROME = "com.android.chrome"
private fun Context.hasChrome() = runCatching { packageManager.getApplicationInfo(CHROME, 0).enabled && packageManager.queryIntentServices(Intent("android.support.customtabs.action.CustomTabsService").setPackage(CHROME), 0).isNotEmpty() }.getOrDefault(false)
/** The browser that shows the site, and plays the music. */
fun Context.browser(): String? = if (hasChrome()) CHROME else TwaProviderPicker.pickProvider(packageManager).provider

/**
 * The site, full screen, in the phone's own browser. The helper library does all of it, from what the manifest says: it opens
 * invite links, passes on what other apps share, and shows the site without an address bar once both say they belong together.
 */
class HomeActivity : LauncherActivity() {
    /** Some phones come with a browser of their own that keeps its address bar. Where Chrome is there, it opens the site; otherwise whatever is. */
    override fun createTwaLauncher(): TwaLauncher = if (hasChrome()) TwaLauncher(this, CHROME) else super.createTwaLauncher()

    /** The site is told which version it's in, so that it offers only what this one can do. */
    override fun getLaunchingUrl(): Uri = super.getLaunchingUrl().buildUpon().appendQueryParameter("app", BuildConfig.VERSION_CODE.toString()).build()
}
