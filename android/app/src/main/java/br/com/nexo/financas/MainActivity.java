package br.com.nexo.financas;

import android.os.Bundle;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        WebView.setWebContentsDebuggingEnabled(false);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        int unsafeFlags = MotionEvent.FLAG_WINDOW_IS_OBSCURED;
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) {
            unsafeFlags |= MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED;
        }
        if ((event.getFlags() & unsafeFlags) != 0) return false;
        return super.dispatchTouchEvent(event);
    }
}
