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

import android.app.Activity;
import android.app.ActivityManager;
import android.app.ActivityOptions;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Insets;
import android.graphics.Rect;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Display;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.view.WindowMetrics;

import androidx.annotation.RequiresApi;

import java.util.HashSet;
import java.util.Set;

/**
 * Notices an external display that gets a desktop of its own, such as Samsung DeX, so that the
 * activity in front can move there. A display that only mirrors the device does not count: nobody
 * could tap a document on it.
 */
public final class ExternalDesktop {
    private static final String TAG = "ExternalDesktop";

    /** The desktop starts some time after its display is there. */
    private static final int CHECK_INTERVAL_MS = 500;
    private static final int MAX_CHECKS = 16;

    public interface Listener {
        /** Returns false to be asked again a bit later, when the activity cannot move right now. */
        boolean onDesktopConnected(int displayId);
    }

    /** The display that a part of the app has moved to already. The ids are not used again. */
    private static int sMovedTo = Display.INVALID_DISPLAY;

    private final Activity mActivity;
    private final Listener mListener;
    private final DisplayManager mDisplayManager;
    private final Handler mHandler = new Handler(Looper.getMainLooper());
    /** The displays whose desktop was there before, or has been reported. */
    private final Set<Integer> mKnown = new HashSet<>();
    private final Runnable mCheck = this::check;
    private int mChecksLeft = 0;

    private final DisplayManager.DisplayListener mDisplayListener = new DisplayManager.DisplayListener() {
        @Override
        public void onDisplayAdded(int displayId) {
            startChecks(displayId);
        }

        @Override
        public void onDisplayRemoved(int displayId) {
            mKnown.remove(displayId);
        }

        @Override
        public void onDisplayChanged(int displayId) {
            // The user can turn the desktop on while the display is connected.
            startChecks(displayId);
        }
    };

    public ExternalDesktop(Activity activity, Listener listener) {
        mActivity = activity;
        mListener = listener;
        mDisplayManager = (DisplayManager) activity.getSystemService(Context.DISPLAY_SERVICE);
    }

    public void start() {
        for (Display display : mDisplayManager.getDisplays()) {
            if (hasDesktop(display))
                mKnown.add(display.getDisplayId());
        }
        mDisplayManager.registerDisplayListener(mDisplayListener, mHandler);
    }

    public void stop() {
        mDisplayManager.unregisterDisplayListener(mDisplayListener);
        mHandler.removeCallbacks(mCheck);
    }

    private void startChecks(int displayId) {
        if (displayId == Display.DEFAULT_DISPLAY || mKnown.contains(displayId))
            return;
        mChecksLeft = MAX_CHECKS;
        mHandler.removeCallbacks(mCheck);
        mHandler.post(mCheck);
    }

    private void check() {
        if (getDisplayId(mActivity) != Display.DEFAULT_DISPLAY)
            return;

        for (Display display : mDisplayManager.getDisplays()) {
            final int id = display.getDisplayId();
            if (mKnown.contains(id) || !hasDesktop(display))
                continue;
            if (id == sMovedTo) {
                mKnown.add(id);
            } else if (mListener.onDesktopConnected(id)) {
                Log.i(TAG, "Desktop on display " + id);
                mKnown.add(id);
                sMovedTo = id;
                return;
            }
        }

        if (--mChecksLeft > 0)
            mHandler.postDelayed(mCheck, CHECK_INTERVAL_MS);
    }

    @SuppressWarnings("deprecation") // getDefaultDisplay() has no replacement before API 30
    public static int getDisplayId(Activity activity) {
        return activity.getWindowManager().getDefaultDisplay().getDisplayId();
    }

    /** The options to start an activity on this display, over all of its desktop if it has one. */
    public static Bundle launchOptions(Context context, int displayId) {
        final ActivityOptions options = ActivityOptions.makeBasic().setLaunchDisplayId(displayId);
        final Display display = ((DisplayManager) context.getSystemService(Context.DISPLAY_SERVICE))
                .getDisplay(displayId);
        if (displayId != Display.DEFAULT_DISPLAY && display != null
                && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            // A desktop opens windows too small for the menu bar otherwise.
            final WindowMetrics metrics = getMetrics(
                    context.getApplicationContext().createDisplayContext(display));
            final Rect bounds = new Rect(metrics.getBounds());
            final Insets bars = getSystemBars(metrics);
            bounds.set(bounds.left + bars.left, bounds.top + bars.top,
                    bounds.right - bars.right, bounds.bottom - bars.bottom);
            options.setLaunchBounds(bounds);
        }
        return options.toBundle();
    }

    private boolean hasDesktop(Display display) {
        if (display.getDisplayId() == Display.DEFAULT_DISPLAY || !display.isValid()
                || (display.getFlags() & Display.FLAG_PRESENTATION) == 0
                || (display.getFlags() & Display.FLAG_PRIVATE) != 0)
            return false;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            final ActivityManager manager =
                    (ActivityManager) mActivity.getSystemService(Context.ACTIVITY_SERVICE);
            if (!manager.isActivityStartAllowedOnDisplay(mActivity, display.getDisplayId(),
                    new Intent(mActivity, mActivity.getClass())))
                return false;
        }

        final Context context = mActivity.getApplicationContext().createDisplayContext(display);
        return isDexConfiguration(context.getResources().getConfiguration()) || hasSystemBars(context);
    }

    /** Samsung adds these fields to Configuration. */
    private static boolean isDexConfiguration(Configuration configuration) {
        try {
            final Class<?> type = configuration.getClass();
            return type.getField("semDesktopModeEnabled").getInt(configuration)
                    == type.getField("SEM_DESKTOP_MODE_ENABLED").getInt(null);
        } catch (ReflectiveOperationException | RuntimeException e) {
            return false;
        }
    }

    static boolean hasTaskbar(Context context, Display display) {
        return hasSystemBars(context.getApplicationContext().createDisplayContext(display));
    }

    /** A desktop has a taskbar. A display that mirrors the device, or waits for slides, has none. */
    private static boolean hasSystemBars(Context displayContext) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                && !Insets.NONE.equals(getSystemBars(getMetrics(displayContext)));
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private static WindowMetrics getMetrics(Context displayContext) {
        return displayContext
                .createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null)
                .getSystemService(WindowManager.class).getMaximumWindowMetrics();
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private static Insets getSystemBars(WindowMetrics metrics) {
        return metrics.getWindowInsets().getInsetsIgnoringVisibility(WindowInsets.Type.systemBars());
    }
}
