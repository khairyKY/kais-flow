package com.kaisflow.garden;
import java.net.URI;
import java.util.Locale;

/** Only an invitation code becomes an in-app route. OAuth links keep their existing handlers. */
public final class SharingLink {
    private SharingLink() {}
    public static String route(String raw) {
        if (raw == null) return null;
        try {
            URI uri = new URI(raw);
            if (!"kaisflow".equalsIgnoreCase(uri.getScheme()) || !"join".equalsIgnoreCase(uri.getHost())) return null;
            String path = uri.getRawPath();
            if (path == null || !path.matches("/[A-Za-z2-9]{8}/?")) return null;
            return "/join/" + path.substring(1,9).toUpperCase(Locale.ROOT);
        } catch (Exception invalid) { return null; }
    }
}
