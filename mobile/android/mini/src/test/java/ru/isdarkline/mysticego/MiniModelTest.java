package ru.isdarkline.mysticego;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import java.util.Locale;

import static org.junit.Assert.*;

public class MiniModelTest {
    @Rule public final TemporaryFolder cache = new TemporaryFolder();
    private static final String MODERN = """
            "VRMC_vrm":{"specVersion":"1.0","meta":{"licenseUrl":"https://vrm.dev/licenses/1.0/"},
            "humanoid":{"humanBones":{"hips":{"node":0},"head":{"node":1}}}}
            """;
    private static final String LEGACY = """
            "VRM":{"specVersion":"0.0","meta":{},
            "humanoid":{"humanBones":[{"bone":"hips","node":0},{"bone":"head","node":1}]}}
            """;
    private static final byte[] PNG = Base64.getDecoder().decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
    private static final String JSON = """
            {"asset":{"version":"2.0"},"extensions":{%s},
             "nodes":[{"children":[1]},{"mesh":0}],"scenes":[{"nodes":[0]}],"scene":0,
             "meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],
             "buffers":[{"byteLength":104}],
             "bufferViews":[{"buffer":0,"byteLength":36},{"buffer":0,"byteOffset":36,"byteLength":68}],
             "accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3"}],
             "textures":[{"source":0}],"images":[{"bufferView":1,"mimeType":"image/png"}]}
            """;
    private static final String SOURCE = String.format(Locale.ROOT, JSON, MODERN);

    private static byte[] glb(String json) {
        byte[] text = json.getBytes(StandardCharsets.UTF_8);
        int length = (text.length + 3) & ~3;
        ByteBuffer data = ByteBuffer.allocate(28 + length + 104).order(ByteOrder.LITTLE_ENDIAN);
        data.putInt(0x46546c67).putInt(2).putInt(data.capacity()).putInt(length).putInt(0x4e4f534a).put(text);
        while (data.position() < 20 + length) data.put((byte) ' ');
        return data.putInt(104).putInt(0x004e4942).put(new byte[36]).put(PNG).array();
    }

    private void reject(byte[] data) {
        assertThrows(IOException.class, () -> MiniModel.copy(new ByteArrayInputStream(data), cache.getRoot()));
        assertEquals(0, cache.getRoot().list().length);
    }

    @Test public void acceptsBothGenerationsAndHashesEntireOriginalFile() throws Exception {
        for (String extension : new String[]{LEGACY, MODERN}) {
            byte[] data = glb(String.format(Locale.ROOT, JSON, extension));
            ByteArrayInputStream input = new ByteArrayInputStream(data) {
                @Override public void close() { fail("The caller owns the stream"); }
            };
            MiniModel model = MiniModel.copy(input, cache.getRoot());
            assertEquals(cache.getRoot(), model.file.getParentFile());
            assertArrayEquals(data, Files.readAllBytes(model.file.toPath()));
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(data);
            assertEquals(String.format(Locale.ROOT, "%016x", ByteBuffer.wrap(digest).getLong()), model.fingerprint);
        }
    }

    @Test public void rejectsExternalResourcesDuplicateKeysAndInvalidJson() {
        for (String extra : new String[]{"\"uri\":\"../private.png\"", "\"u\\u0072i\":\"https://example.test/\"",
                "\"path\":\"/tmp/model\"", "\"uri\":\"data:image/png;base64,AAAA\"",
                "\"bufferView\":1", "\"bad\":1e999", "\"bad\":false,", "\"bad\":01",
                "\"bad\":" + "[".repeat(34) + "0" + "]".repeat(34)}) {
            reject(glb(SOURCE.replace("\"mimeType\"", extra + ",\"mimeType\"")));
        }
        reject(glb(SOURCE + "{}"));
        byte[] invalidUtf8 = glb(SOURCE);
        invalidUtf8[23] = (byte) 0xff;
        reject(invalidUtf8);
    }

    @Test public void rejectsTruncatedConflictingAndOversizedChunks() {
        byte[] data = glb(SOURCE);
        reject(new byte[0]);
        reject(Arrays.copyOf(data, data.length - 1));
        reject(Arrays.copyOf(data, data.length + 4));
        for (int offset : new int[]{0, 4, 8, 12, 16, data.length - 112, data.length - 108}) {
            byte[] changed = data.clone();
            changed[offset] ^= 1;
            reject(changed);
        }
        reject(glb(SOURCE + " ".repeat(4 * 1024 * 1024)));
        reject(glb(SOURCE.replace(MODERN, MODERN + "," + LEGACY)));
        reject(glb(SOURCE.replace("VRMC_vrm", "unknown")));
        reject(glb(SOURCE.replace("1.0\"", "2.0\"")));
        reject(glb(SOURCE.replace("\"node\":1", "\"node\":2")));
        reject(glb(SOURCE.replace("\"scene\":0", "\"scene\":1")));
        reject(glb(SOURCE.replace("\"bufferView\":0", "\"sparse\":{\"count\":4}")));
        reject(glb(SOURCE.replace("\"children\":[1]", "\"children\":[0]")));
        reject(glb(SOURCE.replace("\"byteOffset\":36", "\"byteOffset\":40")));
        reject(glb(SOURCE.replace("\"count\":3", "\"count\":4")));
        reject(glb(SOURCE.replace("\"count\":3", "\"count\":2147483647")));
    }

    @Test public void rejectsTextureSpoofAndPixelBombsBeforeDecoding() {
        reject(glb(SOURCE.replace("image/png", "image/jpeg")));
        reject(glb(SOURCE.replace("\"source\":0", "\"source\":1")));
        byte[] changed = glb(SOURCE);
        ByteBuffer.wrap(changed).putInt(changed.length - PNG.length + 16, 4097);
        reject(changed);
        String image = "{\"bufferView\":1,\"mimeType\":\"image/png\"}";
        changed = glb(SOURCE.replace(image, image + "," + image + "," + image));
        ByteBuffer.wrap(changed).putInt(changed.length - PNG.length + 16, 4096)
                .putInt(changed.length - PNG.length + 20, 4096);
        reject(changed);
    }

    @Test public void failedAndOversizedStreamsLeaveExistingModelUntouched() throws Exception {
        File existing = MiniModel.copy(new ByteArrayInputStream(glb(SOURCE)), cache.getRoot()).file;
        InputStream broken = new InputStream() {
            @Override public int read() throws IOException { throw new IOException("disconnected"); }
        };
        assertThrows(IOException.class, () -> MiniModel.copy(broken, cache.getRoot()));
        InputStream oversized = new InputStream() {
            int remaining = 48 * 1024 * 1024 + 1;
            @Override public int read() { throw new AssertionError("bulk read expected"); }
            @Override public int read(byte[] b, int off, int len) {
                if (remaining <= 0) throw new AssertionError("limit should stop reads");
                int n = Math.min(remaining, len);
                remaining -= n;
                return n;
            }
        };
        assertThrows(IOException.class, () -> MiniModel.copy(oversized, cache.getRoot()));
        assertArrayEquals(new File[]{existing}, cache.getRoot().listFiles());
        assertArrayEquals(glb(SOURCE), Files.readAllBytes(existing.toPath()));
    }
}
