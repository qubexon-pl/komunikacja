package app.podavo.voyage;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Sends the person's position once a minute to the trips on which somebody may see it, also when the app is closed
 * (removed from the recent apps). The same request the page sends: PUT /api/trips/{owner}/{trip}/location.
 *
 * It ends by itself: when the last trip's sharing time is over, when the server says sharing is off (409, 404) or the
 * session is gone (401), and when the person presses "Stop" in the notification. After a restart of the phone it runs
 * again once the app is opened. The session token stays in memory (the start intent); it is never written to disk.
 */
public class TripTrackerService extends Service implements LocationListener {

    static final String TRIPS = "trips", BASE = "base", TOKEN = "token", HISTORY = "history", TITLE = "title", TEXT = "text", STOP_LABEL = "stopLabel";
    static final String ACTION_STOP = "app.podavo.voyage.STOP_TRACKING";
    static volatile boolean running = false;

    private static final String TAG = "TripTracker";
    private static final String CHANNEL = "trip-location";
    private static final String PREFS = "trip-tracker";
    private static final int NOTIFICATION = 4107;
    private static final long EVERY_MS = 60_000;

    private static final class Trip {
        final String owner, tid;
        final long until;

        Trip(String owner, String tid, long until) {
            this.owner = owner;
            this.tid = tid;
            this.until = until;
        }
    }

    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private volatile List<Trip> trips = new ArrayList<>();
    private volatile String base = "", token = "";
    private volatile boolean history = false;
    private boolean listening = false;
    private long sentAt = 0;
    private Location sent = null;

    /** Whether "Stop" was pressed in the notification since the last call. */
    static boolean takeStopped(Context context) {
        boolean stopped = context.getSharedPreferences(PREFS, MODE_PRIVATE).getBoolean("stopped", false);
        if (stopped) context.getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove("stopped").apply();
        return stopped;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean("stopped", true).apply();
            stopSelf();
            return START_NOT_STICKY;
        }
        if (intent == null || !foreground(intent)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        base = text(intent, BASE);
        token = text(intent, TOKEN);
        history = intent.getBooleanExtra(HISTORY, false);
        trips = parse(text(intent, TRIPS));
        if (live().isEmpty()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        listen();
        return START_REDELIVER_INTENT; // after Android frees memory the same trips are followed again, where it allows it
    }

    private static String text(Intent intent, String key) {
        String s = intent.getStringExtra(key);
        return s == null ? "" : s;
    }

    private boolean foreground(Intent intent) {
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel channel = new NotificationChannel(CHANNEL, text(intent, TITLE), NotificationManager.IMPORTANCE_LOW);
                channel.setShowBadge(false);
                getSystemService(NotificationManager.class).createNotificationChannel(channel);
            }
            PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            PendingIntent stop = PendingIntent.getService(this, 1, new Intent(this, TripTrackerService.class).setAction(ACTION_STOP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification notification = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_location)
                .setContentTitle(text(intent, TITLE))
                .setContentText(text(intent, TEXT))
                .setContentIntent(open)
                .addAction(0, text(intent, STOP_LABEL), stop)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .build();
            ServiceCompat.startForeground(this, NOTIFICATION, notification, Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0);
            return true;
        } catch (Exception e) { // no location permission any more, or Android restarted the service in the background
            Log.w(TAG, "Not started: " + e.getMessage());
            return false;
        }
    }

    private static List<Trip> parse(String json) {
        List<Trip> out = new ArrayList<>();
        try {
            JSONArray list = new JSONArray(json);
            for (int i = 0; i < list.length(); i++) {
                JSONObject t = list.getJSONObject(i);
                out.add(new Trip(t.getString("owner"), t.getString("tid"), millis(t.getString("until"))));
            }
        } catch (Exception e) {
            Log.w(TAG, "Unreadable trips: " + e.getMessage());
        }
        return out;
    }

