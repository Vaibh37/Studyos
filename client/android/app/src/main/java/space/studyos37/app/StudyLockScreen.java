package space.studyos37.app;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.core.view.ViewCompat;

/** Opaque native lock cover. No account or study data is rendered here. */
final class StudyLockScreen extends FrameLayout {
    private static final int SURFACE = 0xff0a0a0a;
    private static final int TEXT = 0xfff5f5f5;
    private static final int MUTED = 0xffa3a3a3;
    private static final int SUBTLE = 0xff8d8d8d;
    private static final int BORDER = 0xff2b2b2b;
    private final TextView subtitle;
    private final Button primary;
    private final TextView footerText;
    private final Runnable unlock;
    private final Runnable securitySettings;

    StudyLockScreen(Context context, boolean secure, Runnable unlock, Runnable securitySettings) {
        super(context);
        this.unlock = unlock;
        this.securitySettings = securitySettings;
        setBackgroundColor(SURFACE);
        setClickable(true);
        setFocusable(true);
        setFocusableInTouchMode(true);
        // Scroll instead of clipping controls in landscape or at large font sizes.
        ScrollView scroll = new ScrollView(context);
        scroll.setFillViewport(true);
        scroll.setVerticalScrollBarEnabled(false);
        scroll.setOverScrollMode(View.OVER_SCROLL_NEVER);
        addView(scroll, new FrameLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));

        LinearLayout page = new BoundedColumn(context, dp(444));
        page.setOrientation(LinearLayout.VERTICAL);
        page.setGravity(Gravity.CENTER_HORIZONTAL);
        page.setPadding(dp(28), dp(28), dp(28), dp(26));
        ScrollView.LayoutParams pageParams = new ScrollView.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT, Gravity.CENTER_HORIZONTAL);
        scroll.addView(page, pageParams);

        // The same compact S + StudyOS wordmark used in the native sign-in UI.
        LinearLayout brand = new LinearLayout(context);
        brand.setGravity(Gravity.CENTER);
        TextView mark = label(context, "S", 20, 0xff0a0a0a, true);
        mark.setBackground(shape(TEXT, 8, 0));
        mark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        brand.addView(mark, new LinearLayout.LayoutParams(dp(32), dp(32)));
        TextView name = label(context, "StudyOS", 20, TEXT, true);
        name.setLetterSpacing(-0.045f);
        LinearLayout.LayoutParams nameParams = wrap();
        nameParams.setMarginStart(dp(10));
        brand.addView(name, nameParams);
        page.addView(brand, wrap());
        spacer(page, 28, 1f);

        LinearLayout hero = new LinearLayout(context);
        hero.setOrientation(LinearLayout.VERTICAL);
        hero.setGravity(Gravity.CENTER_HORIZONTAL);
        page.addView(hero, matchWrap());

        FrameLayout tile = new FrameLayout(context);
        tile.setBackground(shape(0xff161616, 23, BORDER));
        tile.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        ImageView lock = new ImageView(context);
        lock.setImageResource(R.drawable.ic_study_lock);
        lock.setColorFilter(TEXT);
        tile.addView(lock, new FrameLayout.LayoutParams(dp(34), dp(34), Gravity.CENTER));
        hero.addView(tile, new LinearLayout.LayoutParams(dp(76), dp(76)));

        TextView title = label(context, "Workspace locked", 29, TEXT, true);
        title.setLetterSpacing(-0.035f);
        ViewCompat.setAccessibilityHeading(title, true);
        LinearLayout.LayoutParams titleParams = matchWrap();
        titleParams.topMargin = dp(24);
        hero.addView(title, titleParams);

        subtitle = label(context, "", 15, MUTED, false);
        subtitle.setLineSpacing(dp(3), 1f);
        LinearLayout.LayoutParams subtitleParams = matchWrap();
        subtitleParams.topMargin = dp(10);
        hero.addView(subtitle, subtitleParams);

        primary = new Button(context);
        primary.setAllCaps(false);
        primary.setTextSize(15);
        primary.setTextColor(0xff0a0a0a);
        primary.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        primary.setLetterSpacing(0);
        primary.setMinHeight(dp(56));
        primary.setMinimumHeight(dp(56));
        primary.setGravity(Gravity.CENTER);
        primary.setStateListAnimator(null);
        primary.setElevation(0);
        primary.setBackgroundTintList(null);
        primary.setBackground(new RippleDrawable(ColorStateList.valueOf(0x23000000), shape(TEXT, 14, 0), shape(Color.WHITE, 14, 0)));
        primary.setPadding(dp(18), dp(14), dp(18), dp(14));
        LinearLayout.LayoutParams buttonParams = matchWrap();
        buttonParams.topMargin = dp(32);
        hero.addView(primary, buttonParams);
        spacer(page, 28, 1.15f);

        LinearLayout footer = new LinearLayout(context);
        footer.setGravity(Gravity.CENTER);
        ImageView footerLock = new ImageView(context);
        footerLock.setImageResource(R.drawable.ic_study_lock);
        footerLock.setColorFilter(SUBTLE);
        footerLock.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        footer.addView(footerLock, new LinearLayout.LayoutParams(dp(15), dp(15)));
        footerText = label(context, "", 12, SUBTLE, false);
        LinearLayout.LayoutParams footerParams = wrap();
        footerParams.setMarginStart(dp(7));
        footer.addView(footerText, footerParams);
        page.addView(footer, wrap());
        setDeviceSecure(secure);
    }

    void setDeviceSecure(boolean secure) {
        subtitle.setText(secure ? "Verify your identity to continue to your study space." : "Set up a secure screen lock on your device to continue.");
        primary.setText(secure ? "Unlock StudyOS" : "Set up screen lock");
        footerText.setText(secure ? "Protected by device security" : "Device security required");
        primary.setOnClickListener(v -> { if(secure) unlock.run(); else securitySettings.run(); });
    }

    private TextView label(Context context, String text, float size, int color, boolean strong) {
        TextView label = new TextView(context);
        label.setText(text);
        label.setTextColor(color);
        label.setTextSize(size);
        label.setGravity(Gravity.CENTER);
        label.setTypeface(Typeface.create(strong ? "sans-serif-medium" : "sans-serif", Typeface.NORMAL));
        label.setIncludeFontPadding(false);
        return label;
    }

    private GradientDrawable shape(int color, float radius, int border) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radius));
        if (border != 0) drawable.setStroke(dp(1), border);
        return drawable;
    }

    private void spacer(LinearLayout parent, int minimum, float weight) {
        View space = new View(getContext());
        space.setMinimumHeight(dp(minimum));
        space.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        parent.addView(space, new LinearLayout.LayoutParams(1, dp(minimum), weight));
    }

    private int dp(float value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private static LinearLayout.LayoutParams wrap() { return new LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT); }
    private static LinearLayout.LayoutParams matchWrap() { return new LinearLayout.LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT); }

    private static final class BoundedColumn extends LinearLayout {
        private final int maxWidth;
        BoundedColumn(Context context, int maxWidth) { super(context); this.maxWidth = maxWidth; }
        @Override protected void onMeasure(int widthSpec, int heightSpec) {
            int width = MeasureSpec.getSize(widthSpec);
            if (width > maxWidth) widthSpec = MeasureSpec.makeMeasureSpec(maxWidth, MeasureSpec.EXACTLY);
            super.onMeasure(widthSpec, heightSpec);
        }
    }
}
