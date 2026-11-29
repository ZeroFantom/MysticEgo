package ru.isdarkline.mysticego;

final class MobileLayout {
    private MobileLayout() {}

    static int actionColumns(int widthDp, float fontScale) {
        if (widthDp < 280) return 2;
        return widthDp >= 420 && fontScale <= 1.25f ? 6 : 3;
    }
}
