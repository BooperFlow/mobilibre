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
 * window.L.Control.NotebookbarPresentation - the tabs of a presentation laid out as in PowerPoint.
 * It arranges the buttons of the Impress notebookbar anew and adds the ones that are missing
 * there, so a button that Impress leaves out on a platform is left out here as well.
 */

/* global _ _UNO app JSDialog */

window.L.Control.NotebookbarPresentation = window.L.Control.NotebookbarImpress.extend({

	// The main tabs, in the order of PowerPoint. The ones that depend on what is selected follow
	// them, and the Format tab of Impress is not shown: its dialogs open from the Home tab.
	_mainTabs: [
		'File', 'Home', 'Insert', 'Draw', 'Design', 'Transition', 'Animation', 'Slideshow',
		'Review', 'View',
	],

	_droppedTabs: [ 'Format' ],

	// Puts the entries, tabs or pages of tabs, in the order of the main tabs. The labels and the
	// pages are matched by their place, so both go through here.
	_orderTabs: function(entries) {
		const place = (entry) => {
			const index = this._mainTabs.indexOf(entry.name);
			return index < 0 ? this._mainTabs.length : index;
		};
		return entries
			.filter((entry) => !this._droppedTabs.includes(entry.name))
			.sort((a, b) => place(a) - place(b));
	},

	getTabs: function() {
		const names = {
			'Table': _('Table Layout'),
			'Shape': _('Shape Format'),
			'Picture': _('Picture Format'),
			'Chart': _('Chart Design'),
			'MasterPage': _('Slide Master'),
		};
		const tabs = window.L.Control.NotebookbarImpress.prototype.getTabs.call(this)
			.map((tab) => names[tab.name] ? Object.assign({}, tab, { 'text': names[tab.name] }) : tab);
		tabs.push(
			{
				'id': 'Draw-tab-label',
				'text': _('Draw'),
				'name': 'Draw',
				'accessibility': { focusBack: false, combination: 'JI', de: null }
			},
			JSDialog.ImpressAnimationTab.getEntry());
		// A tab stays while objects are selected on the slide; the ones for the selected object
		// appear next to it.
		return this._orderTabs(tabs).map((tab) => this._mainTabs.includes(tab.name)
			? Object.assign({}, tab, { 'keepSelected': true }) : tab);
	},

	getTabsJSON: function() {
		const pages = window.L.Control.NotebookbarImpress.prototype.getTabsJSON.call(this);
		pages.push(this.getDrawTab(), this.getAnimationTab());
		return this._orderTabs(pages);
	},

	// The quick access buttons next to the tabs.
	getShortcutsBarData: function() {
		const data = window.L.Control.NotebookbarImpress.prototype.getShortcutsBarData.call(this);
		const toolbox = data.find((item) => item.id === 'shortcutstoolbox');
		if (toolbox)
			toolbox.children.push(
				{
					'id': 'quick-undo',
					'type': 'toolitem',
					'text': _UNO('.uno:Undo'),
					'command': '.uno:Undo',
					'isCustomTooltip': true
				},
				{
					'id': 'quick-redo',
					'type': 'toolitem',
					'text': _UNO('.uno:Redo'),
					'command': '.uno:Redo',
					'isCustomTooltip': true
				},
				{
					'id': 'quick-present',
					'type': 'customtoolitem',
					'text': _('From Beginning'),
					'command': 'presentation',
					'icon': 'lc_presentation.svg'
				});
		return data;
	},

	// The transitions and the animations have tabs of their own, their panes need no button here.
	getDefaultToolItems: function() {
		return window.L.Control.NotebookbarImpress.prototype.getDefaultToolItems.call(this)
			.filter((item) => item.command !== '.uno:ModifyPage' && item.command !== '.uno:CustomAnimation');
	},

	onCallback: function(objectType, eventType, object, data, builder) {
		const chosen = {
			'object_animations': (row) => this._applyAnimation(row),
			'presentation_themes': (row) => app.map.presentationThemes.apply(
				JSDialog.PresentationThemes.getThemes()[row]),
			'presentation_variants': (row) => app.map.presentationThemes.applyVariant(
				JSDialog.PresentationThemes.getVariants()[row]),
		}[object.id];
		if (chosen) {
			if (eventType === 'select') {
				chosen(parseInt(data));
				this._forgetChoice(object.id);
			}
			return true;
		}
		return window.L.Control.NotebookbarImpress.prototype.onCallback.call(
			this, objectType, eventType, object, data, builder);
	},

	// Returns a function that gives an item of a tab of Impress by its id, with other properties
	// where asked for, or an empty item, which is left out, when Impress does not have it now.
	_itemsOf: function(tabPage) {
		const items = new Map();
		const collect = (item) => {
			if (item.id) items.set(item.id, item);
			(item.children || []).forEach(collect);
		};
		collect(tabPage);
		return (id, changes) => items.has(id) ? Object.assign({}, items.get(id), changes) : {};
	},

	_impressTab: function(getter) {
		return this._itemsOf(window.L.Control.NotebookbarImpress.prototype[getter].call(this));
	},

	// A labelled group with the line that sets it apart from the next one.
	_group: function(id, name, children, more) {
		const shown = children.filter((child) => child.type);
		if (!shown.length)
			return [];
		return [
			Object.assign({
				'type': 'overflowgroup',
				'id': id,
				'name': name,
				'children': shown,
			}, more),
			{ type: 'separator', id: id + '-break', orientation: 'vertical' },
		];
	},

	// Two rows of small buttons, one array of items for each.
	_rows: function(...rows) {
		return {
			'type': 'container',
			'children': rows.map((items) => ({
				'type': 'toolbox',
				'children': items.filter((item) => item.type),
			})),
			'vertical': 'true',
		};
	},

	_uno: function(id, command, text, combination, changes) {
		return Object.assign({
			'id': id,
			'type': 'toolitem',
			'text': text,
			'command': command,
			'accessibility': { focusBack: true, combination: combination, de: null },
		}, changes);
	},

	// The groups without the line after the last one, on a page of their own.
	_page: function(name, groups) {
		const content = groups.flat();
		if (content.length && content[content.length - 1].type === 'separator')
			content.pop();
		return this.getTabPage(name, content);
	},

	getHomeTab: function() {
		const item = this._impressTab('getHomeTab');
		const insert = this._impressTab('getInsertTab');

		return this._page('Home', [
			this._group('home-clipboard', _('Clipboard'), item('home-clipboard').children),
			this._group('home-slides', _('Slides'), [
				item('home-create-slide:NewSlideLayoutMenu', { 'text': _('New Slide') }),
				this._rows(
					[
						item('home-change-layout:ChangeSlideLayoutMenu', { 'text': _('Layout'), 'inlineLabel': true }),
						insert('insert-duplicate-slide', { 'id': 'home-duplicate-slide', 'noLabel': true, 'inlineLabel': false }),
					],
					[
						item('home-assign-layout', { 'text': _('Reset Layout'), 'noLabel': false, 'inlineLabel': true }),
						insert('insert-delete-slide', { 'id': 'home-delete-slide', 'noLabel': true, 'inlineLabel': false }),
					]),
			]),
			this._group('home-character', _('Font'), item('home-character').children,
				{ 'more': item('home-character').more }),
			this._group('home-paragraph', _('Paragraph'), item('home-paragraph').children.concat([
				this._rows(
					[ item('home-cell-vertical-top'), item('home-cell-vertical-bottom') ],
					[ item('home-cell-vertical-center') ]),
			]), { 'more': item('home-paragraph').more }),
			this._group('home-drawing', _('Draw'), [
				item('home-basic-shapes:InsertShapesMenu', { 'noLabel': false }),
				{
					'id': 'home-arrange:PresentationArrangeMenu',
					'type': 'menubutton',
					'text': _('Arrange'),
					'icon': 'lc_arrangemenu.svg',
					'command': 'arrangeobjects',
					'accessibility': { focusBack: false, combination: 'GA', de: null }
				},
				this._rows(
					[ item('home-fill-color:ColorPickerMenu'), item('home-text') ],
					[ item('home-xline-color:ColorPickerMenu'), item('home-connector-tool-box:InsertConnectorsMenu') ]),
			]),
			this._group('home-editing', _('Editing'), [
				this._rows(
					[ item('home-search', { 'inlineLabel': true }) ],
					[ item('home-search-dialog', { 'inlineLabel': true }) ]),
			]),
		]);
	},

	getInsertTab: function() {
		const item = this._impressTab('getInsertTab');
		const home = this._impressTab('getHomeTab');
		const big = { 'noLabel': false };

		return this._page('Insert', [
			this._group('insert-slide', _('Slides'), [
				item('home-create-slide:NewSlideLayoutMenu', { 'text': _('New Slide') }),
				item('insert-import-slides'),
				item('insert-update-slide-links'),
			]),
			this._group('insert-tables', _('Tables'), [ item('insert-insert-table:InsertTableMenu', big) ]),
			this._group('insert-images', _('Images'), [
				item('insert-insert-graphic:InsertImageMenu', Object.assign({ 'text': _('Pictures') }, big)),
			]),
			this._group('insert-illustrations', _('Illustrations'), [
				item('insert-basic-shapes:InsertShapesMenu', big),
				this._rows(
					[ item('insert-line:InsertLinesMenu'), item('insert-curve:InsertCurvesMenu') ],
					[ home('home-connector-tool-box:InsertConnectorsMenu', { 'id': 'insert-connectors:InsertConnectorsMenu' }) ]),
				item('insert-insert-object-chart', { 'type': 'bigtoolitem', 'text': _('Chart') }),
			], { 'icon': 'lc_basicshapes.svg' }),
			this._group('insert-links', _('Links'), [
				item('HyperlinkDialog', { 'text': _('Hyperlink') }),
				item('insert-hyperlink-dialog'),
				item('insert-insert-remote-link'),
				this._uno('insert-action', '.uno:AnimationEffects', _('Action'), 'IA', { 'type': 'bigtoolitem' }),
			]),
			this._group('insert-comments', _('Comments'), [ item('insert-insert-annotation') ]),
			this._group('insert-text', _('Text'), [
				item('insert-insert-text', { 'text': _('Text Box') }),
				item('insert-header-and-footer', { 'type': 'bigtoolitem' }),
				this._rows(
					[
						item('insert-fontwork-gallery-floater'),
						item('insert-insert-date-field-var'),
						item('insert-insert-time-field-var'),
					],
					[
						item('insert-vertical-text', { 'type': 'toolitem' }),
						item('insert-insert-slide-field'),
						item('insert-insert-slides-field'),
					]),
			]),
			this._group('insert-symbols', _('Symbols'), [
				item('CharmapControl', { 'type': 'bigtoolitem' }),
				item('insert-QrCode'),
			]),
			this._group('insert-media', _('Media'), [ item('insert-insert-multimedia:InsertMultimediaMenu', big) ]),
		]);
	},

	getDrawTab: function() {
		const item = this._impressTab('getInsertTab');
		const home = this._impressTab('getHomeTab');
		const shape = this._impressTab('getShapeTab');
		const bigTool = { 'type': 'bigtoolitem' };

		return this._page('Draw', [
			this._group('draw-tools', _('Drawing Tools'), [
				this._uno('draw-pen', '.uno:Freeline_Unfilled', _('Pen'), 'PE', bigTool),
				item('insert-curve:InsertCurvesMenu', { 'id': 'draw-curves:InsertCurvesMenu', 'noLabel': false }),
			]),
			this._group('draw-shapes', _('Shapes'), [
				item('insert-line:InsertLinesMenu', { 'id': 'draw-lines:InsertLinesMenu', 'noLabel': false }),
				home('home-connector-tool-box:InsertConnectorsMenu', { 'id': 'draw-connectors:InsertConnectorsMenu', 'text': _('Connectors'), 'noLabel': false }),
				item('insert-basic-shapes:InsertShapesMenu', { 'id': 'draw-shapes-menu:InsertShapesMenu', 'noLabel': false }),
			]),
			this._group('draw-style', _('Shape Styles'), [
				this._rows(
					[ home('home-fill-color:ColorPickerMenu', { 'id': 'draw-fill-color:ColorPickerMenu', 'text': _('Shape Fill') }) ],
					[ home('home-xline-color:ColorPickerMenu', { 'id': 'draw-line-color:ColorPickerMenu', 'text': _('Shape Outline') }) ]),
			]),
			this._group('draw-edit', _('Arrange'), [
				{
					'id': 'draw-arrange:PresentationArrangeMenu',
					'type': 'menubutton',
					'text': _('Arrange'),
					'icon': 'lc_arrangemenu.svg',
					'command': 'arrangeobjects',
					'accessibility': { focusBack: false, combination: 'GA', de: null }
				},
				shape('shape-format-group', { 'id': 'draw-group' }),
				shape('shape-format-ungroup', { 'id': 'draw-ungroup' }),
				this._rows(
					[ shape('shape-flip-horizontal', { 'id': 'draw-flip-horizontal' }) ],
					[ shape('shape-flip-vertical', { 'id': 'draw-flip-vertical' }) ]),
			]),
		]);
	},

	getDesignTab: function() {
		const item = this._impressTab('getDesignTab');
		const view = this._impressTab('getViewTab');

		return this._page('Design', [
			this._group('design-themes', _('Themes'), [
				this._gallery('presentation_themes', 'H', this._pictures(JSDialog.PresentationThemes.getThemes())),
			], { 'icon': 'lc_masterslide.svg' }),
			this._group('design-variants', _('Variants'), [
				this._gallery('presentation_variants', 'V', this._pictures(JSDialog.PresentationThemes.getVariants())),
			], { 'icon': 'lc_themedialog.svg' }),
			this._group('design-customize', _('Customize'), [
				item('design-slide-size:SlideSizeMenu'),
				item('design-selectbackground'),
				item('design-videobackground'),
				view('view-master-view', { 'id': 'design-master-view', 'text': _('Slide Master') }),
				item('add-theme-dialog', { 'text': _('Add Theme') }),
			], { 'more': item('design-slide-layout').more }),
		]);
	},

	getTransitionTab: function() {
		const names = { 'transitions-group': _('Transition to This Slide') };
		const content = JSDialog.ImpressTransitionTab.getContent()
			.map((item) => names[item.id] ? Object.assign({}, item, { 'name': names[item.id] }) : item);
		return this.getTabPage(JSDialog.ImpressTransitionTab.getName(), content);
	},

	// The gallery of effects: a tap gives the selected object the effect.
	_getAnimationGallery: function() {
		const titles = [ _('Entrance'), _('Emphasis'), _('Exit Effects') ];
		const entries = [ { 'row': 0, 'text': _('None'), 'icon': 'lc_animation-none.svg' } ];
		let category = -1;
		JSDialog.ObjectAnimations.getEffects().forEach((effect, index) => {
			if (effect.category !== category) {
				category = effect.category;
				entries.push({ 'separator': true, 'text': titles[category] });
			}
			entries.push({ 'row': index + 1, 'text': effect.text, 'icon': effect.icon });
		});
		return entries.map((entry) => entry.separator ? entry : Object.assign({
			'selected': false,
			// an image of our own, which the gallery finds by the name of the icon
			'iconpath': 'animation',
		}, entry));
	},

	_applyAnimation: function(row) {
		const animations = app.map.objectAnimations;
		if (row === 0)
			animations.remove();
		else
			animations.apply(JSDialog.ObjectAnimations.getEffects()[row - 1]);
	},

	// The galleries offer what can be given and do not show what is in use, so that the same
	// entry can be chosen again for another object or slide.
	_forgetChoice: function(id) {
		app.layoutingService.appendLayoutingTask(() => {
			document.querySelectorAll('[id="' + id + '"] .ui-iconview-entry.selected')
				.forEach((entry) => {
					entry.classList.remove('selected');
					entry.setAttribute('aria-checked', 'false');
				});
			JSDialog.CloseAllDropdowns();
		});
	},

	_gallery: function(id, combination, entries, more) {
		return {
			'id': id + '-iconview-list',
			'type': 'iconviewlist',
			'accessibility': { focusBack: false, combination: combination, de: null },
			'children': [
				Object.assign({
					'id': id,
					'type': 'iconview',
					'allowNoSelection': true,
					'entries': entries,
				}, more),
			],
		};
	},

	// The entries of a gallery of pictures, which show their names as tooltips.
	_pictures: function(list) {
		return list.map((item, index) => ({
			'row': index,
			'selected': false,
			'tooltip': item.text,
			'image': item.image,
		}));
	},

	getAnimationTab: function() {
		const custom = (id, command, text, icon, combination, changes) => Object.assign({
			'id': id,
			'type': 'customtoolitem',
			'text': text,
			'command': command,
			'icon': icon,
			'accessibility': { focusBack: true, combination: combination, de: null },
		}, changes);
		const inline = { 'inlineLabel': true };

		return this._page('Animation', [
			this._group('animation-preview-group', _('Preview'), [
				custom('animation-preview', 'animationpreview', _('Preview'), 'lc_animation-preview.svg', 'P',
					{ 'type': 'bigcustomtoolitem' }),
			]),
			this._group('animation-gallery-group', _('Animation'), [
				this._gallery('object_animations', 'S', this._getAnimationGallery(),
					{ 'textWithIconEnabled': true }),
			], { 'icon': 'lc_customanimation.svg' }),
			this._group('animation-advanced', _('Advanced Animation'), [
				this._uno('animation-pane', '.uno:CustomAnimation', _('Animation Pane'), 'C', { 'type': 'bigtoolitem' }),
				this._uno('animation-trigger', '.uno:AnimationEffects', _('Action'), 'T', { 'type': 'bigtoolitem' }),
			]),
			this._group('animation-timing', _('Timing'), [
				{
					'id': 'animation-start:AnimationStartMenu',
					'type': 'menubutton',
					'text': _('Start Effect'),
					'icon': 'lc_presentation.svg',
					'command': 'animationstart',
					'accessibility': { focusBack: false, combination: 'ST', de: null }
				},
				this._rows(
					[ custom('animation-earlier', 'animationearlier', _('Move Earlier'), 'lc_moveup.svg', 'E', inline) ],
					[ custom('animation-later', 'animationlater', _('Move Later'), 'lc_movedown.svg', 'L', inline) ]),
			]),
		]);
	},

	getSlideshowTab: function() {
		const item = this._impressTab('getSlideshowTab');
		const canChooseView = !window.ThisIsAnApp || window.mode.isCODesktop();
		const start = (id, command, text, icon, combination) => ({
			'id': id,
			'type': 'bigcustomtoolitem',
			'text': text,
			'icon': icon,
			'command': command,
			'accessibility': { focusBack: true, combination: combination, de: null }
		});

		return this._page('Slideshow', [
			this._group('slide-start', _('Start Slide Show'), [
				start('slide-from-beginning', 'presentation', _('From Beginning'), 'lc_presentation.svg', 'B'),
				start('slide-from-current', 'presentation-currentslide', _('From Current Slide'), 'lc_presentation-currentslide.svg', 'C'),
				item('slide-presentation-follow'),
			]),
			this._group('slide-set-up', _('Set Up'), [
				item('showslide'),
				item('hideslide'),
				canChooseView ? item('slide-presenting-options-grid') : {},
			]),
		]);
	},

	getReviewTab: function() {
		const item = this._impressTab('getReviewTab');
		return this._page('Review', [
			this._group('review-proofing', _('Proofing'), [
				item('review-spell-dialog'),
				item('Review-Section-Language1'),
				item('review-autocorrect-dialog'),
			]),
			this._group('review-language', _('Language'), [ item('LanguageMenu') ]),
			this._group('review-comments', _('Comments'), item('review-comments').children),
			item('review-cleanup'),
		]);
	},

	getViewTab: function() {
		const item = this._impressTab('getViewTab');
		return this._page('View', [
			this._group('view-slide-view', _('Presentation Views'), [
				item('view-notes-menu', { 'text': _('Notes') }),
				this._impressTab('getSlideshowTab')('closemobile'),
			]),
			this._group('view-master-views', _('Master Views'), [ item('view-master-view', { 'text': _('Slide Master') }) ]),
			this._group('view-show', _('Show'), [
				this._rows([ item('showruler') ], [ item('showstatusbar') ]),
				this._rows([ item('home-grid-visible') ], [ item('home-grid-use') ]),
			]),
			this._group('view-zoom', _('Zoom'), item('view-zoom').children),
			this._group('view-window', _('Interface'), [
				item('view-side-bar'),
				item('view-shapes-deck'),
				item('collapsenotebookbar'),
				item('toggleuimode', { 'text': _('Classic View') }),
			]),
			item('toggledarktheme'),
			item('invertbackground'),
		]);
	},
});

window.L.control.notebookbarPresentation = function(options) {
	return new window.L.Control.NotebookbarPresentation(options);
};
