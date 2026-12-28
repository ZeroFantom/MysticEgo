package ru.isdarkline.mysticego;

import org.junit.Test;
import static org.junit.Assert.*;

public class MiniTransferTest {
    private static final long NOW = 1700000000000L;
    private static final String CODE = "ME1;1700000000000;dance;happy;7000;120;1;750;500;1000;scout";

    @Test public void packetUsesThousandthsAndAdvancesOnlyLiveDance() {
        assertEquals(CODE, new MiniTransfer(NOW, "dance", "happy", "scout", 7000,
                120, true, .7501, .5, 1).encode());
        MiniTransfer state = MiniTransfer.parse(CODE, NOW + 120000);
        assertEquals(CODE, state.encode());
        assertEquals(.75, state.x, 0);
        assertEquals(.5, state.y, 0);
        assertEquals(1, state.scale, 0);
        assertEquals(127000, state.phaseAt(NOW + 120000));
        assertEquals(7000, MiniTransfer.parse(CODE, NOW - 5000).phaseAt(NOW - 5000));
        assertEquals(7000, MiniTransfer.parse(CODE.replace(";1;", ";0;"), NOW).phaseAt(NOW + 50));
        for (String motion : new String[]{"walk", "sit", "nod", "wave", "idle"})
            assertEquals(7000, MiniTransfer.parse(CODE.replace("dance", motion), NOW).phaseAt(NOW + 50));
    }

    @Test public void boundaries() {
        for (String packet : new String[]{
                "ME1;1700000000000;idle;neutral;0;60;0;0;1000;650;builtin",
                "ME1;1700000000000;dance;surprised;3600000;200;1;1000;0;1700;abcdef0123456789"})
            assertEquals(packet, MiniTransfer.parse(packet, NOW).encode());
        for (long time : new long[]{NOW - 5001, NOW + 120001, Long.MIN_VALUE, Long.MAX_VALUE})
            assertThrows(IllegalArgumentException.class, () -> MiniTransfer.parse(CODE, time));
    }

    @Test public void rejectsArbitraryActionsPathsAndNonCanonicalNumbers() {
        String[][] invalid = {{"ME2"}, {"01700000000000", "170000000000"}, {"run", "DANCE"},
                {"joy"}, {"07000", "+7", "3600001", "７"}, {"59", "201"}, {"2", "true"},
                {"-1", "1001", "0.5"}, {"1001", " 12"}, {"649", "1701"},
                {"", "scout\n", "../model.vrm", "https://example.test", "abcdef012345678A", "scout;token"}};
        for (int i = 0; i < invalid.length; ++i) for (String bad : invalid[i]) {
            String[] fields = CODE.split(";");
            fields[i] = bad;
            assertThrows(IllegalArgumentException.class, () -> MiniTransfer.parse(String.join(";", fields), NOW));
        }
        assertThrows(IllegalArgumentException.class, () -> MiniTransfer.parse(null, NOW));
        assertThrows(IllegalArgumentException.class, () -> new MiniTransfer(NOW, "idle", "sad", "scout",
                0, 100, false, Double.NaN, 0, 1));
    }
}
