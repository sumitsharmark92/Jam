package app.jamroom;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

/**
 * JamRoom for Android: the JamRoom website in a WebView, plus the one thing phone browsers
 * can't do — capture the phone screen. The page talks to this app through window.JamAndroid.
 */
public class MainActivity extends Activity {
    static final String HOST = BuildConfig.JAM_HOST;
    static final String HOME = "https://" + HOST + "/";
    private static final int REQ_CAPTURE = 41;
    private static final int BG = Color.parseColor("#1B1330");

    static volatile MainActivity current;
    private static volatile boolean frameInFlight = false;

    private FrameLayout root;
    private WebView web;
    private View customView;
    private WebChromeClient.CustomViewCallback customCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        current = this;
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        web = new WebView(this);
        web.setBackgroundColor(BG);
        root.addView(web, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUserAgentString(settings.getUserAgentString() + " JamRoomAndroid/1.0");
        web.addJavascriptInterface(new Bridge(), "JamAndroid");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri uri = request.getUrl();
                if (HOST.equals(uri.getHost())) return false;
                // Anything outside JamRoom opens in the normal browser.
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }
        });

        // Lets the page's fullscreen button take over the whole phone screen.
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customCallback = callback;
                root.addView(view, new FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
                web.setVisibility(View.GONE);
                setImmersive(true);
            }

            @Override
            public void onHideCustomView() {
                exitCustomView();
            }
        });

        Uri link = getIntent() != null ? getIntent().getData() : null;
        web.loadUrl(link != null && HOST.equals(link.getHost()) ? link.toString() : HOME);

        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Uri link = intent.getData();
        if (link != null && HOST.equals(link.getHost())) web.loadUrl(link.toString());
    }

    @Override
    public void onBackPressed() {
        if (customView != null) {
            exitCustomView();
        } else if (web.canGoBack()) {
            web.goBack();
        } else {
            // Keep the room (and the music) running in the background instead of closing.
            moveTaskToBack(true);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_CAPTURE) return;
        if (resultCode != RESULT_OK || data == null) {
            runJs("window.__jamCaptureFailed && window.__jamCaptureFailed('cancelled')");
            return;
        }
        Intent service = new Intent(this, ScreenService.class)
                .putExtra("code", resultCode)
                .putExtra("data", data);
        startForegroundService(service);
    }

    @Override
    protected void onDestroy() {
        stopService(new Intent(this, ScreenService.class));
        if (current == this) current = null;
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    private void exitCustomView() {
        if (customView == null) return;
        root.removeView(customView);
        customView = null;
        web.setVisibility(View.VISIBLE);
        setImmersive(false);
        if (customCallback != null) customCallback.onCustomViewHidden();
        customCallback = null;
    }

    @SuppressWarnings("deprecation")
    private void setImmersive(boolean on) {
        View decor = getWindow().getDecorView();
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController controller = decor.getWindowInsetsController();
            if (controller != null) {
                if (on) {
                    controller.hide(WindowInsets.Type.systemBars());
                    controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                } else {
                    controller.show(WindowInsets.Type.systemBars());
                }
            }
        } else {
            decor.setSystemUiVisibility(on
                    ? View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    : 0);
        }
        setRequestedOrientation(on
                ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
    }

    /** Runs JavaScript in the page from any thread. */
    static void runJs(final String code) {
        final MainActivity activity = current;
        if (activity == null) return;
        activity.runOnUiThread(() -> {
            if (activity.web != null) activity.web.evaluateJavascript(code, null);
        });
    }

    /** Hands one screen frame (base64 JPEG) to the page. Skips the frame if the last one is still being processed. */
    static boolean sendFrame(final String base64Jpeg) {
        final MainActivity activity = current;
        if (activity == null || frameInFlight) return false;
        frameInFlight = true;
        activity.runOnUiThread(() -> {
            if (activity.web == null) {
                frameInFlight = false;
                return;
            }
            activity.web.evaluateJavascript(
                    "window.__jamFrame && window.__jamFrame('" + base64Jpeg + "')",
                    value -> frameInFlight = false);
        });
        return true;
    }

    /** Exposed to the page as window.JamAndroid. */
    public class Bridge {
        @JavascriptInterface
        public void startScreenCapture() {
            runOnUiThread(() -> {
                MediaProjectionManager manager = (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
                startActivityForResult(manager.createScreenCaptureIntent(), REQ_CAPTURE);
            });
        }

        @JavascriptInterface
        public void stopScreenCapture() {
            stopService(new Intent(MainActivity.this, ScreenService.class));
        }
    }
}
