package androidx.preference;

import android.content.Context;
import android.widget.EditText;

public class EditTextPreference extends DialogPreference {
    public interface OnBindEditTextListener {
        void onBindEditText(EditText editText);
    }

    private OnBindEditTextListener bindListener;
    private String text;

    public EditTextPreference(Context context) { super(context); }

    public String getText() { return text; }
    public void setText(String text) { this.text = text; }

    public void setOnBindEditTextListener(OnBindEditTextListener listener) {
        this.bindListener = listener;
    }
    public OnBindEditTextListener getOnBindEditTextListener() { return bindListener; }
}
