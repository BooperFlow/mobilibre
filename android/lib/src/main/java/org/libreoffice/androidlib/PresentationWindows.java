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
import android.content.Intent;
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
 * Presentation on the external display, and the window of the console covers the document. With the
 * document itself on the external display, as in Samsung DeX, the console opens on the device in an
 * activity of its own, and the show covers the desktop.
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

    /** How long the show waits for the console to have the focus, see placeWaitingShow(). */
    private static final long CONSOLE_TIMEOUT_MS = 2000;

    private final LOActivity mActivity;
    private final COWebView mOpener;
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
    /** What the show is in when the document is on the same display. */
    private FrameLayout mShowFrame = null;
    private SlideShowWindowActivity mShowActivity = null;
    private int mShowDisplayId = Display.INVALID_DISPLAY;
    private FrameLayout mConsole = null;
    private WebView mConsoleView = null;
    /** Where the console is, unless it covers the document. */
    private SlideShowWindowActivity mConsoleActivity = null;
    private boolean mShowWaits = false;
    private final Runnable mPlaceShow = this::placeWaitingShow;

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

    PresentationWindows(LOActivity activity, COWebView opener, SharedPreferences prefs, Handler handler) {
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
        // The system would move the slides to the device, over the console.
        if (mShowFrame != null && mDisplayManager.getDisplay(mShowDisplayId) == null) {
            closeShow();
            endSlideShow();
        }
        if (had != (mDisplay != null)) {
            Log.i(TAG, "External display " + (had ? "removed" : "connected"));
            mActivity.offerLayoutSwitch();
        }
    }

    /** True with an external display connected, also when the document itself is on it. */
    boolean hasExternalDisplay() {
        return mDisplay != null || isOnExternalDisplay();
    }

    @SuppressWarnings("deprecation") // getDefaultDisplay() has no replacement before API 30
    private int getOwnDisplayId() {
        return ExternalDesktop.getDisplayId(mActivity);
    }

    private boolean isOnExternalDisplay() {
        return getOwnDisplayId() != Display.DEFAULT_DISPLAY;
    }

    @SuppressWarnings("deprecation") // getRealSize() has no replacement before API 30
    void updateDisplay() {
        final int ownDisplay = getOwnDisplayId();
        Display found = null;
        for (Display display : mDisplayManager.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)) {
            if (!display.isValid() || display.getDisplayId() == Display.DEFAULT_DISPLAY)
                continue;
            // The display the document is on comes first.
            if (found == null || display.getDisplayId() == ownDisplay)
                found = display;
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
        if (isOnExternalDisplay())
            return prepareShow();

        final WebView view = createView(mActivity.createDisplayContext(mDisplay));
        if (!showPresentation(mDisplay, view)) {
            view.destroy();
            return null;
        }
        mShowView = view;
        return view;
    }

    private boolean showPresentation(Display display, View content) {
        final Presentation show = new Presentation(mActivity, display);
        show.setContentView(content, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        show.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Keys, also those of a remote control, go to the console on the device. But only a window
        // with the focus can hide the taskbar of a desktop, and the show understands keys too.
        final boolean overDesktop = ExternalDesktop.hasTaskbar(mActivity, display);
        if (!overDesktop)
            show.getWindow().addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE);
        // Closed from here only when the display goes away, see closeShow().
        show.setOnDismissListener(dialog -> {
            if (mShow == show)
                endSlideShow();
        });
        try {
            show.show();
        } catch (WindowManager.InvalidDisplayException e) {
            Log.w(TAG, "The external display takes no slide show: " + e.getMessage());
            if (content.getParent() != null)
                ((ViewGroup) content.getParent()).removeView(content);
            return false;
        }
        hideSystemBars(show.getWindow(), content);
        if (overDesktop)
            content.requestFocus();
        mShow = show;
        return true;
    }

    /** Ask the page to end the show; it closes its windows then. */
    void endSlideShow() {
        mActivity.callFakeWebsocketOnMessage("mobile: slideshowback");
    }

    /**
     * The system takes no Presentation on the display where this app has the focus. So the show
     * waits until the console on the device has it.
     */
    private WebView prepareShow() {
        final Context context = mActivity.createDisplayContext(mDisplay);
        final WebView view = createView(context);
        mShowFrame = createFrame(context, view, false);
        mShowView = view;
        mShowDisplayId = mDisplay.getDisplayId();
        mShowWaits = true;
        // The system stops what the show covers, but the document draws the slides.
        mOpener.setRunsWhenHidden(true);
        mHandler.postDelayed(mPlaceShow, CONSOLE_TIMEOUT_MS);
        return view;
    }

    void placeWaitingShow() {
        mHandler.removeCallbacks(mPlaceShow);
        if (!mShowWaits)
            return;
        mShowWaits = false;
        final Display display = mDisplayManager.getDisplay(mShowDisplayId);
        if (display != null && showPresentation(display, mShowFrame))
            return;
        // In a window at least, over all of the desktop but the taskbar.
        if (display == null || !startActivity(ROLE_SHOW, mShowDisplayId)) {
            closeShow();
            endSlideShow();
        }
    }

    private WebView showConsole() {
        closeConsole();
        final boolean onDevice = mShowFrame != null;
        // The view takes its density from the display of its context.
        final Context context = onDevice
                ? mActivity.getApplicationContext().createDisplayContext(
                        mDisplayManager.getDisplay(Display.DEFAULT_DISPLAY))
                : mActivity;
        final WebView view = createView(context);
        mConsole = createFrame(context, view, true);
        mConsoleView = view;

        // Without a console the show still plays, and keys control it.
        if (onDevice) {
            startActivity(ROLE_CONSOLE, Display.DEFAULT_DISPLAY);
            return view;
        }

        final ViewGroup decorView = (ViewGroup) mActivity.getWindow().getDecorView();
        decorView.addView(mConsole, new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ViewCompat.requestApplyInsets(mConsole);
        hideSystemBars(mActivity.getWindow(), decorView);
        view.requestFocus();
        return view;
    }

    private boolean startActivity(String role, int displayId) {
        final Intent intent = new Intent(mActivity, SlideShowWindowActivity.class)
                .putExtra(SlideShowWindowActivity.EXTRA_ROLE, role)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_MULTIPLE_TASK);
        SlideShowWindowActivity.sOwner = this;
        try {
            mActivity.startActivity(intent, ExternalDesktop.launchOptions(mActivity, displayId));
            return true;
        } catch (RuntimeException e) {
            Log.w(TAG, "Cannot open the " + role + " on display " + displayId + ": " + e.getMessage());
            return false;
        }
    }

    /** Fill the activity started for this role. False when it is not needed any more. */
    boolean attachActivity(SlideShowWindowActivity activity, String role) {
        final boolean isShow = ROLE_SHOW.equals(role);
        final FrameLayout frame = isShow ? mShowFrame : mConsole;
        if (frame == null || frame.getParent() != null)
            return false;
        if (isShow)
            mShowActivity = activity;
        else
            mConsoleActivity = activity;
        activity.setContentView(frame);
        ViewCompat.requestApplyInsets(frame);
        hideSystemBars(activity.getWindow(), frame);
        (isShow ? mShowView : mConsoleView).requestFocus();
        return true;
    }

    /** The user closed one of the windows, which ends the show. */
    void onActivityDestroyed(SlideShowWindowActivity activity) {
        if (activity == mShowActivity)
            closeShow();
        else if (activity == mConsoleActivity)
            closeConsole();
        else
            return;
        endSlideShow();
    }

    private static FrameLayout createFrame(Context context, WebView view, boolean avoidBars) {
        final FrameLayout frame = new FrameLayout(context);
        frame.setBackgroundColor(Color.BLACK);
        frame.setKeepScreenOn(true);
        // Keep taps next to the console away from the document under it.
        frame.setClickable(true);
        frame.addView(view, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        if (avoidBars) {
            ViewCompat.setOnApplyWindowInsetsListener(frame, (v, windowInsets) -> {
                final Insets insets = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
                v.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
        }
        return frame;
    }

    private static void hideSystemBars(android.view.Window window, View view) {
        final WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, view);
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        controller.hide(WindowInsetsCompat.Type.systemBars());
    }

    private void closeShow() {
        if (mShowView == null)
            return;
        final Presentation show = mShow;
        final WebView view = mShowView;
        final SlideShowWindowActivity activity = mShowActivity;
        mShow = null; // tells the dismiss listener that this is not the display going away
        mShowView = null;
        mShowFrame = null;
        mShowActivity = null; // tells onActivityDestroyed() that this is not the user
        mShowDisplayId = Display.INVALID_DISPLAY;
        mShowWaits = false;
        mHandler.removeCallbacks(mPlaceShow);
        mOpener.setRunsWhenHidden(false);
        if (show != null)
            show.dismiss();
        if (activity != null)
            activity.finishAndRemoveTask();
        destroyView(view);
    }

    private void closeConsole() {
        if (mConsole == null)
            return;
        final FrameLayout console = mConsole;
        final WebView view = mConsoleView;
        final SlideShowWindowActivity activity = mConsoleActivity;
        final boolean coversDocument = console.getParent() != null && activity == null;
        mConsole = null;
        mConsoleView = null;
        mConsoleActivity = null; // tells onActivityDestroyed() that this is not the user

        if (activity != null)
            activity.finishAndRemoveTask();
        if (coversDocument) {
            ((ViewGroup) console.getParent()).removeView(console);
            WindowCompat.getInsetsController(mActivity.getWindow(), mActivity.getWindow().getDecorView())
                    .show(WindowInsetsCompat.Type.systemBars());
        }
        destroyView(view);
        mOpener.requestFocus();
    }

    private void closeAll() {
        mExpectedRoles.clear();
        closeShow();
        closeConsole();
        if (SlideShowWindowActivity.sOwner == this)
            SlideShowWindowActivity.sOwner = null;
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
