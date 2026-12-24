package com.mydentalplatform.preview;

/** No subdomains, credentials, arbitrary ports or encoded authority aliases. */
final class PreviewOrigin {
    private PreviewOrigin() {}

    static boolean matches(String scheme, String authority) {
        return "https".equals(scheme) &&
            ("mydentalplatform.com".equals(authority) || "mydentalplatform.com:443".equals(authority));
    }
}
