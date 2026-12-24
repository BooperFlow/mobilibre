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

import android.os.Bundle;

import androidx.activity.ComponentActivity;
import androidx.activity.OnBackPressedCallback;

/**
 * Holds a window of a slide show when the document is on the desktop of an external display: the
 * presenter console on the device, or the slides when they cannot cover that desktop. What is in the
 * window belongs to PresentationWindows.
 */
public class SlideShowWindowActivity extends ComponentActivity {
    static final String EXTRA_ROLE = "role";

    /** Set while a slide show has windows of this kind. */
    static PresentationWindows sOwner = null;

    private PresentationWindows mOwner = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (mOwner != null)
                    mOwner.endSlideShow();
                else
                    finish();
            }
        });

        // The show may have ended while this was starting.
        if (sOwner == null || !sOwner.attachActivity(this, getRole())) {
            finishAndRemoveTask();
            return;
        }
        mOwner = sOwner;
    }

    String getRole() {
        return getIntent().getStringExtra(EXTRA_ROLE);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && mOwner != null && PresentationWindows.ROLE_CONSOLE.equals(getRole()))
            mOwner.placeWaitingShow();
    }

    @Override
    protected void onDestroy() {
        if (mOwner != null)
            mOwner.onActivityDestroyed(this);
        super.onDestroy();
    }
}
