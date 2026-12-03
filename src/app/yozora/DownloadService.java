package app.yozora;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import org.json.JSONObject;

/** Keeps segmented downloads alive when the UI is not in front. */
public class DownloadService extends Service {
    private static final String CHANNEL = "yozora_downloads";
    private static final int NOTIF_ID = 7711;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private Downloader downloader;
    private int emptyTicks = 0;

    public static void ensure(Context ctx) {
        try {
            Intent i = new Intent(ctx, DownloadService.class);
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate() {
        super.onCreate();
        downloader = Downloader.get(this);
        createChannel();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        startForeground(NOTIF_ID, build(0, 0, 0));
        tick();
        return START_NOT_STICKY;
    }

    private void tick() {
        try {
            JSONObject agg = downloader.aggregate();
            int active = agg.optInt("active");
            int queued = agg.optInt("queued");
            long total = agg.optLong("total");
            long done = agg.optLong("done");
            int pct = total > 0 ? (int) (done * 100 / total) : 0;
            if (active + queued == 0) {
                emptyTicks++;
                if (emptyTicks >= 3) {
                    if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
                    else stopForeground(true);
                    stopSelf();
                    return;
                }
            } else {
                emptyTicks = 0;
            }
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIF_ID, build(active + queued, pct, total));
        } catch (Exception ignored) {}
        handler.postDelayed(this::tick, 1200);
    }

    private Notification build(int count, int pct, long total) {
        Intent open = new Intent(this, MainActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(this, 1, open, flags);

        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) b = new Notification.Builder(this, CHANNEL);
        else b = new Notification.Builder(this);
        b.setContentTitle(count > 0 ? "Downloading " + count + " item" + (count == 1 ? "" : "s") : "Downloads")
                .setContentText(count > 0 ? pct + "%" + (total > 0 ? " · " + human(total) : "") : "Finishing up")
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentIntent(pi)
                .setOngoing(count > 0)
                .setOnlyAlertOnce(true);
        if (count > 0) b.setProgress(100, pct, total <= 0);
        return b.build();
    }

    private static String human(long b) {
        if (b > 1024L * 1024 * 1024) return String.format("%.1f GB", b / 1073741824.0);
        if (b > 1024 * 1024) return String.format("%.0f MB", b / 1048576.0);
        return (b / 1024) + " KB";
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        super.onDestroy();
    }
}
