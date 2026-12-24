/* -*- js-indent-level: 8 -*- */
/*
 * Copyright the Collabora Office contributors.
 *
 * SPDX-License-Identifier: MPL-2.0
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.
 */

/*
 * Impress.PaneOperator - uses a pane of the engine in the sidebar the way the user would, for what
 * the engine offers only there.
 */

/* global app */

abstract class PaneOperator {
	/// How long a step of the pane may take before it counts as failed.
	private static readonly STEP_TIMEOUT_MS = 8000;
	private static readonly POLL_MS = 40;

	private queue: Promise<unknown> = Promise.resolve();

	protected constructor(
		private readonly deckId: string,
		/// a widget that tells by its presence that the pane is complete
		private readonly keyWidgetId: string,
	) {}

	/// Runs the steps with the pane open, after the ones asked for before, as the two would mix.
	protected inPane(
		openingMs: number,
		steps: () => Promise<boolean>,
	): Promise<boolean> {
		const run = async () => {
			if (!this.isPaneOpen()) {
				app.map.sendUnoCommand(app.map.sidebar.commandForDeck(this.deckId));
				if (!(await this.until(() => this.isPaneOpen()))) return false;
				await this.wait(openingMs);
			}
			return steps();
		};
		const result = this.queue.then(run);
		this.queue = result.catch(() => undefined);
		return result;
	}

	protected isPaneOpen(): boolean {
		return (
			app.map.sidebar.showsDeck(this.deckId) &&
			!!this.getWidget(this.keyWidgetId)
		);
	}

	protected getWidget(id: string): any {
		return app.map.sidebar.getWidgetModel(id);
	}

	protected isEnabled(id: string): boolean {
		const enabled = this.getWidget(id)?.enabled;
		return enabled !== false && enabled !== 'false';
	}

	protected getEntries(id: string): any[] {
		return this.getWidget(id)?.entries || [];
	}

	protected send(id: string, event: string, data: string, type: string) {
		app.map.sidebar.sendWidgetEvent(id, event, data, type);
	}

	protected wait(ms: number): Promise<void> {
		return new Promise((resolve) => setTimeout(resolve, ms));
	}

	protected until(
		condition: () => boolean,
		timeoutMs: number = PaneOperator.STEP_TIMEOUT_MS,
	): Promise<boolean> {
		const end = Date.now() + timeoutMs;
		return new Promise((resolve) => {
			const check = () => {
				if (condition()) resolve(true);
				else if (Date.now() > end) resolve(false);
				else setTimeout(check, PaneOperator.POLL_MS);
			};
			check();
		});
	}
}
