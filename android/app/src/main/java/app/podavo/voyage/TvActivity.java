package app.podavo.voyage;

import android.annotation.SuppressLint;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;

/**
 * Voyage on Android TV and Google TV: what opens from the TV's home screen (LEANBACK_LAUNCHER in the manifest). It shows
 * the website's TV page (assets/app.tv.js), made for a remote, instead of the phone app. The page is always the current
 * one from the server, and the session is the page's own cookie, kept between starts.
 */
public class TvActivity extends AppCompatActivity {
    private WebView web;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        final String address = getString(R.string.tv_url);
        final String host = Uri.parse(address).getHost();
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(234, 242, 251));
        web.getSettings().setJavaScriptEnabled(true);
        // The page sets its own sizes from the screen's width; the TV's text size must not change them.
        web.getSettings().setTextZoom(100);
        web.setWebViewClient(new WebViewClient() {
            // Nothing but Voyage opens here.
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri to = request.getUrl();
                return !("https".equals(to.getScheme()) && host != null && host.equals(to.getHost()));
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame()) return;
                String page = "<body style='margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#EAF2FB;color:#14233D;font:3vw sans-serif'>"
                    + "<p>" + getString(R.string.tv_offline) + "</p><a autofocus style='padding:1vw 2vw;border-radius:1vw;background:#173B70;color:#fff;text-decoration:none' href='" + address + "'>"
                    + getString(R.string.tv_retry) + "</a></body>";
                view.loadDataWithBaseURL(null, page, "text/html", "utf-8", null);
            }
        });
        setContentView(web);
        // Back on the remote: one screen back in the page, and out of the app from the first one.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web.canGoBack()) web.goBack(); else finish();
            }
        });
        web.loadUrl(address);
        web.requestFocus();
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
