package app.podavo.voyage;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;

/**
 * Trip photos as links to the phone's gallery instead of copies inside the app (assets/app.native.js, app.photos.js).
 *
 *   pick({multiple})  the system photo picker; each picked photo's content:// address is kept readable after a restart
 *                     (a persisted read grant), so the app stores only a small preview and the address.
 *   capture()         the camera app writes the shot straight into the gallery (DCIM/Podavo); returns its address.
 *                     Android 10 and newer only; older phones use the Capacitor Camera plugin as before.
 *   check({uris})     which addresses can still be read: false once the photo was deleted from the gallery.
 *   release({uri})    gives up the read grant when the photo is removed from the app.
 *
 * The web page reads a photo with fetch(Capacitor.convertFileSrc(uri)): Capacitor's local server opens content://
 * addresses itself.
 */
@CapacitorPlugin(name = "GalleryRef")
public class GalleryRefPlugin extends Plugin {

    private static final int MAX_PICK = 50;
    private String captureUri = null;

    @PluginMethod
    public void pick(PluginCall call) {
        boolean multiple = Boolean.TRUE.equals(call.getBoolean("multiple", false));
        Intent intent;
        if (Build.VERSION.SDK_INT >= 33) {
            intent = new Intent(MediaStore.ACTION_PICK_IMAGES);
            intent.setType("image/*");
            if (multiple) intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, Math.min(MAX_PICK, MediaStore.getPickImagesMaxLimit()));
        } else {
            // The document picker hands out addresses whose read grant can be persisted, on every Android version.
            intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("image/*");
            intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple);
        }
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSArray photos = new JSArray();
        Intent data = result.getData();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            List<Uri> uris = new ArrayList<>();
            if (data.getClipData() != null) {
                for (int i = 0; i < data.getClipData().getItemCount(); i++) uris.add(data.getClipData().getItemAt(i).getUri());
            } else if (data.getData() != null) {
                uris.add(data.getData());
            }
            ContentResolver resolver = getContext().getContentResolver();
            for (Uri uri : uris) {
                if (uri == null) continue;
                boolean kept;
                try {
                    resolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    kept = true;
                } catch (Exception e) {
                    kept = false; // readable only until the app is closed: the app keeps its own copy instead
                }
                JSObject o = new JSObject();
                o.put("uri", uri.toString());
                o.put("persisted", kept);
                o.put("type", resolver.getType(uri));
                photos.put(o);
            }
        }
        JSObject ret = new JSObject();
        ret.put("photos", photos);
        call.resolve(ret);
    }

    @PluginMethod
    public void capture(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29) {
            call.unavailable("Needs Android 10");
            return;
        }
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, "Podavo_" + System.currentTimeMillis() + ".jpg");
        values.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DCIM + "/Podavo");
        Uri uri;
        try {
            uri = resolver.insert(MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values);
        } catch (Exception e) {
            uri = null;
        }
        if (uri == null) {
            call.reject("Could not create the gallery entry");
            return;
        }
        captureUri = uri.toString();
        Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        intent.putExtra(MediaStore.EXTRA_OUTPUT, uri);
        intent.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivityForResult(call, intent, "captured");
        } catch (Exception e) {
            discard(uri);
            captureUri = null;
            call.reject("No camera app");
        }
    }

    @ActivityCallback
    private void captured(PluginCall call, ActivityResult result) {
        if (call == null) return;
        String s = captureUri;
        captureUri = null;
        if (s == null) {
            call.reject("Camera result lost");
            return;
        }
        Uri uri = Uri.parse(s);
        if (result.getResultCode() != Activity.RESULT_OK || size(uri) <= 0) {
            discard(uri); // cancelled: no empty picture left in the gallery
            call.reject("User cancelled photos app");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("uri", s);
        ret.put("persisted", true); // the app's own gallery entry: readable for as long as the app is installed
        ret.put("type", "image/jpeg");
        call.resolve(ret);
    }

    @PluginMethod
    public void check(PluginCall call) {
        JSArray uris = call.getArray("uris", new JSArray());
        getBridge().execute(() -> {
            JSObject exists = new JSObject();
            for (int i = 0; i < uris.length(); i++) {
                String s = uris.optString(i, "");
                if (s.isEmpty()) continue;
                exists.put(s, size(Uri.parse(s)) >= 0);
            }
            JSObject ret = new JSObject();
            ret.put("exists", exists);
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void release(PluginCall call) {
        String s = call.getString("uri", "");
        try {
            if (s != null && !s.isEmpty()) getContext().getContentResolver().releasePersistableUriPermission(Uri.parse(s), Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception e) {
            // the app's own camera shots have no grant to give up
        }
        call.resolve();
    }

    /** The file's size, or -1 when it cannot be opened (deleted, or no longer allowed). */
    private long size(Uri uri) {
        try (ParcelFileDescriptor fd = getContext().getContentResolver().openFileDescriptor(uri, "r")) {
            return fd == null ? -1 : fd.getStatSize();
        } catch (Exception e) {
            return -1;
        }
    }

    private void discard(Uri uri) {
        try {
            getContext().getContentResolver().delete(uri, null, null);
        } catch (Exception e) {
            // nothing to clean up
        }
    }
}
