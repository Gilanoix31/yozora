package androidx.preference;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * Minimal, functional stand-in for androidx.preference.Preference.
 *
 * Aniyomi extensions are compiled against the real AndroidX class and only use
 * constructors, setters and {@link OnPreferenceChangeListener}. Values written
 * through {@link #setDefaultValue(Object)} are persisted into the source's
 * SharedPreferences so extension settings survive restarts.
 */
public class Preference {
    public interface OnPreferenceChangeListener {
        boolean onPreferenceChange(Preference preference, Object newValue);
    }

    private final Context context;
    private String key;
    private CharSequence title;
    private CharSequence summary;
    private Object defaultValue;
    private CharSequence dialogTitle;
    private CharSequence dialogMessage;
    private OnPreferenceChangeListener changeListener;
    private boolean enabled = true;
    private boolean visible = true;
    SharedPreferences preferences;

    public Preference(Context context) {
        this.context = context;
    }

    public Context getContext() { return context; }

    public String getKey() { return key; }
    public void setKey(String key) {
        this.key = key;
        persistDefault();
    }

    public CharSequence getTitle() { return title; }
    public void setTitle(CharSequence title) { this.title = title; }
    public void setTitle(int resId) { this.title = context.getString(resId); }

    public CharSequence getSummary() { return summary; }
    public void setSummary(CharSequence summary) { this.summary = summary; }
    public void setSummary(int resId) { this.summary = context.getString(resId); }

    public Object getDefaultValue() { return defaultValue; }
    public void setDefaultValue(Object defaultValue) {
        this.defaultValue = defaultValue;
        persistDefault();
    }

    public CharSequence getDialogTitle() { return dialogTitle; }
    public void setDialogTitle(CharSequence dialogTitle) { this.dialogTitle = dialogTitle; }
    public void setDialogTitle(int resId) { this.dialogTitle = context.getString(resId); }

    public CharSequence getDialogMessage() { return dialogMessage; }
    public void setDialogMessage(CharSequence dialogMessage) { this.dialogMessage = dialogMessage; }
    public void setDialogMessage(int resId) { this.dialogMessage = context.getString(resId); }

    public void setOnPreferenceChangeListener(OnPreferenceChangeListener listener) {
        this.changeListener = listener;
    }
    public OnPreferenceChangeListener getOnPreferenceChangeListener() { return changeListener; }

    public boolean isEnabled() { return enabled; }
    public void setEnabled(boolean enabled) { this.enabled = enabled; }

    public boolean isVisible() { return visible; }
    public void setVisible(boolean visible) { this.visible = visible; }

    public SharedPreferences getSharedPreferences() {
        if (preferences != null) return preferences;
        return context.getSharedPreferences("default_preferences", Context.MODE_PRIVATE);
    }

    void attachPreferences(SharedPreferences prefs) { this.preferences = prefs; }

    private void persistDefault() {
        if (preferences == null || key == null || defaultValue == null) return;
        try {
            if (preferences.contains(key)) return;
            SharedPreferences.Editor e = preferences.edit();
            if (defaultValue instanceof Boolean) e.putBoolean(key, (Boolean) defaultValue);
            else if (defaultValue instanceof Integer) e.putInt(key, (Integer) defaultValue);
            else if (defaultValue instanceof Long) e.putLong(key, (Long) defaultValue);
            else if (defaultValue instanceof Float) e.putFloat(key, (Float) defaultValue);
            else e.putString(key, String.valueOf(defaultValue));
            e.apply();
        } catch (Throwable ignored) {}
    }
}
