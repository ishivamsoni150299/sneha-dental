package com.mydentalplatform.preview;

import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.util.Collections;

public class MainActivity extends BridgeActivity {
    private boolean securedForPause;

    @Override
    public void onPause() {
        // Older releases lack a Recents-only switch. Never clear another policy's flag.
        if (Build.VERSION.SDK_INT < 33 &&
            (getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) == 0) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            securedForPause = true;
        }
        super.onPause();
    }

    @Override
    public void onResume() {
        super.onResume();
        if (securedForPause) {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
            securedForPause = false;
        }
    }

    private static boolean trusted(Uri uri) {
        return uri != null && PreviewOrigin.matches(uri.getScheme(), uri.getEncodedAuthority());
    }

    @Override
    protected void onCreate(Bundle state) {
        registerPlugin(MobileCheckPlugin.class);
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
        if (bridge == null) return; // Preserve Capacitor's missing-WebView screen.
        WebView web = bridge.getWebView();
        // Keep Capacitor permission/plugin state, but never restore page history or form
        // state from the view hierarchy ahead of the web session and pending-exit checks.
        web.setSaveEnabled(false);
        web.setSaveFromParentEnabled(false);
        applyKeyboardInsets(web);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);

        bridge.setWebViewClient(new BridgeWebViewClient(bridge) {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (trusted(url) && url.getEncodedPath().startsWith("/api/")) {
                    // Let WebView's HTTPS stack handle cookies, headers, streams and POST bodies.
                    if (!request.isForMainFrame()) return null;
                    return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden",
                        Collections.emptyMap(), new ByteArrayInputStream(new byte[0]));
                }
                return super.shouldInterceptRequest(view, request);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.isForMainFrame() || shouldOverrideUrlLoading(view, request.getUrl().toString());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                Uri uri = Uri.parse(url);
                if (trusted(uri)) return uri.getPath().startsWith("/api/") || bridge.launchIntent(uri);
                if (("https".equals(uri.getScheme()) && !"mydentalplatform.com".equals(uri.getHost()))
                    || "tel".equals(uri.getScheme()) || "mailto".equals(uri.getScheme())) {
                    return bridge.launchIntent(uri);
                }
                return true;
            }
        });

        web.setWebChromeClient(new BridgeWebChromeClient(bridge) {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                if (!trusted(request.getOrigin())) { request.deny(); return; }
                for (String resource : request.getResources()) {
                    if (!PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)
                        && !PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) {
                        request.deny();
                        return;
                    }
                }
                super.onPermissionRequest(request);
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (trusted(Uri.parse(origin))) super.onGeolocationPermissionsShowPrompt(origin, callback);
                else callback.invoke(origin, false, false);
            }
        });
    }

    private void applyKeyboardInsets(WebView web) {
        // On Android 15+ the app draws edge to edge. Capacitor 7's auto margins only
        // include the system bars and cutout. The IME overlaps the bottom bar.
        ViewCompat.setOnApplyWindowInsetsListener(web, (view, insets) -> {
            boolean visible = insets.isVisible(WindowInsetsCompat.Type.ime());
            web.evaluateJavascript("document.documentElement?.toggleAttribute('data-ime'," + visible + ")", null);
            if (Build.VERSION.SDK_INT < 35) return insets; // adjustResize handles older windows.
            Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            ViewGroup.MarginLayoutParams params = (ViewGroup.MarginLayoutParams) view.getLayoutParams();
            if (params.leftMargin != safe.left || params.topMargin != safe.top
                || params.rightMargin != safe.right || params.bottomMargin != safe.bottom) {
                params.setMargins(safe.left, safe.top, safe.right, safe.bottom);
                view.setLayoutParams(params);
            }
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(web);
    }
}
