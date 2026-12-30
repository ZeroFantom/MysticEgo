package ru.isdarkline.mysticego;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.TextView;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.shadows.ShadowAlertDialog;
import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

/** Opt-in test on Android 14 using packaged resources, without a network or a SIM. */
@RunWith(RobolectricTestRunner.class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk=34,qualifiers="ru-rRU-w390dp-h844dp-port-night-mdpi")
public class WorkspaceNativeTest {
    private static <T extends Activity> ActivityController<T> launch(Class<T> type) {
        ActivityController<T> controller = Robolectric.buildActivity(type);
        controller.get().setTheme(R.style.MysticTheme);
        return controller.setup();
    }

    private static void layout(View page, int width, int height) {
        // A label can move to its short form after the first measurement.
        for(int pass=0; pass<3; pass++) {
            page.measure(View.MeasureSpec.makeMeasureSpec(width,View.MeasureSpec.EXACTLY),
                    View.MeasureSpec.makeMeasureSpec(height,View.MeasureSpec.EXACTLY));
            page.layout(0,0,width,height);
        }
    }

    private static ViewGroup content(Activity host) {
        return host.findViewById(android.R.id.content);
    }

    private static <T extends View> List<T> views(View root,Class<T> type) {
        List<T> result = new ArrayList<>();
        if (type.isInstance(root)) result.add(type.cast(root));
        if (root instanceof ViewGroup group)
            for (int i=0;i<group.getChildCount();i++) result.addAll(views(group.getChildAt(i),type));
        return result;
    }

    @Test public void initialActivityCanSkipPermissionsAndOpenMenu() {
        // Exercises PhoneUi.window before any call to setContentView.
        var controller = launch(MainActivity.class);
        MainActivity app = controller.get();
        var welcome = views(content(app),WorkspacePage.class).get(0);
        layout(welcome,390,844);
        assertFalse(welcome.canScrollVertically(1));
        var buttons = views(welcome,Button.class);
        assertEquals(2,buttons.size());
        assertEquals(app.getString(R.string.workspace_skip),buttons.get(1).getText().toString());
        assertTrue(buttons.get(1).performClick());
        var bar = views(content(app),WorkspaceBar.class).get(0);
        assertTrue(bar.item(MobileNavigation.MORE).performClick());
        var sheet = ShadowAlertDialog.getLatestAlertDialog();
        assertTrue(sheet.isShowing());
        var names = views(sheet.findViewById(android.R.id.content),TextView.class)
                .stream().map(t -> t.getText().toString()).toList();
        assertTrue(names.contains(app.getString(R.string.workspace_workspace_action,"Audit")));
        assertTrue(names.contains(app.getString(R.string.workspace_security)));
        sheet.dismiss();
        controller.pause().stop().destroy();
    }

    @Test public void coldStartKeepsNotesAndDraft() {
        var controller = launch(SavedActivity.class);
        ViewGroup page = content(controller.get());
        MessageComposer composer = views(page, MessageComposer.class).get(0);
        composer.input.setText("   ");
        assertFalse(composer.send.isEnabled());
        composer.input.setText("Сверить список книг");
        assertTrue(composer.send.performClick());
        assertEquals("",composer.input.getText().toString());
        composer.input.setText("Найти запись встречи");
        controller.pause().stop().destroy();

        var second = launch(SavedActivity.class);
        ViewGroup reopened = content(second.get());
        assertEquals("Найти запись встречи",views(reopened,MessageComposer.class).get(0).input.getText().toString());
        assertEquals(1,views(reopened,TextView.class).stream()
                .filter(t -> t.getText().toString().equals("Сверить список книг")).count());
        second.pause().stop().destroy();
    }

