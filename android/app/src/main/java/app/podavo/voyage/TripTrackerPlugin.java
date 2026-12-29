package app.podavo.voyage;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Sending the person's location while the app is closed (assets/app.native.js: ONWARD.track, assets/app.js: syncBackground).
 *
 *   allow()    asks for the location permission and, on Android 13+, for notifications; {location: whether it may start}
 *   start({trips: [{owner, tid, until}], history, base, token, title, text, stopLabel})  starts TripTrackerService or gives
 *              a running one the new list; {running}
 *   stop()     stops it
 *   status()   {running, stopped}: stopped once, after the person pressed "Stop" in the notification
 */
@CapacitorPlugin(
    name = "TripTracker",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" })
    }
)
public class TripTrackerPlugin extends Plugin {

    static boolean hasLocation(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void allow(PluginCall call) {
        if (hasLocation(getContext())) askNotifications(call);
        else requestPermissionForAlias("location", call, "locationAnswered");
    }

    @PermissionCallback
    private void locationAnswered(PluginCall call) {
        if (hasLocation(getContext())) askNotifications(call);
        else answer(call, false);
    }

    // Without this permission the service still works; only its notification stays hidden in the notification shade.
    private void askNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) answer(call, true);
        else requestPermissionForAlias("notifications", call, "notificationsAnswered");
    }

    @PermissionCallback
    private void notificationsAnswered(PluginCall call) {
        answer(call, true);
    }

    private void answer(PluginCall call, boolean location) {
        JSObject ret = new JSObject();
        ret.put("location", location);
        call.resolve(ret);
    }

    @PluginMethod
    public void start(PluginCall call) {
        JSArray trips = call.getArray("trips", new JSArray());
        String base = call.getString("base", "");
        String token = call.getString("token", "");
        boolean can = trips != null && trips.length() > 0 && base != null && base.startsWith("https://") && token != null && !token.isEmpty() && hasLocation(getContext());
        if (can) {
            Intent intent = new Intent(getContext(), TripTrackerService.class)
                .putExtra(TripTrackerService.TRIPS, trips.toString())
                .putExtra(TripTrackerService.BASE, base)
                .putExtra(TripTrackerService.TOKEN, token)
                .putExtra(TripTrackerService.HISTORY, Boolean.TRUE.equals(call.getBoolean("history", false)))
                .putExtra(TripTrackerService.TITLE, call.getString("title", ""))
                .putExtra(TripTrackerService.TEXT, call.getString("text", ""))
                .putExtra(TripTrackerService.STOP_LABEL, call.getString("stopLabel", "Stop"));
            try {
                ContextCompat.startForegroundService(getContext(), intent);
            } catch (Exception e) { // Android refuses while the app is not on screen; the next opening starts it
                can = false;
            }
        }
        JSObject ret = new JSObject();
        ret.put("running", can);
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getContext().stopService(new Intent(getContext(), TripTrackerService.class));
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("running", TripTrackerService.running);
        ret.put("stopped", TripTrackerService.takeStopped(getContext()));
        call.resolve(ret);
    }
}
