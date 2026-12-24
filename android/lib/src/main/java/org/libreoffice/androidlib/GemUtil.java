/* -*- tab-width: 4; indent-tabs-mode: nil; c-basic-offset: 4; fill-column: 100 -*- */
/*
 * SPDX-License-Identifier: MPL-2.0
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

package org.libreoffice.androidlib;

import android.content.Context;
import android.content.Intent;

/**
 * GemUtil, a separate app that summarises text with a neural network on the device. Its window
 * takes the text of the document and gives back what replaces the selection. The text goes to
 * that app only.
 */
final class GemUtil {
    /** Also listed under queries in the manifest, or Android hides the app from this one. */
    private static final String PACKAGE = "dev.gemutil";
    private static final String ACTIVITY = "dev.hoversum.SummaryActivity";
    private static final String EXTRA_NOTES = "dev.hoversum.NOTES";

    private GemUtil() {}

    static boolean isInstalled(Context context) {
        return context.getPackageManager().resolveActivity(intent("", false, false), 0) != null;
    }

    /** The window with the notes on the text, or else with its summary. */
    static Intent intent(String text, boolean notes, boolean canReplace) {
        return new Intent(Intent.ACTION_PROCESS_TEXT)
                .setClassName(PACKAGE, ACTIVITY)
                .setType("text/plain")
                .putExtra(Intent.EXTRA_PROCESS_TEXT, text)
                .putExtra(Intent.EXTRA_PROCESS_TEXT_READONLY, !canReplace)
                .putExtra(EXTRA_NOTES, notes);
    }

    /** The text to put in the document, or null when the window was just closed. */
    static String result(int resultCode, Intent data) {
        if (resultCode != android.app.Activity.RESULT_OK || data == null)
            return null;
        final CharSequence text = data.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
        return text == null || text.length() == 0 ? null : text.toString();
    }
}
