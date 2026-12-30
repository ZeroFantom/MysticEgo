package ru.isdarkline.mysticego;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.AppOpsManager;
import android.app.KeyguardManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.text.InputFilter;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Внутренний экран MysticEgo. Работает в одном процессе с основным клиентом
 * и разделяет разрешения его UID, включая показ поверх других приложений.
 * Для локальной сцены создаётся отдельный {@link MiniVrmView} без моста к аккаунту.
 * Окно поверх приложений появляется только после явного подтверждения.
 */
public final class MiniVrmActivity extends Activity {
    private static final int PICK = 42;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final MiniSession session = new MiniSession();
    private final AppOpsManager.OnOpChangedListener revoke = (op, pkg) -> ui.post(() -> {
        if (session.visible() && !Settings.canDrawOverlays(this)) dismissMini();
    });
    private final BroadcastReceiver screen = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) { dismissMini(); }
    };
    private LinearLayout body;
    private FrameLayout preview;
    private TextView status, modelLabel, tempo;
    private Button launch, pause, choose, send;
    private MiniVrmView stage;
    private ChibiWindow window;
    private MiniModel local;
    private int epoch, phase, bpm = 120;
    private long measured;
    private String motion = "idle", mood = "neutral";
    private boolean playing = true, watching, started, importing;
    private double[] placement = {1, .5, 1};
    private File cache;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        cache = new File(getCacheDir(), "mini-vrm");
        // Удаляем временные файлы мини-аватара после прерывания предыдущего сеанса.
        io.execute(() -> {
            File[] files = cache.listFiles();
            if (files != null) for (File file : files) discard(file);
        });
        ScrollView scroll = new ScrollView(this);
        scroll.setBackground(MysticUi.backdrop());
        scroll.setFillViewport(true);
        body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(body);
        MysticUi.safeInsets(scroll, dp(18));
        TextView heading = new TextView(this);
        setTitle("Мини-аватар");
        MysticUi.title(heading, getTitle().toString(), 26);
        body.addView(heading);
        modelLabel = note("Scout Mini · DarkLie:Zero");
        preview = new FrameLayout(this);
        preview.setBackground(MysticUi.card(this, MysticUi.SURFACE, 24));
        add(preview, 242);
        status = note("Подготовка модели…");
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        launch = button(body, "На рабочий экран", true, this::requestMini);
        LinearLayout models = row();
        choose = button(models, "Моя VRM", false, this::pick);
        button(models, "Скаут", false, () -> { if (!importing) load(null); });
        LinearLayout motions = row();
        button(motions, "Танец", false, () -> animate("dance"));
        button(motions, "Помахать", false, () -> animate("wave"));
        pause = button(motions, "Пауза", false, this::toggle);
        LinearLayout rate = row();
        button(rate, "−10", false, () -> tempo(-10));
        tempo = new TextView(this);
        MysticUi.title(tempo, "120 уд/мин", 16);
        tempo.setGravity(Gravity.CENTER);
        rate.addView(tempo, new LinearLayout.LayoutParams(0, -1, 1));
        button(rate, "+10", false, () -> tempo(10));
        note("Перетаскивайте фигурку одним пальцем, меняйте размер двумя. Коснитесь её для приветствия. Чтобы убрать фигурку, удерживайте её 5 секунд.");
        LinearLayout transfers = row();
        button(transfers, "Принять с ПК", false, this::receive);
        send = button(transfers, "Передать на ПК", false, this::share);
        note("Модель остаётся на устройстве. Код передаёт только её состояние и короткую метку. Для продолжения откройте помощника на ПК.");
        button(body, "Закрыть мини-аватар", false, this::finish);
        setContentView(scroll);
        load(null);
    }

    private int dp(int size) { return MysticUi.dp(this, size); }
    private void add(View v, int height) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(-1, height < 0 ? -2 : dp(height));
        p.topMargin = dp(10);
        body.addView(v, p);
    }
    private LinearLayout row() {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        add(row, -1);
        return row;
    }
    private TextView note(String text) {
        TextView note = new TextView(this);
        MysticUi.body(note, text);
        add(note, -1);
        return note;
    }
    private Button button(LinearLayout parent, String label, boolean primary, Runnable click) {
        Button b = new Button(this);
        MysticUi.button(b, primary);
        b.setText(label);
        b.setFilterTouchesWhenObscured(true);
        b.setOnClickListener(v -> click.run());
        if (parent == body) add(b, -1);
        else {
            LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, -2, 1);
            if (parent.getChildCount() != 0) p.setMarginStart(dp(6));
            parent.addView(b, p);
        }
        return b;
    }

    private void pick() {
        try {
            startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                .putExtra(Intent.EXTRA_LOCAL_ONLY, true), PICK);
        } catch (ActivityNotFoundException | SecurityException ex) {
            status.setText("Не удалось открыть выбор файлов.");
        }
    }
    @Override protected void onActivityResult(int request, int resultCode, Intent result) {
        super.onActivityResult(request, resultCode, result);
        if (request != PICK || resultCode != RESULT_OK || result == null || importing) return;
        Uri uri = result.getData();
        if (uri == null || !"content".equals(uri.getScheme())) return;
        importing = true;
        controls();
        status.setText("Проверяю VRM на устройстве…");
        io.execute(() -> {
            MiniModel next = null;
            try (InputStream input = getContentResolver().openInputStream(uri)) {
                if (input != null && (cache.isDirectory() || cache.mkdirs())) next = MiniModel.copy(input, cache);
            } catch (IOException | RuntimeException ignored) { /* Keep current model. */ }
            MiniModel model = next;
            ui.post(() -> {
                if (isFinishing() || isDestroyed()) { if (model != null) discard(model.file); return; }
                importing = false;
                if (model != null) load(model);
                else {
                    status.setText("Выберите VRM 0 или 1 до 48 МиБ со встроенными текстурами.");
                    controls();
                }
            });
        });
    }
    private static void discard(File file) {
        if (!file.delete()) { /* A previous session is also swept at startup. */ }
    }
    private void controls() {
        boolean ready = !importing && stage != null && session.ready();
        launch.setEnabled(ready);
        send.setEnabled(ready);
        pause.setEnabled(ready);
        choose.setEnabled(!importing);
    }
    private void detach() {
        ++epoch;
        dismissMini();
        preview.removeAllViews();
        if (stage != null) { stage.dispose(); stage = null; }
        window = null;
        if (local != null) { discard(local.file); local = null; }
    }
    private void load(MiniModel model) {
        detach();
        local = model;
        int target = epoch;
        modelLabel.setText(local == null ? "Scout Mini · DarkLie:Zero" : "Личная VRM · Только на этом устройстве");
        status.setText("Загружаю 3D-модель…");
        stage = new MiniVrmView(this, local == null ? null : local.file, new MiniVrmView.Listener() {
            @Override public void onFrame(int id, double position) {
                if (target != epoch) return;
                boolean first = !session.ready();
                if (!session.frame(id)) return;
                phase = (int)Math.round(position * 1000);
                measured = SystemClock.elapsedRealtime();
                if (first) {
                    status.setText(playing ? "Модель на экране" : "Воспроизведение приостановлено");
                    controls();
                }
            }
            @Override public void onFailure() {
                ui.post(() -> { if (target == epoch) failed(); });
            }
        });
        window = new ChibiWindow(this, stage, this::dismissMini, () -> animate("wave"));
        window.place(placement[0], placement[1], placement[2]);
        attachPreview();
        animate("idle");
    }
    private void failed() {
        detach();
        controls();
        status.setText("Не удалось отрисовать модель. Проверьте WebGL в Android System WebView или выберите другую VRM.");
    }
    private void attachPreview() {
        if (stage == null || stage.getParent() != null) return;
        preview.addView(stage, new FrameLayout.LayoutParams(dp(174), -1, Gravity.CENTER));
        if (started) stage.onResume();
    }
    private int position() {
        long dt = playing && motion.equals("dance") && session.clockLive() ? SystemClock.elapsedRealtime() - measured : 0;
        return (int)((phase + Math.max(0, dt)) % 3_600_000L);
    }
    private void animate(String name) {
        motion = name;
        mood = "idle".equals(name) ? "neutral" : "happy";
        playing = true;
        play(0);
    }
    private void toggle() {
        int now = position();
        playing = !playing;
        play(now);
    }
    private void tempo(int delta) {
        int now = position();
        int next = Math.min(200, Math.max(60, bpm + delta));
        if ("dance".equals(motion)) {
            double ratio = (bpm > 140 ? bpm / 240.0 : bpm / 120.0) / (next > 140 ? next / 240.0 : next / 120.0);
            now = (int)Math.round(now * ratio);
        }
        bpm = next;
        play(now);
    }
    private void play(int ms) {
        if (stage == null) return;
        int id = session.nextPose();
        phase = ms % 3_600_000;
        measured = SystemClock.elapsedRealtime();
        pause.setText(playing ? "Пауза" : "Играть");
        tempo.setText(bpm + " уд/мин");
        controls();
        stage.pose(motion, mood, phase / 1000.0, id, !playing, bpm);
        int target = epoch;
        ui.postDelayed(() -> {
            if (target == epoch && id == lastPlay && !session.ready() && (started || session.visible())) failed();
        }, 25000);
        lastPlay = id;
    }
    private int lastPlay;

    private void requestMini() {
        if (!started || !hasWindowFocus() || !session.ready() || importing) return;
        boolean granted = Settings.canDrawOverlays(this);
        new AlertDialog.Builder(this).setTitle("На рабочий экран")
            .setMessage(granted
                ? "Свернуть MysticEgo и показать фигурку поверх других приложений? Чтобы убрать её, удерживайте фигурку 5 секунд или вернитесь на экран «Мини-аватар»."
                : "Разрешение на показ поверх других приложений действует для всего MysticEgo. После выдачи разрешения вернитесь сюда и снова нажмите «На рабочий экран». Фигурка появится только после подтверждения.")
            .setNegativeButton("Отмена", null)
            .setPositiveButton(granted ? "Показать" : "Настройки Android", (d, w) -> {
                if (!started || isFinishing() || importing) return;
                if (!granted) {
                    try {
                        startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.fromParts("package", getPackageName(), null)));
                    } catch (ActivityNotFoundException | SecurityException ex) {
                        status.setText("Разрешите MysticEgo показ поверх других приложений в настройках Android.");
                    }
                    return;
                }
                if (!session.request(Settings.canDrawOverlays(this)) || !moveTaskToBack(true)) {
                    session.stop();
                    status.setText("Показ поверх приложений недоступен.");
                }
            }).show();
    }

    private boolean unlocked() {
        return getSystemService(PowerManager.class).isInteractive()
            && !getSystemService(KeyguardManager.class).isKeyguardLocked();
    }

    @Override protected void onStart() {
        super.onStart();
        started = true;
        session.enter();
        dismissMini();
        attachPreview();
        if (stage != null) stage.onResume();
    }

    @Override protected void onStop() {
        started = false;
        // Never consult overlay permission simply because a picker, lock screen or Home appeared.
        if (session.requested() && stage != null && window != null && !isFinishing()
                && session.leave(unlocked(), Settings.canDrawOverlays(this))) {
            try {
                AppOpsManager ops = getSystemService(AppOpsManager.class);
                ops.startWatchingMode(AppOpsManager.OPSTR_SYSTEM_ALERT_WINDOW, getPackageName(), revoke);
                watching = true;
                IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF);
                if (Build.VERSION.SDK_INT >= 33) registerReceiver(screen, filter, Context.RECEIVER_NOT_EXPORTED);
                else registerReceiver(screen, filter);
                preview.removeView(stage);
                if (!Settings.canDrawOverlays(this) || !unlocked() || !window.show()) dismissMini();
                else stage.onResume();
            } catch (IllegalStateException | SecurityException | WindowManager.BadTokenException ex) {
                dismissMini();
            }
        } else {
            session.leave(false, false);
            if (stage != null) stage.onPause();
        }
        super.onStop();
    }

    private void dismissMini() {
        session.stop();
        if (watching) {
            watching = false;
            getSystemService(AppOpsManager.class).stopWatchingMode(revoke);
            try { unregisterReceiver(screen); }
            catch (IllegalArgumentException ignored) { /* Registration was interrupted. */ }
        }
        if (window != null) {
            placement = window.placement();
            window.hide();
        }
        if (!started && stage != null) stage.onPause();
    }

    private String modelId() { return local == null ? "scout" : local.fingerprint; }
    private void share() {
        if (!session.ready() || window == null || importing) return;
        new AlertDialog.Builder(this).setTitle("Передать на ПК")
            .setMessage("Скопируйте код в настройки личного помощника на ПК в течение двух минут. Положения на экранах передаются в долях доступной области. Проверьте первый кадр на ПК перед выходом здесь.")
            .setNegativeButton("Отмена", null)
            .setPositiveButton("Скопировать код", (d, w) -> {
                if (!started || window == null || !session.ready() || importing) return;
                double[] p = window.placement();
                String code = new MiniTransfer(System.currentTimeMillis(), motion, mood, modelId(),
                    position(), bpm, playing, p[0], p[1], p[2]).encode();
                getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Мини-аватар", code));
                status.setText("Код скопирован. На ПК выберите «Принять с телефона».");
            }).show();
    }
    private void receive() {
        if (importing || stage == null || !session.ready()) return;
        EditText code = new EditText(this);
        code.setHint("ME1;…");
        code.setSingleLine();
        code.setSaveEnabled(false);
        code.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        code.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        code.setFilters(new InputFilter[]{new InputFilter.LengthFilter(120)});
        new AlertDialog.Builder(this).setTitle("Принять с ПК").setMessage("Вставьте код из настроек личного помощника.").setView(code)
            .setNegativeButton("Отмена", null)
            .setPositiveButton("Проверить", (d, w) -> {
                String text = code.getText().toString();
                try {
                    MiniTransfer item = MiniTransfer.parse(text, System.currentTimeMillis());
                    boolean same = item.model.equals(modelId());
                    String caption = switch (item.motion) {
                        case "dance" -> "Танец"; case "walk" -> "Ходьба"; case "sit" -> "Сидя";
                        case "wave" -> "Приветствие"; case "nod" -> "Кивок"; default -> "Покой";
                    };
                    new AlertDialog.Builder(this).setTitle(caption + (item.playing ? "" : " · Пауза"))
                        .setMessage((same ? "Модель совпадает. " : "На ПК другая модель. Продолжить с открытой здесь моделью? ")
                            + "Темп " + item.bpm + " уд/мин. Поза и положение изменятся только здесь. Показ поверх приложений включается отдельно.")
                        .setNegativeButton("Отмена", null)
                        .setPositiveButton(same ? "Применить" : "Использовать текущую", (dialog, button) -> apply(text, item)).show();
                } catch (IllegalArgumentException ex) { invalid(); }
            }).show();
    }
    private void invalid() { status.setText("Код неверный, уже использован или истёк. Создайте новый на ПК."); }
    private void apply(String text, MiniTransfer item) {
        long now = System.currentTimeMillis();
        try {
            if (!started || window == null || importing || !session.accept(text, now)) { invalid(); return; }
        } catch (IllegalArgumentException ex) { invalid(); return; }
        window.place(item.x, item.y, item.scale);
        placement = window.placement();
        motion = item.motion;
        mood = item.mood;
        bpm = item.bpm;
        playing = item.playing;
        play(item.phaseAt(now));
    }
    @Override protected void onDestroy() {
        detach();
        io.shutdownNow();
        super.onDestroy();
    }
}
