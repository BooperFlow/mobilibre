/* -*- tab-width: 4; indent-tabs-mode: nil; c-basic-offset: 4 -*- */
/*
 * Copyright the Mobilibre contributors.
 *
 * SPDX-License-Identifier: MPL-2.0
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */
package org.libreoffice.androidlib;

import android.app.Presentation;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Point;
import android.hardware.display.DisplayManager;
import android.os.Handler;
import android.os.Message;
import android.util.Log;
import android.view.Display;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import java.util.Queue;
import java.util.concurrent.ConcurrentLinkedQueue;

/**
 * Plays a slide show on an external display (cable or wireless) while the presenter console, with
 * the notes, the timer and the next slide, stays on the device.
 *
 * The JavaScript side opens both as windows of its own. Here the window of the show becomes a
 * Presentation on the external display, and the window of the console covers the document.
 */
class PresentationWindows {
    private static final String TAG = "PresentationWindows";

    /** The setting that turns this off, so that an external display just mirrors the device. */
    private static final String EXTERNAL_DISPLAY_KEY = "SLIDESHOW_ON_EXTERNAL_DISPLAY";

    /** The windows the JavaScript side says it opens next, see expectPresentationWindow(). */
    static final String ROLE_SHOW = "show";
    static final String ROLE_CONSOLE = "console";

    /** The page closes its windows half a second after the show ends. Later than that, we do it. */
    private static final long CLOSE_TIMEOUT_MS = 2000;

    private final LOActivity mActivity;
    private final WebView mOpener;
    private final SharedPreferences mPrefs;
    private final Handler mHandler;
    private final DisplayManager mDisplayManager;
    private final Queue<String> mExpectedRoles = new ConcurrentLinkedQueue<>();
    private final Runnable mCloseAll = this::closeAll;

    /** "WIDTHxHEIGHT" in pixels, or empty. Read on the thread that serves the JavaScript bridge. */
    private volatile String mDisplaySize = "";

    private Display mDisplay = null;
    private Presentation mShow = null;
    private WebView mShowView = null;
    private FrameLayout mConsole = null;
    private WebView mConsoleView = null;

    private final DisplayManager.DisplayListener mDisplayListener = new DisplayManager.DisplayListener() {
        @Override
        public void onDisplayAdded(int displayId) {
            onDisplaysChanged();
        }

        @Override
        public void onDisplayRemoved(int displayId) {
            onDisplaysChanged();
        }

        @Override
        public void onDisplayChanged(int displayId) {
            onDisplaysChanged();
        }
    };

    PresentationWindows(LOActivity activity, WebView opener, SharedPreferences prefs, Handler handler) {
        mActivity = activity;
        mOpener = opener;
        mPrefs = prefs;
        mHandler = handler;
        mDisplayManager = (DisplayManager) activity.getSystemService(Context.DISPLAY_SERVICE);

        WebSettings settings = opener.getSettings();
        settings.setSupportMultipleWindows(true);
        // The second window of a show opens without a tap of its own.
        settings.setJavaScriptCanOpenWindowsAutomatically(true);

        mDisplayManager.registerDisplayListener(mDisplayListener, handler);
        updateDisplay();
    }

    void destroy() {
        mDisplayManager.unregisterDisplayListener(mDisplayListener);
        mHandler.removeCallbacks(mCloseAll);
        closeAll();
    }

    /** An external display also asks for the desktop layout, see LOActivity.wantedLayout(). */
    private void onDisplaysChanged() {
        final boolean had = mDisplay != null;
        updateDisplay();
        if (had != (mDisplay != null)) {
            Log.i(TAG, "External display " + (had ? "removed" : "connected"));
            mActivity.offerLayoutSwitch();
        }
    }

    /** True with an external display connected, also when the document itself is on it. */
    boolean hasExternalDisplay() {
        return mDisplay != null || getOwnDisplayId() != Display.DEFAULT_DISPLAY;
    }

    @SuppressWarnings("deprecation") // getDefaultDisplay() has no replacement before API 30
    private int getOwnDisplayId() {
        return mActivity.getWindowManager().getDefaultDisplay().getDisplayId();
    }

    @SuppressWarnings("deprecation") // getRealSize() has no replacement before API 30
    private void updateDisplay() {
        final int ownDisplay = getOwnDisplayId();
        Display found = null;
        for (Display display : mDisplayManager.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)) {
            if (display.isValid() && display.getDisplayId() != ownDisplay) {
                found = display;
                break;
            }
        }

