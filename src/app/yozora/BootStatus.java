package app.yozora;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Boot milestones, mirrored into Downloads/yozora-boot.txt for diagnosis. */
public final class BootStatus {
    private static final List<String> LINES = Collections.synchronizedList(new ArrayList<String>());
    private static Context ctx;

    public static void attach(Context c) {
        ctx = c == null ? null : c.getApplicationContext();
        write();
    }

    public static void mark(String stage) {
        LINES.add(System.currentTimeMillis() + " " + stage);
        if (LINES.size() > 80) LINES.remove(0);
        write();
    }

    public static String all() {
        synchronized (LINES) { return String.join("\n", LINES); }
    }

    private static synchronized void write() {
        if (ctx == null) return;
        try {
            Uri col = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
            String name = "yozora-boot.txt";
            Cursor cur = ctx.getContentResolver().query(col,
                    new String[]{ MediaStore.MediaColumns._ID },
                    MediaStore.MediaColumns.DISPLAY_NAME + "=?", new String[]{ name }, null);
            Uri uri = null;
            if (cur != null) {
                if (cur.moveToFirst()) uri = Uri.parse(col + "/" + cur.getLong(0));
                cur.close();
            }
            if (uri == null) {
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                uri = ctx.getContentResolver().insert(col, v);
            }
            if (uri == null) return;
            try (OutputStream os = ctx.getContentResolver().openOutputStream(uri, "wt")) {
                if (os != null) os.write(all().getBytes(StandardCharsets.UTF_8));
            }
        } catch (Throwable ignored) {}
    }
}
