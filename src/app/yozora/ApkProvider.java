package app.yozora;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.UriMatcher;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;

/** Exposes downloaded files to Android's package installer without making
 *  the app's private storage world-readable. Only http-free, local paths
 *  under files/downloads are served. */
public class ApkProvider extends ContentProvider {
    public static final String AUTHORITY = "app.yozora.provider";
    private static final UriMatcher MATCHER = new UriMatcher(UriMatcher.NO_MATCH);
    private static final int APK = 1;

    static {
        MATCHER.addURI(AUTHORITY, "apk/*", APK);
    }

    @Override public boolean onCreate() { return true; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (MATCHER.match(uri) != APK) throw new FileNotFoundException("Unknown URI " + uri);
        String path = uri.getPath();
        if (path == null || !path.startsWith("/apk/")) throw new FileNotFoundException("Bad path");
        String rel = Uri.decode(path.substring("/apk/".length()));
        File base = new File(getContext().getFilesDir(), "downloads");
        File file = new File(base, rel);
        try {
            String root = base.getCanonicalPath() + File.separator;
            String target = file.getCanonicalPath();
            if (!target.startsWith(root) || !file.isFile()) throw new FileNotFoundException("Not a downloaded file");
        } catch (java.io.IOException e) {
            throw new FileNotFoundException("Bad path");
        }
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public String getType(Uri uri) {
        return "application/vnd.android.package-archive";
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection,
                                  String[] selectionArgs, String sortOrder) { return null; }

    @Override public Uri insert(Uri uri, ContentValues values) { return null; }

    @Override public int delete(Uri uri, String selection, String[] args) { return 0; }

    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { return 0; }
}
