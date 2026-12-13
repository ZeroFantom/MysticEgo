package ru.isdarkline.mysticego;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;

/** Only the provisioned Orchestra can resolve a private device locator to a Local origin. */
final class MobileWorkplaceProfile {
    private MobileWorkplaceProfile() {}

    static boolean validKey(String key) {
        return key != null && key.matches("[a-f0-9]{64}");
    }

    static String locator(String key) throws NoSuchAlgorithmException {
        if (!validKey(key)) throw new IllegalArgumentException("Invalid enrollment");
        byte[] value = ("mysticego-workplace-discovery-v1:" + key).getBytes(StandardCharsets.US_ASCII);
        StringBuilder result = new StringBuilder(64);
        for (byte item : MessageDigest.getInstance("SHA-256").digest(value))
            result.append(String.format(Locale.ROOT, "%02X", item));
        return result.toString();
    }

    static boolean trustedOrigin(String origin) {
        if (origin == null || origin.length() > 270) return false;
        try {
            URI uri = URI.create(origin);
            String host = uri.getHost();
            return host != null && host.length() <= 253 && host.matches("(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}")
                && origin.equals("https://" + host) && !origin.equals(MobileRoutes.ORIGIN);
        } catch (IllegalArgumentException invalid) { return false; }
    }

    static boolean sameOrigin(String origin, String url) {
        if (!trustedOrigin(origin) || url == null) return false;
        try {
            URI uri = URI.create(url);
            return uri.getUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443)
                && "https".equals(uri.getScheme()) && origin.equals("https://" + uri.getHost());
        } catch (IllegalArgumentException invalid) { return false; }
    }
}
