package androidx.preference;

import android.content.Context;

public class SwitchPreferenceCompat extends TwoStatePreference {
    public SwitchPreferenceCompat(Context context) { super(context); }

    public void setSummaryOn(CharSequence summary) {}
    public void setSummaryOff(CharSequence summary) {}
}
