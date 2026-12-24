package com.mydentalplatform.preview;

import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.util.Collections;

public class MainActivity extends BridgeActivity {
    private static boolean trusted(Uri uri) {
        return uri != null && PreviewOrigin.matches(uri.getScheme(), uri.getEncodedAuthority());
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (bridge == null) return; // Preserve Capacitor's missing-WebView screen.
        WebView web = bridge.getWebView();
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
}
