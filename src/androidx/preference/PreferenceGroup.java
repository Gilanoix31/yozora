package androidx.preference;

import android.content.Context;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

public class PreferenceGroup extends Preference {
    private final List<Preference> children = new ArrayList<>();

    public PreferenceGroup(Context context) { super(context); }

    public void addPreference(Preference preference) {
        if (preference == null) return;
        preference.attachPreferences(getSharedPreferences());
        children.add(preference);
    }

    public void removePreference(Preference preference) { children.remove(preference); }
    public void removeAll() { children.clear(); }
    public int getPreferenceCount() { return children.size(); }
    public Preference getPreference(int index) { return children.get(index); }
    public List<Preference> getPreferences() { return Collections.unmodifiableList(children); }
}