    @Test public void composerStaysVisibleWithShortViewport() {
        for(float scale : new float[]{1f,1.75f}) {
            RuntimeEnvironment.setFontScale(scale);
            shadowOf(RuntimeEnvironment.getApplication()).denyPermissions(android.Manifest.permission.SEND_SMS,android.Manifest.permission.READ_SMS);
            var controller = launch(SmsActivity.class);
            var app = controller.get();
            assertEquals(PackageManager.PERMISSION_DENIED,app.checkSelfPermission(android.Manifest.permission.SEND_SMS));
            ConversationPage page = views(content(app),ConversationPage.class).get(0);
            layout(page,320,568);
            MessageComposer editor = views(page,MessageComposer.class).get(0);
            assertFalse(editor.send.isEnabled());
            editor.input.requestFocus();
            editor.input.setText("Один\nДва\nТри\nЧетыре\nПять");
            editor.input.setSelection(editor.input.length());
            layout(page,320,258);
            assertTrue(editor.getBottom()<=page.getHeight()-page.getPaddingBottom());
            assertTrue(editor.input.getHeight()>=48);
            assertTrue(editor.send.getHeight()>=48);
            var lines = editor.input.getLayout();
            int caretLine = lines.getLineForOffset(editor.input.getSelectionEnd());
            int bottom = editor.input.getScrollY()+editor.input.getHeight()
                    - editor.input.getCompoundPaddingBottom() - editor.input.getCompoundPaddingTop();
            assertTrue("caret bottom "+lines.getLineBottom(caretLine)+" > "+bottom+", focus "+editor.input.hasFocus(),
                    lines.getLineBottom(caretLine)<=bottom);
            layout(page,320,568);
            assertTrue(editor.input.getMaxLines()>1);
            controller.pause().stop().destroy();
        }
    }

    @Test public void navigationAndTextScaleWithLocale() {
        for(String lang : new String[]{"ru-rRU","en-rUS","zh-rCN","ko-rKR"}) {
            for(String theme : new String[]{"night","notnight"}) {
                RuntimeEnvironment.setQualifiers(lang+"-w320dp-h568dp-port-"+theme+"-mdpi");
                RuntimeEnvironment.setFontScale(1.75f);
                var controller = launch(Activity.class);
                Activity a = controller.get();
                PhoneUi ui = new PhoneUi(a);
                assertEquals(theme.equals("notnight"),ui.light);
                assertContrast(ui.muted,ui.surface);
                assertContrast(ui.accent,ui.raised);
                assertContrast(ui.accent,ui.back);
                var calls = new AtomicInteger(0);
                Runnable action = calls::incrementAndGet;
                var screen = WorkspacePage.welcome(a,action,action);
                a.setContentView(screen);
                layout(screen,320,568);
                for(TextView text : views(screen,TextView.class)) {
                    var lines = text.getLayout();
                    for(int i=0; i<lines.getLineCount(); i++) {
                        assertEquals(0,lines.getEllipsisCount(i));
                        int width = text.getWidth()-text.getCompoundPaddingLeft()-text.getCompoundPaddingRight();
                        assertTrue(lang+" "+text.getText(),lines.getLineMax(i)<=width+1.2f);
                    }
                }
                var bar = new WorkspaceBar(a,"audit",action,action,action,action,action);
                a.setContentView(bar);
                bar.select(MobileNavigation.SAVED);
                layout(bar,160,100);
                assertTrue(bar.item(MobileNavigation.MORE).isSelected());
                assertEquals(View.GONE,bar.item(MobileNavigation.SAVED).getVisibility());
                layout(bar,320,100);
                assertTrue(bar.item(MobileNavigation.SAVED).isSelected());
                for(int i=0; i<=MobileNavigation.MORE; i++) {
                    Button item=bar.item(i);
                    assertTrue(item.getWidth()>=48 && item.getHeight()>=48);
                    assertTrue(item.getContentDescription().length()>0 && item.getTooltipText().length()>0);
                }
                bar.select(-1);
                assertFalse(bar.item(MobileNavigation.SAVED).isSelected());
                assertEquals(0,calls.get());
                shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(1600));
                controller.pause().stop().destroy();
            }
        }
    }

    private static void assertContrast(int ink,int fill) {
        double a=Color.luminance(ink), b=Color.luminance(fill);
        assertTrue((Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5);
    }
}
