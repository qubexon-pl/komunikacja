package app.podavo.voyage;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Trip photos as links to the gallery (GalleryRefPlugin.java); registered before the bridge starts.
        registerPlugin(GalleryRefPlugin.class);
        // Location for the trip's participants while the app is closed (TripTrackerPlugin.java).
        registerPlugin(TripTrackerPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
