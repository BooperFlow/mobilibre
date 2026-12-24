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

/// The tabs of a presentation laid out as in PowerPoint, and the one-step animations.

describe('Presentation tabs as in PowerPoint', function () {
	const saved: any = {};
	let map: any;

	beforeEach(function () {
		saved.map = app.map;
		saved.tableStyles = app.tableStyles;
		saved.isSlideImportSupported = app.impress.isSlideImportSupported;
		saved.isAIAssistantAvailable = app.LOUtil.isAIAssistantAvailable;
		saved.makeHttpUrl = (window as any).makeHttpUrl;
		saved.params = window.L.Params;
		app.impress.isSlideImportSupported = () => false;
		app.LOUtil.isAIAssistantAvailable = () => false;
		(window as any).makeHttpUrl = (path: string) => path;
		window.L.Params = {} as any;
		map = {
			wopi: { _supportsRename: () => true, BaseFileName: 'slides.odp' },
			isReadOnlyMode: () => false,
			on: () => undefined,
			stateChangeHandler: { getItemValue: (): string => undefined },
			getDocType: () => 'presentation',
			offersFormControlDesignMode: () => false,
			_debug: {
				debugOn: false,
				enterRAF: () => undefined,
				exitRAF: () => undefined,
			},
			slideLinks: { hasLinks: () => false },
			uiManager: {
				getCurrentMode: () => 'notebookbar',
				isCommandVisible: () => true,
				isButtonVisible: () => true,
				isButtonEnabled: () => true,
				isTabVisible: () => true,
				getPresentFrom: () => PresentFrom.Beginning,
				getPresentView: () => PresentView.FullScreen,
			},
		};
		app.map = map;
		app.tableStyles = new TableStylesService();
	});

	afterEach(function () {
		app.map = saved.map;
		app.tableStyles = saved.tableStyles;
		app.impress.isSlideImportSupported = saved.isSlideImportSupported;
		app.LOUtil.isAIAssistantAvailable = saved.isAIAssistantAvailable;
		(window as any).makeHttpUrl = saved.makeHttpUrl;
		window.L.Params = saved.params;
	});

	function presentation(): any {
		const nb = new (window.L.Control as any).NotebookbarPresentation();
		nb.map = map;
		nb._map = map;
		return nb;
	}

	function allNodes(tree: any): any[] {
		if (Array.isArray(tree)) return tree.flatMap(allNodes);
		if (!tree || typeof tree !== 'object') return [];
		return [tree, ...allNodes(tree.children)];
	}

	it('has the main tabs of PowerPoint in its order', function () {
		const names = presentation()
			.getTabs()
			.map((tab: any) => tab.name);
		nodeassert.deepStrictEqual(names.slice(0, 10), [
			'File',
			'Home',
			'Insert',
			'Draw',
			'Design',
			'Transition',
			'Animation',
			'Slideshow',
			'Review',
			'View',
		]);
		nodeassert.ok(!names.includes('Format'));
	});

	it('has a page for each tab, in the same place', function () {
		const nb = presentation();
		nodeassert.deepStrictEqual(
			nb.getTabsJSON().map((page: any) => page.name),
			nb.getTabs().map((tab: any) => tab.name),
		);
	});

	it('has no empty group and no two buttons with one id on a tab', function () {
		for (const page of presentation().getTabsJSON()) {
			const nodes = allNodes(page.children);
			for (const group of nodes.filter((n) => n.type === 'overflowgroup'))
				nodeassert.ok(group.children.length, page.name + ' ' + group.id);
			const ids = nodes.map((n) => n.id).filter((id) => id);
			nodeassert.deepStrictEqual(
				ids.filter((id, i) => ids.indexOf(id) !== i),
				[],
				page.name,
			);
		}
	});

	it('finds each effect of the gallery in the list of the pane', function () {
		// The number of rows the engine lists: with the effects for text, and without them.
		for (const count of [57, 37, 56])
			nodeassert.strictEqual(ObjectAnimations.hasTextEffects(count), true);
		for (const count of [49, 24, 48])
			nodeassert.strictEqual(ObjectAnimations.hasTextEffects(count), false);
		nodeassert.strictEqual(ObjectAnimations.hasTextEffects(0), undefined);

		const effects = ObjectAnimations.getEffects();
		for (const effect of effects)
			for (const withText of [true, false])
				nodeassert.ok(ObjectAnimations.getRow(effect, withText) > 0, effect.id);

		const row = (id: string, withText: boolean) =>
			ObjectAnimations.getRow(
				effects.find((effect) => effect.id === id),
				withText,
			);
		nodeassert.strictEqual(row('appear', true), 1);
		nodeassert.strictEqual(row('fade-in', true), 22);
		nodeassert.strictEqual(row('teeter', true), 35);
		nodeassert.strictEqual(row('teeter', false), 23);
	});

	it('finds a theme by its place, and by its title in a list with others', function () {
		const themes = PresentationThemes.getThemes();
		const named = (name: string) => themes.find((t) => t.name === name);
		// The order the engine lists the themes in, whatever the language is.
		const listed = [
			'DNA, Candy, Focus, Piano, Vivid, Lights, Pencil, Sunset, Beehive, Freshes',
			'Vintage, Progress, Portfolio, Forestbird, Metropolis, Inspiration, Blue Curve',
			'Midnightblue, Yellow Idea, Grey Elegant, Blueprint Plans, Growing Liberty',
			'Nature Illustration',
		]
			.join(', ')
			.split(', ');
		nodeassert.strictEqual(listed.length, themes.length);
		const unknown = listed.map((_name, i) => 'title ' + i);
		listed.forEach((name, row) => {
			nodeassert.strictEqual(
				PresentationThemes.getRow(named(name), ['mine', ...listed]),
				row + 1,
			);
			nodeassert.strictEqual(
				PresentationThemes.getRow(named(name), unknown),
				row,
			);
		});
		// a list that is not complete yet
		nodeassert.strictEqual(
			PresentationThemes.getRow(named('Focus'), ['title 0', 'title 1']),
			-1,
		);
	});
});
