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
 * Impress.ObjectAnimations - gives the selected object an effect in one step, as the Animations
 * tab of PowerPoint does. The engine has no command for that, only its animation pane, so the
 * steps the user would take in the pane are taken here.
 */

/* global _ app JSDialog */

/// The categories of the animation pane, in the order of its list.
enum AnimationCategory {
	Entrance = 0,
	Emphasis = 1,
	Exit = 2,
}

/// An effect offered on the Animation tab. The id is the preset of the engine, without its
/// "ooo-entrance-", "ooo-emphasis-" or "ooo-exit-" prefix.
interface ObjectAnimationEffect {
	category: AnimationCategory;
	id: string;
	text: string;
	icon: string;
}

/**
 * The effects of each category in the order the pane lists them, from the engine's Effects.xcu:
 * one array for each group, which has a title row of its own above it in the list. The pane
 * leaves out the effects marked with '*' when the object has no text.
 */
const paneEffects: { [category: number]: string[][] } = {
	[AnimationCategory.Entrance]: [
		(
			'appear fly-in venetian-blinds box checkerboard circle oval fly-in-slow diamond ' +
			'dissolve-in flash-once peek-in plus random-bars split diagonal-squares wedge wheel ' +
			'wipe random'
		).split(' '),
		'fade-in fade-in-and-swivel* fade-in-and-zoom expand'.split(' '),
		(
			'spiral-in swivel boomerang bounce movie-credits float breaks pinwheel falling-in* ' +
			'thread whip* sling magnify curve-up glide flip* fold*'
		).split(' '),
		(
			'stretchy zoom colored-lettering* ease-in turn-and-grow* rise-up unfold* ascend ' +
			'center-revolve descend spin-in compress'
		).split(' '),
	],
	[AnimationCategory.Emphasis]: [
		(
			'fill-color font* font-color* font-size* font-style* grow-and-shrink line-color ' +
			'spin transparency'
		).split(' '),
		(
			'bold-flash* color-over-by-word* reveal-underline* color-blend ' +
			'color-over-by-letter* complementary-color complementary-color-2 ' +
			'contrasting-color darken desaturate flash-bulb lighten'
		).split(' '),
		(
			'blast bold-reveal* style-emphasis* wave* blink physics-fall ' +
			'physics-shoot-right-return physics-shoot-left-return'
		).split(' '),
		'flicker grow-with-color* teeter shimmer*'.split(' '),
	],
	[AnimationCategory.Exit]: [
		(
			'disappear fly-out venetian-blinds box checkerboard circle crawl-out diamond ' +
			'dissolve flash-once peek-out plus random-bars diagonal-squares split wedge wheel ' +
			'wipe random'
		).split(' '),
		'fade-out fade-out-and-swivel* fade-out-and-zoom contract'.split(' '),
		(
			'swivel boomerang bounce movie-credits float breaks pinwheel swish* thread whip* ' +
			'sling magnify curve-down glide flip* fold* physics-fall-fade-out'
		).split(' '),
		(
			'collapse zoom colored-lettering* ease-out turn-and-grow* sink-down unfold* ' +
			'descend center-revolve ascend spin-out stretchy'
		).split(' '),
	],
};

class ObjectAnimations extends PaneOperator {
	/// A pane that has just opened reports the selection a moment after its content.
	private static readonly OPENING_MS = 500;
	/// How long the engine may take to show the chosen effect before it is chosen again.
	private static readonly CHOICE_MS = 3000;

	/// The effect chosen last, which stands in for the ones chosen while the engine was at work.
	private wanted: ObjectAnimationEffect | null = null;

	constructor() {
		super('SdCustomAnimationDeck', 'add_effect');
	}

	/// The effects in the order of the gallery. PowerPoint's names, on the engine's effects.
	static getEffects(): ObjectAnimationEffect[] {
		const effect = (category: AnimationCategory) => {
			const kind = ['entrance', 'emphasis', 'exit'][category];
			return (id: string, text: string, shape: string) => ({
				category,
				id,
				text,
				icon: 'lc_animation-' + kind + '-' + shape + '.svg',
			});
		};
		const entrance = effect(AnimationCategory.Entrance);
		const emphasis = effect(AnimationCategory.Emphasis);
		const exit = effect(AnimationCategory.Exit);
		return [
			entrance('appear', _('Appear'), 'appear'),
			entrance('fade-in', _('Fade'), 'fade'),
			entrance('fly-in', _('Fly In'), 'fly'),
			entrance('ascend', _('Float In'), 'float'),
			entrance('split', _('Split'), 'split'),
			entrance('wipe', _('Wipe'), 'wipe'),
			entrance('circle', _('Shape'), 'shape'),
			entrance('wheel', _('Wheel'), 'wheel'),
			entrance('random-bars', _('Random Bars'), 'bars'),
			entrance('zoom', _('Zoom'), 'zoom'),
			entrance('swivel', _('Swivel'), 'swivel'),
			entrance('bounce', _('Bounce'), 'bounce'),
			emphasis('flicker', _('Pulse'), 'pulse'),
			emphasis('teeter', _('Teeter'), 'teeter'),
			emphasis('spin', _('Spin'), 'spin'),
			emphasis('grow-and-shrink', _('Grow/Shrink'), 'zoom'),
			emphasis('desaturate', _('Desaturate'), 'fade'),
			emphasis('darken', _('Darken'), 'darken'),
			emphasis('lighten', _('Lighten'), 'lighten'),
			emphasis('transparency', _('Transparency'), 'transparency'),
			emphasis('fill-color', _('Object Color'), 'color'),
			emphasis('blink', _('Blink'), 'blink'),
			exit('disappear', _('Disappear'), 'appear'),
			exit('fade-out', _('Fade'), 'fade'),
			exit('fly-out', _('Fly Out'), 'fly'),
			exit('descend', _('Float Out'), 'float'),
			exit('split', _('Split'), 'split'),
			exit('wipe', _('Wipe'), 'wipe'),
			exit('circle', _('Shape'), 'shape'),
			exit('wheel', _('Wheel'), 'wheel'),
			exit('random-bars', _('Random Bars'), 'bars'),
			exit('zoom', _('Zoom'), 'zoom'),
			exit('swivel', _('Swivel'), 'swivel'),
			exit('bounce', _('Bounce'), 'bounce'),
		];
	}