    private static long millis(String iso) throws java.text.ParseException {
        if (Build.VERSION.SDK_INT >= 26) return Instant.parse(iso).toEpochMilli();
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", java.util.Locale.US);
        f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return f.parse(iso.substring(0, 19)).getTime();
    }

    private List<Trip> live() {
        List<Trip> out = new ArrayList<>();
        for (Trip t : trips) if (t.until > System.currentTimeMillis()) out.add(t);
        return out;
    }

    private void listen() {
        if (listening) return;
        LocationManager manager = (LocationManager) getSystemService(LOCATION_SERVICE);
        List<String> providers = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= 31 && manager.hasProvider(LocationManager.FUSED_PROVIDER)) {
            providers.add(LocationManager.FUSED_PROVIDER); // the system picks GPS, Wi-Fi or mobile network
        } else {
            boolean fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            for (String p : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER }) {
                if (manager.getAllProviders().contains(p) && (fine || !p.equals(LocationManager.GPS_PROVIDER))) providers.add(p);
            }
        }
        for (String p : providers) {
            try {
                manager.requestLocationUpdates(p, EVERY_MS, 0f, this, Looper.getMainLooper());
                listening = true;
            } catch (SecurityException | IllegalArgumentException e) {
                Log.w(TAG, p + ": " + e.getMessage());
            }
        }
        if (!listening) stopSelf();
    }

    @Override
    public void onLocationChanged(Location at) {
        long now = SystemClock.elapsedRealtime();
        if (sent != null) {
            if (now - sentAt < EVERY_MS - 10_000) return;
            // A rough network position does not replace a fresh, exact one from GPS.
            if (now - sentAt < 2 * EVERY_MS && at.getAccuracy() > 200 && at.getAccuracy() > 4 * sent.getAccuracy()) return;
        }
        if (live().isEmpty()) {
            stopSelf();
            return;
        }
        sentAt = now;
        sent = at;
        double lat = at.getLatitude(), lon = at.getLongitude();
        float accuracy = at.hasAccuracy() ? at.getAccuracy() : -1;
        network.execute(() -> send(lat, lon, accuracy));
    }

    private void send(double lat, double lon, float accuracy) {
        List<Trip> all = trips;
        List<Trip> gone = new ArrayList<>();
        for (Trip trip : live()) {
            int status = put(trip, lat, lon, accuracy);
            if (status == 401) {
                stopSelf();
                return;
            }
            if (status == 404 || status == 409) gone.add(trip);
        }
        if (gone.isEmpty() || trips != all) return; // a newer list arrived meanwhile
        List<Trip> left = new ArrayList<>(all);
        left.removeAll(gone);
        trips = left;
        if (live().isEmpty()) stopSelf();
    }

    /** The answer's status, or 0 without a connection (the next minute tries again). */
    private int put(Trip trip, double lat, double lon, float accuracy) {
        HttpURLConnection c = null;
        try {
            JSONObject body = new JSONObject().put("lat", lat).put("lon", lon).put("history", history);
            if (accuracy >= 0) body.put("accuracy", (double) accuracy);
            c = (HttpURLConnection) new URL(base + "/api/trips/" + trip.owner + "/" + java.net.URLEncoder.encode(trip.tid, "UTF-8") + "/location").openConnection();
            c.setRequestMethod("PUT");
            c.setConnectTimeout(15_000);
            c.setReadTimeout(20_000);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Authorization", "Bearer " + token);
            c.setRequestProperty("Origin", "https://localhost"); // the app's own origin, as its web view sends it
            try (OutputStream out = c.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            return c.getResponseCode();
        } catch (Exception e) {
            return 0;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    // Before Android 11 these have no default implementation in the system.
    @Override
    public void onProviderEnabled(String provider) {}

    @Override
    public void onProviderDisabled(String provider) {}

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    @Override
    public void onDestroy() {
        running = false;
        ((LocationManager) getSystemService(LOCATION_SERVICE)).removeUpdates(this);
        network.shutdown();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
