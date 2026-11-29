package ru.isdarkline.mysticego;

final class MobileLayout {
    private MobileLayout() {}

    static int actionColumns(int widthDp, float fontScale) {
        if (widthDp < 280) return 2;
        if (fontScale > 1.25f) return 3;
        if (widthDp >= 560) return 7;
        return widthDp >= 420 ? 4 : 3;
    }
}