	/// The rows of the pane's list for a category: the ids of the effects, and an empty string for
	/// the title of each group.
	private static listRows(
		category: AnimationCategory,
		withTextEffects: boolean,
	): string[] {
		const rows: string[] = [];
		for (const group of paneEffects[category]) {
			rows.push('');
			for (const name of group) {
				if (!name.endsWith('*')) rows.push(name);
				else if (withTextEffects) rows.push(name.slice(0, -1));
			}
		}
		return rows;
	}

	/// Tells by the length of the shown list if it has the effects for text, as the lists of the
	/// other categories then have too. Undefined for a list that is not known here.
	static hasTextEffects(rowCount: number): boolean | undefined {
		const categories = Object.keys(paneEffects).map(Number);
		return [true, false].find((withTextEffects) =>
			categories.some(
				(category) =>
					ObjectAnimations.listRows(category, withTextEffects).length ===
					rowCount,
			),
		);
	}

	static getRow(
		effect: ObjectAnimationEffect,
		withTextEffects: boolean,
	): number {
		return ObjectAnimations.listRows(effect.category, withTextEffects).indexOf(
			effect.id,
		);
	}

	/// Gives the selected object the effect. It takes the place of the one the object has.
	async apply(effect: ObjectAnimationEffect): Promise<boolean> {
		this.wanted = effect;
		return this.inPane(ObjectAnimations.OPENING_MS, async () => {
			// Another effect was chosen while this one had to wait.
			if (this.wanted !== effect) return false;

			if (!this.isEnabled('remove_effect')) {
				if (!this.isEnabled('add_effect')) return this.askToSelect();
				this.send('add_effect', 'click', '', 'pushbutton');
				if (!(await this.until(() => this.isEnabled('remove_effect'))))
					return false;
			}

			// While the engine finishes an earlier change it may show the effect in use again
			// between the two steps, which undoes the choice, so the outcome is checked.
			const applied =
				(await this.choose(effect)) ||
				(await this.choose(effect)) ||
				(await this.choose(effect));
			if (applied) return true;
			app.console.error('ObjectAnimations: not applied: ' + effect.id);
			return false;
		});
	}

	/// Chooses the effect in the pane, and tells if the object has it then.
	private async choose(effect: ObjectAnimationEffect): Promise<boolean> {
		const hasTextEffects = () =>
			ObjectAnimations.hasTextEffects(this.getEntries('effect_list').length);
		const selectCategory = () =>
			this.send('categorylb', 'selected', effect.category + ';', 'combobox');

		if (hasTextEffects() === undefined) {
			selectCategory();
			if (!(await this.until(() => hasTextEffects() !== undefined)))
				return false;
		}

		const withTextEffects = hasTextEffects();
		if (withTextEffects === undefined) return false;
		const row = ObjectAnimations.getRow(effect, withTextEffects);
		selectCategory();
		this.send('effect_list', 'select', String(row), 'treeview');

		const rowCount = ObjectAnimations.listRows(
			effect.category,
			withTextEffects,
		).length;
		return this.until(() => {
			const entries = this.getEntries('effect_list');
			return (
				entries.length === rowCount &&
				this.isSelected(entries[row]) &&
				this.getEntries('custom_animation_list').some((animation) =>
					this.getText(animation).includes(this.getText(entries[row])),
				)
			);
		}, ObjectAnimations.CHOICE_MS);
	}

	private isSelected(entry: any): boolean {
		return entry.selected === true || entry.selected === 'true';
	}

	private getText(entry: any): string {
		return entry.columns ?
				entry.columns.map((column: any) => column.text || '').join(' ')
			:	entry.text || '';
	}

	/// Takes the effects off the selected object.
	async remove(): Promise<boolean> {
		this.wanted = null;
		return this.press('remove_effect');
	}

	/// Plays the effect sooner or later than now.
	async move(sooner: boolean): Promise<boolean> {
		return this.press(sooner ? 'move_up' : 'move_down');
	}

	/// When the effect starts: 0 on click, 1 with the previous one, 2 after it.
	async setStart(start: number): Promise<boolean> {
		return this.inPane(ObjectAnimations.OPENING_MS, async () => {
			if (!this.isEnabled('start_effect_list')) return this.askToSelect();
			this.send('start_effect_list', 'selected', start + ';', 'combobox');
			return true;
		});
	}

	private async press(button: string): Promise<boolean> {
		return this.inPane(ObjectAnimations.OPENING_MS, async () => {
			if (!this.isEnabled(button)) return this.askToSelect();
			this.send(button, 'click', '', 'pushbutton');
			return true;
		});
	}

	private askToSelect(): boolean {
		app.map.uiManager.showSnackbar(
			_('Select an object on the slide first, then choose its animation'),
		);
		return false;
	}
}

JSDialog.ObjectAnimations = ObjectAnimations;
