package me.sumitlabs.humtaal

import android.app.Application
import android.content.Context
import com.google.androidbrowserhelper.trusted.LauncherActivity
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient

class App : Application() {
    /** One for everything: the live server when it was asleep takes up to a minute to answer. */
    val http: OkHttpClient by lazy { OkHttpClient.Builder().connectTimeout(20, TimeUnit.SECONDS).readTimeout(70, TimeUnit.SECONDS).build() }
}
val Context.http get() = (applicationContext as App).http

/**
 * The site, full screen, in the phone's own browser. The helper library does all of it, from what the manifest says: it opens
 * invite links, passes on what other apps share, and shows the site without an address bar once both say they belong together.
 */
class HomeActivity : LauncherActivity()
