package app.jamroom;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.graphics.drawable.Icon;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.SystemClock;
import android.util.Base64;
import android.util.DisplayMetrics;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

/**
 * Captures the phone screen with Android's MediaProjection API and passes frames (JPEG, about
 * 9 per second, short side 540 px) to the page, which relays them to everyone in the room.
 * Runs as a foreground service so sharing continues while the user is in other apps.
 */
public class ScreenService extends Service {
    private static final String CHANNEL = "screen_share";
    private static final long FRAME_MS = 110;
    private static final long KEEPALIVE_MS = 1500;
    private static final int SHORT_SIDE = 540;
    private static final int JPEG_QUALITY = 55;

    private MediaProjection projection;
    private VirtualDisplay display;
    private ImageReader reader;
    private HandlerThread thread;
    private Handler handler;
    private Bitmap bitmap;
    private int width;
    private int height;
    private volatile long lastFrame;
    private volatile String lastJpeg;
    private volatile boolean stopping;

    // The screen only produces frames when it changes; resend the last one so people who join late see it.
    private final Runnable keepAlive = new Runnable() {
        @Override
        public void run() {
            if (stopping) return;
            String jpeg = lastJpeg;
            if (jpeg != null && SystemClock.uptimeMillis() - lastFrame > KEEPALIVE_MS) {
                if (MainActivity.sendFrame(jpeg)) lastFrame = SystemClock.uptimeMillis();
            }
            handler.postDelayed(this, KEEPALIVE_MS);
        }
    };

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    @SuppressWarnings("deprecation")
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || "stop".equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (projection != null) return START_NOT_STICKY;

        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(1, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
            startForeground(1, notification);
        }

        int resultCode = intent.getIntExtra("code", 0);
        Intent data = Build.VERSION.SDK_INT >= 33
                ? intent.getParcelableExtra("data", Intent.class)
                : intent.getParcelableExtra("data");
        MediaProjectionManager manager = (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
        try {
            projection = data == null ? null : manager.getMediaProjection(resultCode, data);
        } catch (Exception e) {
            projection = null;
        }
        if (projection == null) {
            MainActivity.runJs("window.__jamCaptureFailed && window.__jamCaptureFailed('error')");
            stopSelf();
            return START_NOT_STICKY;
        }

        thread = new HandlerThread("jamroom-capture");
        thread.start();
        handler = new Handler(thread.getLooper());
        // Android 14+ requires a callback before creating the virtual display.
        projection.registerCallback(new MediaProjection.Callback() {
            @Override
            public void onStop() {
                stopSelf();
            }
        }, handler);

        DisplayMetrics metrics = getResources().getDisplayMetrics();
        float scale = Math.min(1f, (float) SHORT_SIDE / Math.min(metrics.widthPixels, metrics.heightPixels));
        width = Math.max(2, Math.round(metrics.widthPixels * scale) & ~1);
        height = Math.max(2, Math.round(metrics.heightPixels * scale) & ~1);

        reader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2);
        reader.setOnImageAvailableListener(this::onImage, handler);
        display = projection.createVirtualDisplay("JamRoom", width, height, metrics.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader.getSurface(), null, handler);

        handler.postDelayed(keepAlive, KEEPALIVE_MS);
        MainActivity.runJs("window.__jamCaptureStarted && window.__jamCaptureStarted(" + width + "," + height + ")");
        return START_NOT_STICKY;
    }

    private void onImage(ImageReader imageReader) {
        Image image = null;
        try {
            image = imageReader.acquireLatestImage();
            if (image == null || stopping) return;
            long now = SystemClock.uptimeMillis();
            if (now - lastFrame < FRAME_MS) return;

            Image.Plane plane = image.getPlanes()[0];
            ByteBuffer buffer = plane.getBuffer();
            int rowWidth = plane.getRowStride() / plane.getPixelStride();
            if (bitmap == null || bitmap.getWidth() != rowWidth || bitmap.getHeight() != height) {
                if (bitmap != null) bitmap.recycle();
                bitmap = Bitmap.createBitmap(rowWidth, height, Bitmap.Config.ARGB_8888);
            }
            bitmap.copyPixelsFromBuffer(buffer);
            Bitmap frame = rowWidth == width ? bitmap : Bitmap.createBitmap(bitmap, 0, 0, width, height);

            ByteArrayOutputStream out = new ByteArrayOutputStream(64 * 1024);
            frame.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out);
            if (frame != bitmap) frame.recycle();

            String jpeg = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            lastJpeg = jpeg;
            if (MainActivity.sendFrame(jpeg)) lastFrame = now;
        } catch (Exception ignored) {
            // A dropped frame is fine; the next one replaces it.
        } finally {
            if (image != null) image.close();
        }
    }

    private Notification buildNotification() {
        NotificationManager notifications = getSystemService(NotificationManager.class);
        notifications.createNotificationChannel(
                new NotificationChannel(CHANNEL, "Screen sharing", NotificationManager.IMPORTANCE_LOW));

        Intent stop = new Intent(this, ScreenService.class).setAction("stop");
        PendingIntent stopIntent = PendingIntent.getService(this, 0, stop, PendingIntent.FLAG_IMMUTABLE);
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openIntent = PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE);

        return new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_share)
                .setContentTitle("Sharing your screen in JamRoom")
                .setContentText("Everyone in the room can see your screen.")
                .setContentIntent(openIntent)
                .setOngoing(true)
                .addAction(new Notification.Action.Builder((Icon) null, "Stop sharing", stopIntent).build())
                .build();
    }

    @Override
    public void onDestroy() {
        stopping = true;
        if (handler != null) handler.removeCallbacksAndMessages(null);
        if (display != null) display.release();
        if (reader != null) reader.close();
        if (projection != null) {
            MediaProjection p = projection;
            projection = null;
            try {
                p.stop();
            } catch (Exception ignored) {
            }
        }
        if (thread != null) thread.quitSafely();
        MainActivity.runJs("window.__jamCaptureEnded && window.__jamCaptureEnded()");
        super.onDestroy();
    }
}