        mDisplay = found;
        if (found == null) {
            mDisplaySize = "";
            return;
        }
        final Point size = new Point();
        found.getRealSize(size);
        mDisplaySize = size.x + "x" + size.y;
    }

    /** The size of the display a slide show goes to, empty when it plays on the device. */
    String getDisplaySize() {
        return mPrefs.getBoolean(EXTERNAL_DISPLAY_KEY, true) ? mDisplaySize : "";
    }

    /** The JavaScript side opens a window with this role next. */
    void expectWindow(String role) {
        mExpectedRoles.add(role);
    }

    /** Give the window the page opens a place on the screen. False blocks the window. */
    boolean createWindow(Message resultMsg) {
        final String role = mExpectedRoles.poll();
        if (role == null)
            return false;

        mHandler.removeCallbacks(mCloseAll);
        final WebView view;
        if (ROLE_SHOW.equals(role))
            view = showOnDisplay();
        else if (ROLE_CONSOLE.equals(role))
            view = showConsole();
        else
            view = null;
        if (view == null) {
            mExpectedRoles.clear();
            return false;
        }

        ((WebView.WebViewTransport) resultMsg.obj).setWebView(view);
        resultMsg.sendToTarget();
        return true;
    }

    /** The slide show has ended; the page closes the windows itself, this only makes sure of it. */
    void onSlideShowEnded() {
        mHandler.removeCallbacks(mCloseAll);
        mHandler.postDelayed(mCloseAll, CLOSE_TIMEOUT_MS);
    }

    private WebView createView(Context context) {
        final WebView view = new WebView(context);
        view.setBackgroundColor(Color.BLACK);
        // Serves the media of the document to this window as well.
        view.setWebViewClient(mOpener.getWebViewClient());
        view.getSettings().setJavaScriptEnabled(true);
        // Nobody can tap the external display to start a video.
        view.getSettings().setMediaPlaybackRequiresUserGesture(false);
        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onCloseWindow(WebView window) {
                if (window == mShowView)
                    closeShow();
                else if (window == mConsoleView)
                    closeConsole();
            }
        });
        return view;
    }

    private WebView showOnDisplay() {
        closeShow();
        if (mDisplay == null)
            return null;

        final Presentation show = new Presentation(mActivity, mDisplay);
        final WebView view = createView(show.getContext());
        show.setContentView(view, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        // Keys, also those of a remote control, go to the console on the device.
        show.getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Closed from here only when the display goes away, see closeShow().
        show.setOnDismissListener(dialog -> {
            if (mShow == show)
                mActivity.callFakeWebsocketOnMessage("mobile: slideshowback");
        });
        try {
            show.show();
        } catch (WindowManager.InvalidDisplayException e) {
            Log.w(TAG, "The external display is gone: " + e.getMessage());
            view.destroy();
            return null;
        }
        hideSystemBars(show.getWindow(), view);

        mShow = show;
        mShowView = view;
        return view;
    }

    private WebView showConsole() {
        closeConsole();
        final WebView view = createView(mActivity);
        final FrameLayout console = new FrameLayout(mActivity);
        console.setBackgroundColor(Color.BLACK);
        console.setKeepScreenOn(true);
        // Keep taps next to the console away from the document under it.
        console.setClickable(true);
        console.addView(view, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ViewCompat.setOnApplyWindowInsetsListener(console, (v, windowInsets) -> {
            final Insets insets = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            v.setPadding(insets.left, insets.top, insets.right, insets.bottom);
            return WindowInsetsCompat.CONSUMED;
        });

        final ViewGroup decorView = (ViewGroup) mActivity.getWindow().getDecorView();
        decorView.addView(console, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ViewCompat.requestApplyInsets(console);
        hideSystemBars(mActivity.getWindow(), decorView);
        view.requestFocus();

        mConsole = console;
        mConsoleView = view;
        return view;
    }

    private static void hideSystemBars(android.view.Window window, View view) {
        final WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, view);
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }

    private void closeShow() {
        if (mShow == null)
            return;
        final Presentation show = mShow;
        final WebView view = mShowView;
        mShow = null; // tells the dismiss listener that this is not the display going away
        mShowView = null;
        show.dismiss();
        destroyView(view);
    }

    private void closeConsole() {
        if (mConsole == null)
            return;
        final ViewGroup decorView = (ViewGroup) mActivity.getWindow().getDecorView();
        decorView.removeView(mConsole);
        WindowCompat.getInsetsController(mActivity.getWindow(), decorView)
                .show(WindowInsetsCompat.Type.systemBars());
        final WebView view = mConsoleView;
        mConsole = null;
        mConsoleView = null;
        destroyView(view);
        mOpener.requestFocus();
    }

    private void closeAll() {
        mExpectedRoles.clear();
        closeShow();
        closeConsole();
    }

    /** Destroy the view once the WebView code that called us has returned. */
    private void destroyView(WebView view) {
        final ViewGroup parent = (ViewGroup) view.getParent();
        if (parent != null)
            parent.removeView(view);
        mHandler.post(view::destroy);
    }
}
/* vim:set shiftwidth=4 softtabstop=4 expandtab: */
