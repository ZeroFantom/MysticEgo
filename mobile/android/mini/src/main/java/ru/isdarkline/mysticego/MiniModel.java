package ru.isdarkline.mysticego;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Only the local, self-contained VRM subset. The caller owns the returned cache file. */
final class MiniModel {
    final File file;
    final String fingerprint;

    private MiniModel(File file, byte[] hash) {
        this.file = file;
        StringBuilder id = new StringBuilder(16);
        for (int i = 0; i < 8; ++i)
            id.append(Character.forDigit((hash[i] & 255) >> 4, 16)).append(Character.forDigit(hash[i] & 15, 16));
        fingerprint = id.toString();
    }

    static MiniModel copy(InputStream in, File cacheDir) throws IOException {
        MessageDigest sha;
        try { sha = MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException e) { throw new IOException(e); }
        require(in != null && cacheDir != null && cacheDir.isDirectory());
        File tmp = File.createTempFile("mini-", ".vrm", cacheDir);
        boolean accepted = false;
        try {
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                byte[] block = new byte[32768];
                int total = 0;
                for (int n; (n = in.read(block)) != -1;) {
                    total += n;
                    require(n > 0 && total <= 48 * 1024 * 1024);
                    sha.update(block, 0, n);
                    out.write(block, 0, n);
                }
            }
            try (RandomAccessFile glb = new RandomAccessFile(tmp, "r")) { validate(glb); }
            MiniModel result = new MiniModel(tmp, sha.digest());
            accepted = true;
            return result;
        } finally {
            if (!accepted) Files.deleteIfExists(tmp.toPath());
        }
    }

    private static void require(boolean valid) throws IOException {
        if (!valid) throw new IOException("Invalid or unsupported VRM");
    }

    private static void validate(RandomAccessFile glb) throws IOException {
        require(glb.readInt() == 0x676c5446 && Integer.reverseBytes(glb.readInt()) == 2);
        require(Integer.reverseBytes(glb.readInt()) == glb.length());
        int length = Integer.reverseBytes(glb.readInt());
        require(length > 0 && length <= 4 * 1024 * 1024 && length % 4 == 0
                && glb.readInt() == 0x4a534f4e && 28 + length < glb.length());
        byte[] bytes = new byte[length];
        glb.readFully(bytes);
        int binary = Integer.reverseBytes(glb.readInt());
        require(binary > 0 && binary % 4 == 0 && glb.readInt() == 0x42494e00);
        long base = glb.getFilePointer();
        require(base + binary == glb.length());
        Map<?, ?> root = new Json(StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString()).root();
        require("2.0".equals(map(root.get("asset")).get("version")));
        Map<?, ?> buffer = map(list(root.get("buffers"), 1).get(0));
        int size = integer(buffer.get("byteLength"), 1, binary);
        require(binary - size <= 3);
        glb.seek(base + size);
        for (int i = size; i < binary; ++i) require(glb.readByte() == 0);
        List<?> views = list(root.get("bufferViews"), 8192);
        for (Object value : views) {
            Map<?, ?> view = map(value);
            integer(view.get("buffer"), 0, 0);
            integer(view.get("byteLength"), 1, size - offset(view, size));
        }
        checkGeometry(root, views);
        checkRig(root);
        checkTextures(root, glb, base, size, views);
    }

    private static int offset(Map<?, ?> view, int size) throws IOException {
        return view.containsKey("byteOffset") ? integer(view.get("byteOffset"), 0, size) : 0;
    }

    // Sparse morph targets can allocate far more memory than their encoded byte ranges.
    private static void checkGeometry(Map<?, ?> root, List<?> views) throws IOException {
        List<?> accessors = list(root.get("accessors"), 8192);
        long total = 0;
        for (Object value : accessors) {
            Map<?, ?> item = map(value);
            int count = integer(item.get("count"), 1, 2_000_000);
            int width = componentSize(item, false);
            require(item.get("type") instanceof String);
            int fields = switch ((String) item.get("type")) {
                case "SCALAR" -> 1;
                case "VEC2" -> 2;
                case "VEC3" -> 3;
                case "VEC4" -> 4;
                case "MAT4" -> 16;
                default -> throw new IOException("Unknown accessor type");
            };
            int bytes = width * fields;
            total += (long) bytes * count;
            require(total <= 64 * 1024 * 1024);
            if (item.containsKey("bufferView")) checkRange(item, views, count, bytes);
            if (item.containsKey("sparse")) {
                Map<?, ?> sparse = map(item.get("sparse"));
                int changes = integer(sparse.get("count"), 1, count);
                Map<?, ?> indices = map(sparse.get("indices"));
                checkRange(indices, views, changes, componentSize(indices, true));
                checkRange(map(sparse.get("values")), views, changes, bytes);
            }
        }
        for (Object mesh : list(root.get("meshes"), 512)) {
            for (Object value : list(map(mesh).get("primitives"), 512)) {
                Map<?, ?> primitive = map(value);
                Map<?, ?> attributes = map(primitive.get("attributes"));
                require(attributes.containsKey("POSITION"));
                for (Object index : attributes.values()) integer(index, 0, accessors.size() - 1);
                if (primitive.containsKey("indices")) integer(primitive.get("indices"), 0, accessors.size() - 1);
            }
        }
    }

    private static int componentSize(Map<?, ?> item, boolean index) throws IOException {
        int type = integer(item.get("componentType"), 5120, 5126);
        if (index) require(type == 5121 || type == 5123 || type == 5125);
        require(type != 5124);
        return type <= 5121 ? 1 : type <= 5123 ? 2 : 4;
    }

    private static void checkRange(Map<?, ?> item, List<?> views, int count, int bytes) throws IOException {
        Map<?, ?> view = map(views.get(integer(item.get("bufferView"), 0, views.size() - 1)));
        int length = integer(view.get("byteLength"), 1, Integer.MAX_VALUE);
        int stride = view.containsKey("byteStride") ? integer(view.get("byteStride"), bytes, 252) : bytes;
        require(offset(item, length) + (count - 1L) * stride + bytes <= length);
    }

    private static void checkRig(Map<?, ?> root) throws IOException {
        Map<?, ?> extensions = map(root.get("extensions"));
        boolean modern = extensions.containsKey("VRMC_vrm");
        require(modern != extensions.containsKey("VRM"));
        Map<?, ?> vrm = map(extensions.get(modern ? "VRMC_vrm" : "VRM"));
        map(vrm.get("meta"));
        Object version = vrm.get("specVersion");
        if (modern) require("1.0".equals(version));
        else if (vrm.containsKey("specVersion")) require(version instanceof String && ((String) version).matches("0\\.[0-9]+"));
        List<?> nodes = list(root.get("nodes"), 2048);
        List<?> meshes = list(root.get("meshes"), 512);
        int[] parents = new int[nodes.size()];
        for (int i = 0; i < nodes.size(); ++i) {
            Map<?, ?> item = map(nodes.get(i));
            if (item.containsKey("mesh")) integer(item.get("mesh"), 0, meshes.size() - 1);
            if (item.containsKey("children")) for (Object child : list(item.get("children"), nodes.size())) {
                int index = integer(child, 0, nodes.size() - 1);
                require(parents[index] == 0);
                parents[index] = i + 1;
            }
        }
        for (int parent : parents) {
            int depth = 0;
            while (parent != 0) {
                require(++depth <= 128);
                parent = parents[parent - 1];
            }
        }
        List<?> scenes = list(root.get("scenes"), 64);
        if (root.containsKey("scene")) integer(root.get("scene"), 0, scenes.size() - 1);
        for (Object scene : scenes) {
            for (Object index : list(map(scene).get("nodes"), nodes.size()))
                require(parents[integer(index, 0, nodes.size() - 1)] == 0);
        }
        Object bones = map(vrm.get("humanoid")).get("humanBones");
        Map<?, ?> rig;
        if (modern) rig = map(bones);
        else {
            Map<String, Object> legacy = new HashMap<>();
            for (Object item : list(bones, 128)) {
                Object name = map(item).get("bone");
                require(name instanceof String && legacy.put((String) name, item) == null);
            }
            rig = legacy;
        }
        require(rig.containsKey("hips") && rig.containsKey("head") && rig.size() <= 128);
        for (Object entry : rig.values()) integer(map(entry).get("node"), 0, nodes.size() - 1);
    }

    private static void checkTextures(Map<?, ?> root, RandomAccessFile glb, long base,
                                      int size, List<?> views) throws IOException {
        List<?> images = root.containsKey("images") ? list(root.get("images"), 64) : Collections.emptyList();
        long pixels = 0;
        for (Object item : images) {
            Map<?, ?> image = map(item);
            Map<?, ?> view = map(views.get(integer(image.get("bufferView"), 0, views.size() - 1)));
            int bytes = integer(view.get("byteLength"), 24, 16 * 1024 * 1024);
            glb.seek(base + offset(view, size));
            long end = glb.getFilePointer() + bytes;
            if ("image/png".equals(image.get("mimeType"))) {
                require(glb.readLong() == 0x89504e470d0a1a0aL && glb.readInt() == 13 && glb.readInt() == 0x49484452);
                pixels += area(glb.readInt(), glb.readInt());
                require(bytes >= 57);
                glb.seek(end - 12);
                require(glb.readInt() == 0 && glb.readLong() == 0x49454e44ae426082L);
            } else {
                require("image/jpeg".equals(image.get("mimeType")));
                pixels += jpegArea(glb, end);
                glb.seek(end - 2);
                require(glb.readUnsignedShort() == 0xffd9);
            }
            require(pixels <= 32L * 1024 * 1024);
        }
        if (root.containsKey("textures")) for (Object item : list(root.get("textures"), 64)) {
            integer(map(item).get("source"), 0, images.size() - 1);
        }
    }

    private static int area(int width, int height) throws IOException {
        require(width > 0 && width <= 4096 && height > 0 && height <= 4096);
        return width * height;
    }

    private static int jpegArea(RandomAccessFile in, long end) throws IOException {
        require(in.readUnsignedShort() == 0xffd8);
        for (int i = 0; i < 256 && in.getFilePointer() + 4 <= end; ++i) {
            require(in.readUnsignedByte() == 0xff);
            int marker = in.readUnsignedByte();
            int len = in.readUnsignedShort();
            long next = in.getFilePointer() + len - 2;
            require(len >= 2 && next <= end && marker != 0xda && marker != 0xd9);
            if (marker == 0xc0 || marker == 0xc1 || marker == 0xc2) {
                require(len >= 8 && in.readUnsignedByte() == 8);
                return area(in.readUnsignedShort(), in.readUnsignedShort());
            }
            in.seek(next);
        }
        throw new IOException("Missing JPEG dimensions");
    }

    private static Map<?, ?> map(Object value) throws IOException {
        require(value instanceof Map);
        return (Map<?, ?>) value;
    }

    private static List<?> list(Object value, int max) throws IOException {
        require(value instanceof List);
        List<?> result = (List<?>) value;
        require(!result.isEmpty() && result.size() <= max);
        return result;
    }

    private static int integer(Object value, int min, int max) throws IOException {
        require(value instanceof Long && (long) value >= min && (long) value <= max);
        return ((Long) value).intValue();
    }

    // Reject duplicate keys, escaped URI fields and excessive nesting before any model loader.
    // The same limits and strict JSON syntax apply on Android and in plain JVM tests.
    private static final class Json {
        private static final Pattern NUMBER = Pattern.compile("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?");
        private final String text;
        private final Matcher number;
        private int pos, count;

        Json(String text) {
            this.text = text;
            number = NUMBER.matcher(text);
        }

        Map<?, ?> root() throws IOException {
            Map<?, ?> result = map(value(0));
            spaces();
            require(pos == text.length());
            return result;
        }

        private void spaces() {
            while (pos < text.length() && " \t\r\n".indexOf(text.charAt(pos)) >= 0) ++pos;
        }

        private boolean take(char c) {
            spaces();
            if (pos == text.length() || text.charAt(pos) != c) return false;
            ++pos;
            return true;
        }

        private Object value(int depth) throws IOException {
            require(depth <= 32 && ++count <= 200_000);
            if (take('{')) {
                Map<String, Object> object = new HashMap<>();
                if (!take('}')) {
                    do {
                        String key = string();
                        // VRM license and author URLs are inert metadata, never glTF resources.
                        require(!key.equalsIgnoreCase("uri") && !key.equalsIgnoreCase("path")
                                && !key.equalsIgnoreCase("url") && !object.containsKey(key) && take(':'));
                        object.put(key, value(depth + 1));
                    } while (take(','));
                    require(take('}'));
                }
                return object;
            }
            if (take('[')) {
                List<Object> array = new ArrayList<>();
                if (!take(']')) {
                    do { array.add(value(depth + 1)); } while (take(','));
                    require(take(']'));
                }
                return array;
            }
            require(pos < text.length());
            if (text.charAt(pos) == '"') return string();
            if (text.startsWith("true", pos)) { pos += 4; return true; }
            if (text.startsWith("false", pos)) { pos += 5; return false; }
            if (text.startsWith("null", pos)) { pos += 4; return null; }
            require(number.region(pos, text.length()).lookingAt() && number.end() - pos <= 64);
            String raw = number.group();
            pos = number.end();
            try {
                if (raw.indexOf('.') < 0 && raw.indexOf('e') < 0 && raw.indexOf('E') < 0) return Long.valueOf(raw);
                double result = Double.parseDouble(raw);
                require(Double.isFinite(result));
                return result;
            } catch (NumberFormatException e) { throw new IOException("Invalid JSON number"); }
        }

        private String string() throws IOException {
            require(take('"'));
            StringBuilder result = new StringBuilder();
            while (pos < text.length() && result.length() <= 65536) {
                char c = text.charAt(pos++);
                if (c == '"') return result.toString();
                require(c >= 32);
                if (c == '\\') {
                    require(pos < text.length());
                    char escape = text.charAt(pos++);
                    if (escape == 'u') {
                        require(pos + 4 <= text.length());
                        int code = 0;
                        for (int i = 0; i < 4; ++i) {
                            char hex = text.charAt(pos++);
                            int digit = Character.digit(hex, 16);
                            require(hex < 128 && digit >= 0);
                            code = 16 * code + digit;
                        }
                        c = (char) code;
                    } else {
                        int index = "\"\\/bfnrt".indexOf(escape);
                        require(index >= 0);
                        c = "\"\\/\b\f\n\r\t".charAt(index);
                    }
                }
                result.append(c);
            }
            throw new IOException("Invalid JSON string");
        }
    }
}
