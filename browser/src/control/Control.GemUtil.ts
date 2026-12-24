/* -*- js-indent-level: 8 -*- */
/*
 * SPDX-License-Identifier: MPL-2.0
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/**
 * GemUtil is a separate Android app that summarises text with a neural network
 * on the device. Its window gets the selected text, or all the text of a text
 * document without a selection, and its result can replace the selection.
 */
class GemUtil {
	/** The commands for the menus, with the name of each. */
	public static commands(): Array<{ id: string; name: string; icon: string }> {
		return [
			{
				id: 'gemutil-summary',
				name: _('Summary in GemUtil'),
				icon: 'lc_aichat_summarize.svg',
			},
			{
				id: 'gemutil-notes',
				name: _('Notes in GemUtil'),
				icon: 'lc_aichat_makebullets.svg',
			},
		];
	}

	/** An intent with more text than this may not reach the other app. */
	private static readonly maxLength = 200000;
	private static readonly timeoutMs = 5000;
	private static busy = false;
	/** The selection ended with the end of a paragraph. */
	private static endsParagraph = false;

	public static isAvailable(): boolean {
		return (
			!!window.ThisIsTheAndroidApp &&
			!!window.COOLMessageHandler?.hasGemUtil?.()
		);
	}

	public static hasSelection(): boolean {
		return !!app.activeDocument?.activeView.hasTextSelection;
	}

	public static async open(command: string): Promise<void> {
		if (GemUtil.busy || !GemUtil.isAvailable()) return;
		GemUtil.busy = true;
		try {
			await GemUtil.sendText(command === 'gemutil-notes');
		} catch (error) {
			app.console.warn('GemUtil: ' + error);
			app.map.uiManager.showSnackbar(_('Could not read the text'));
		} finally {
			GemUtil.busy = false;
		}
	}

	private static async sendText(notes: boolean): Promise<void> {
		const docType = app.map.getDocType();
		const wholeDocument = docType === 'text' && !GemUtil.hasSelection();
		if (wholeDocument) await GemUtil.selectAll();

		let text = '';
		try {
			text = await GemUtil.fetchSelection(docType);
		} finally {
			if (wholeDocument) app.socket.sendMessage('resetselection');
		}

		if (!text.trim()) {
			app.map.uiManager.showSnackbar(_('Select the text first'));
			return;
		}
		if (text.length > GemUtil.maxLength) {
			app.map.uiManager.showSnackbar(
				_('The text is too long for GemUtil, select a part of it'),
			);
			return;
		}

		// The lines of a summary would overwrite the cells below the selected
		// ones, and a summary of the whole document is not meant to replace it.
		const canReplace =
			!wholeDocument && docType !== 'spreadsheet' && app.map.isEditMode();
		GemUtil.endsParagraph = /[\r\n]$/.test(text);
		window.COOLMessageHandler?.openGemUtil(text, notes, canReplace);
	}

	private static selectAll(): Promise<void> {
		// In a table Select All takes one cell, so it starts from the top.
		app.map.sendUnoCommand('.uno:GoToStartOfDoc');
		app.map.sendUnoCommand('.uno:SelectAll');
		const end = Date.now() + GemUtil.timeoutMs;
		return new Promise((resolve) => {
			// An empty document never gets a selection.
			const check = () => {
				if (GemUtil.hasSelection() || Date.now() >= end) resolve();
				else setTimeout(check, 50);
			};
			check();
		});
	}

	private static fetchSelection(docType: string): Promise<string> {
		// Writer and Calc answer with every format asked for, the others with
		// the first one only.
		const mimeType =
			docType === 'text' || docType === 'spreadsheet' ?
				'text/html,text/plain;charset=utf-8'
			:	'text/plain;charset=utf-8';
		return new Promise((resolve, reject) => {
			const done = () => {
				clearTimeout(timeout);
				app.map.off('textselectioncontent', onText);
				app.map.off('complexselection', onComplex);
			};
			const onText = (e: any) => {
				done();
				resolve(e.plainText || e.html || '');
			};
			// Something without text, such as a picture.
			const onComplex = () => {
				done();
				resolve('');
			};
			const timeout = setTimeout(() => {
				done();
				reject(new Error('no answer with the selected text'));
			}, GemUtil.timeoutMs);
			app.map.on('textselectioncontent', onText);
			app.map.on('complexselection', onComplex);
			app.socket.sendMessage('gettextselection mimetype=' + mimeType);
		});
	}

	/** Puts the text that came back in place of the selection. */
	public static insertResult(): void {
		let text = window.COOLMessageHandler?.takeGemUtilResult?.();
		if (!text) return;
		// Otherwise the next paragraph would join the last line. Writer skips the
		// last line end of a pasted text, so it gets one more.
		if (GemUtil.endsParagraph)
			text = text.trimEnd() + (app.map.getDocType() === 'text' ? '\n\n' : '\n');
		// The bridge carries strings only, see ChildSession::paste.
		const bytes = new TextEncoder().encode(text);
		const base64 = window.btoa(
			Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(''),
		);
		app.socket.sendMessage(
			'paste mimetype=text/plain;charset=utf-8\n' + base64,
		);
	}
}
