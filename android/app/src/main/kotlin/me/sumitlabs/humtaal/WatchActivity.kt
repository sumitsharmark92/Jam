package me.sumitlabs.humtaal

import android.annotation.SuppressLint
import android.app.Activity
import android.app.PictureInPictureParams
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.util.Rational
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.core.graphics.drawable.toDrawable
import androidx.core.text.htmlEncode
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import java.lang.ref.WeakReference

/**
 * The room's YouTube video in a window of its own, opened from the room's menu (src/engine/background.js). Whoever goes to another
 * app takes it along as a small window in the corner. It's YouTube's own player, and it plays only while it's on the screen: with
 * the screen off it waits, and closing the small window ends it. It plays this one video and doesn't follow the room.
 */
class WatchActivity : Activity() {
    private var web: WebView? = null
    private var onScreen = false // large or small
    private var inFront = false  // large

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val before = open?.get()
        val video = Video.of(intent.data)
        before?.finish() // never two of them
        if (video == null) return finish() // "close", or a link that makes no sense
        // Android shows pages with a part of its own, which can be missing, switched off, or just being updated.
        web = runCatching { player() }.getOrNull()
        if (web == null) { Toast.makeText(this, R.string.watch_cant, Toast.LENGTH_LONG).show(); return finish() }
        open = WeakReference(this)
        window.setBackgroundDrawable(Color.BLACK.toDrawable())
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) setTranslucent(false) // the page behind it can rest
        setContentView(FrameLayout(this).apply {
            addView(web)
            ViewCompat.setOnApplyWindowInsetsListener(this) { v, all ->
                val bars = all.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
                v.updatePadding(bars.left, bars.top, bars.right, bars.bottom)
                all
            }
        })
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && canShrink()) web?.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> if (!isInPictureInPictureMode) setPictureInPictureParams(shape()) }
        show(video)
    }
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val video = Video.of(intent.data) ?: return finish()
        show(video)
    }
    override fun onStart() { super.onStart(); onScreen = true; web?.onResume(); web?.evaluateJavascript("window.oneBack&&oneBack()", null) }
    override fun onResume() { super.onResume(); inFront = true }
    override fun onPause() { inFront = false; look(web?.width ?: 0, 3); super.onPause() }
    override fun onStop() {
        onScreen = false
        web?.evaluateJavascript("window.oneRest&&oneRest()", null)
        web?.onPause()
        // Android may still be making it small. If not, nobody sees it any more.
        if (!isChangingConfigurations) window.decorView.postDelayed({ if (!onScreen && !isInPictureInPictureMode) finish() }, 1500)
        super.onStop()
    }
    override fun onDestroy() {
        if (open?.get() === this) open = null
        web?.destroy(); web = null
        super.onDestroy()
    }

    // ---------- the small window ----------
    private fun canShrink() = packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)
    /** Where the video is on the screen: in the middle, as wide as there's room for (see the page below). The small window grows out of it. */
    private fun place() = Rect().also { r ->
        web?.getGlobalVisibleRect(r)
        val tall = minOf(r.height(), r.width() * 9 / 16)
        r.top = r.centerY() - tall / 2
        r.bottom = r.top + tall
    }
    private fun shape(wide: Int = 16, tall: Int = 9) = PictureInPictureParams.Builder().setAspectRatio(Rational(wide, tall)).setSourceRectHint(place()).apply {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) setAutoEnterEnabled(true).setSeamlessResizeEnabled(false)
    }.build()
    /**
     * Android 14 can lose its way when the next app opens while the window is still getting small: the window is small then, but
     * what's in it isn't, and a black corner is all there is to see. Asked for a slightly different shape, it does it again.
     */
    private fun look(before: Int, tries: Int) {
        window.decorView.postDelayed({
            if (tries > 0 && !inFront && onScreen && !isFinishing && canShrink() && web?.width == before) {
                Log.i("OneMeet", "The window hasn't become small. Asking again")
                runCatching { if (tries % 2 == 1) setPictureInPictureParams(shape(178, 100)) else setPictureInPictureParams(shape()) }
                look(before, tries - 1)
            }
        }, 1200)
    }
    /** Home, or another app. Newer versions of Android do this by themselves, but not always when somebody is quick. */
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (canShrink() && !isFinishing && !isInPictureInPictureMode) runCatching { enterPictureInPictureMode(shape()) }
    }
    override fun onPictureInPictureModeChanged(small: Boolean, now: Configuration) {
        super.onPictureInPictureModeChanged(small, now)
        if (!small && !onScreen) finish() // its X was pressed
    }

    // ---------- the player ----------
    @SuppressLint("SetJavaScriptEnabled") // YouTube's player is a page
    private fun player() = WebView(this).apply {
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true) // lets the tests look inside
        setBackgroundColor(Color.BLACK)
        settings.javaScriptEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false // the tap was in the room's menu
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        webViewClient = object : WebViewClient() {
            /** A tap on YouTube's name or a title belongs in YouTube, not in here. */
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                if (request.url.scheme == "https" && request.hasGesture()) runCatching { startActivity(Intent(Intent.ACTION_VIEW, request.url)) }
                return true
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean { web = null; view.destroy(); finish(); return true }
        }
        webChromeClient = object : WebChromeClient() {
            override fun onReceivedTitle(view: WebView, title: String?) { if (title == OVER) finish() }
        }
    }
    private fun show(video: Video) { web?.loadDataWithBaseURL("$HOME/", page(video), "text/html", "utf-8", null) }
    private fun page(video: Video) = """
        <!doctype html><html><head><title>OneMeet</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>
        html,body{margin:0;height:100%;background:#000;color:#c4c4c4;font:16px/1.5 sans-serif}
        #box{position:absolute;left:0;right:0;top:0;bottom:0;margin:auto;height:56.25vw;max-height:100%}
        p{position:absolute;left:24px;right:24px;top:50%;margin:calc(28.125vw + 24px) 0 0;text-align:center}
        @media (orientation:landscape){p{display:none}}
        </style></head><body><div id="box"><div id="player"></div></div><p data-away="${getString(R.string.watch_away).htmlEncode()}">${getString(R.string.watch_text).htmlEncode()}</p><script>
        var tapped=Date.now()-${video.ago},from=${video.at},player=null,ready=false,out=false,waits=false;
        function here(){return from+(Date.now()-tapped)/1000}
        function start(){player.loadVideoById({videoId:'${video.id}',startSeconds:here()})}
        function oneRest(){out=true;if(!ready)return;waits=player.getPlayerState()!==2;player.pauseVideo()}
        function oneBack(){if(!out)return;out=false;if(ready&&waits){waits=false;player.seekTo(here(),true);player.playVideo()}}
        function onYouTubeIframeAPIReady(){player=new YT.Player('player',{width:'100%',height:'100%',
          playerVars:{playsinline:1,rel:0,fs:0,origin:'$HOME',widget_referrer:'$HOME'},
          events:{onReady:function(){ready=true;out=out||document.hidden;start();if(out){waits=true;player.pauseVideo()}},onStateChange:function(e){if(e.data===0)document.title='$OVER'}}})}
        </script><script src="${BuildConfig.PLAYER}" onerror="var p=document.querySelector('p');p.style.cssText='display:block;margin:0';p.textContent=p.dataset.away"></script></body></html>
    """.trimIndent()

    private companion object {
        /** How YouTube knows which app is asking: the app's own name, written as an address. */
        const val HOME = "https://" + BuildConfig.APPLICATION_ID
        const val OVER = "over"
        var open: WeakReference<WatchActivity>? = null
    }
}

/** What the link says: which video, how far into it, and how long ago that was. Any site can make such a link, so only this much gets through. */
data class Video(val id: String, val at: Double, val ago: Long) {
    companion object {
        private val ID = Regex("[A-Za-z0-9_-]{11}")
        fun of(link: Uri?) = link?.takeIf { it.isHierarchical }?.let { of(it.getQueryParameter("v"), it.getQueryParameter("t"), it.getQueryParameter("now"), System.currentTimeMillis()) }
        fun of(v: String?, t: String?, said: String?, now: Long): Video? {
            if (v == null || !ID.matches(v)) return null
            val at = t?.toDoubleOrNull()?.takeIf { it in 0.0..86_400.0 } ?: 0.0
            return Video(v, at, said?.toLongOrNull()?.let { now - it }?.takeIf { it in 0..30_000 } ?: 0)
        }
    }
}
