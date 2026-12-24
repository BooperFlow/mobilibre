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
 * Impress.PresentationThemes - the themes and the colour variants of the Design tab. A theme is a
 * presentation template that comes with the app. The engine offers those only in its pane of
 * master slides, so a theme is chosen there; for the colours it has a command.
 */

/* global _ app JSDialog */

/// A theme of the gallery. The name is the title of its template.
interface PresentationTheme {
	name: string;
	text: string;
	image: string;
}

/// The colours of a theme: dark, light and six accents.
interface PresentationVariant {
	name: string;
	text: string;
	image: string;
}

class PresentationThemes extends PaneOperator {
	private static readonly LIST_ID = 'masterpageall_icons';
	/// The previews are asked for again after the engine has started with the new colours.
	private static readonly COLORING_MS = 500;

	constructor() {
		super('SdMasterPagesDeck', PresentationThemes.LIST_ID);
	}

	static getThemes(): PresentationTheme[] {
		const theme = (name: string, text: string) => ({
			name,
			text,
			// packed next to the web files by the build of the Android app
			image: '../presentation-themes/' + name.replace(/ /g, '_') + '.png',
		});
		return [
			theme('Beehive', _('Beehive')),
			theme('Blue Curve', _('Blue Curve')),
			theme('Blueprint Plans', _('Blueprint Plans')),
			theme('Candy', _('Candy')),
			theme('DNA', _('DNA')),
			theme('Focus', _('Focus')),
			theme('Forestbird', _('Forestbird')),
			theme('Freshes', _('Freshes')),
			theme('Grey Elegant', _('Grey Elegant')),
			theme('Growing Liberty', _('Growing Liberty')),
			theme('Inspiration', _('Inspiration')),
			theme('Lights', _('Lights')),
			theme('Metropolis', _('Metropolis')),
			theme('Midnightblue', _('Midnightblue')),
			theme('Nature Illustration', _('Nature Illustration')),
			theme('Pencil', _('Pencil')),
			theme('Piano', _('Piano')),
			theme('Portfolio', _('Portfolio')),
			theme('Progress', _('Progress')),
			theme('Sunset', _('Sunset')),
			theme('Vintage', _('Vintage')),
			theme('Vivid', _('Vivid')),
			theme('Yellow Idea', _('Yellow Idea')),
		];
	}

	/// The colour sets of the engine, from its *.theme files.
	static getVariants(): PresentationVariant[] {
		const variant = (name: string, text: string, colors: string) => ({
			name,
			text,
			image: PresentationThemes.drawColors(colors.split(' ')),
		});
		return [
			variant(
				'Office',
				_('Office'),
				'405060 E8E7E6 5075C5 F08035 A0A5AA FFCF0F 60A0D0 75B045',
			),
			variant(
				'Classic',
				_('Classic'),
				'2E2706 EEEEEE 3465A4 168253 D62E4E 729FCF 5EB91E EA7500',
			),
			variant(
				'Blue',
				_('Blue'),
				'101F36 E6ECF2 2A7DD1 3F8E9E 2485B5 536EA6 4968C4 3B4394',
			),
			variant(
				'Ocean',
				_('Ocean'),
				'0A1F33 F2F8FF 3621A3 1D36B3 185999 1E9595 0C751D 5F9429',
			),
			variant(
				'Green',
				_('Green'),
				'103614 E6F2E7 3FD23F 5F9E3F 3CB524 53A661 49C468 3B9460',
			),
			variant(
				'Forest',
				_('Forest'),
				'2E1202 F2EBE6 94382C 947068 B85B25 A67F32 42780C 336644',
			),
			variant(
				'Beach',
				_('Beach'),
				'363000 FDFBE9 EED51A 9DB5CF C5DC1E FF9B9B AFC5C0 D7A569',
			),
			variant(
				'Orange',
				_('Orange'),
				'362010 F2EBE6 D15D24 9E3F3F B53C24 A67C53 C49149 94763B',
			),
			variant(
				'Red',
				_('Red'),
				'361410 F2E7E6 D42A2A 9E3F5F B5243C A66153 C46849 94593B',
			),
			variant(
				'Sunset',
				_('Sunset'),
				'330000 E6DADA E4D52E ED8218 F55F31 F04856 B52461 801980',
			),
			variant(
				'Purple',
				_('Purple'),
				'2B1036 EFE6F2 A03FD1 5F3F9E 6D24B5 9853A6 BA49C4 943B94',
			),
			variant(
				'Rainbow',
				_('Rainbow'),
				'1C1C1C DDDDDD E61919 E5801A E4D52E 11973A 1A56E5 730D73',
			),
			variant(
				'Retro',
				_('Retro'),
				'33270F F2EEE6 996F54 BF734D BF994D CCC28F 6BB39B 6B9BB3',
			),
			variant(
				'Breeze',
				_('Breeze'),
				'31363B EFF0F1 DA4453 1D99F3 FDBC4B 2ECC71 C9CE3B F47750',
			),
			variant(
				'Chalk',
				_('Chalk'),
				'333436 E6EAF2 7283A3 779E6F 996F6B 74A6A6 A69D74 836691',
			),
			variant(
				'Grey',
				_('Grey'),
				'262626 F2F2F2 333333 4D4D4D 666666 808080 999999 B3B3B3',
			),
			variant(
				'Chart Classic',
				_('Chart Classic'),
				'000000 FFFFFF 004586 FF420E FFD320 579D1C 7E0021 83CAFF',
			),
		];
	}

	/// A small slide in the colours: its title in the dark one, and a bar in each accent.
	private static drawColors(colors: string[]): string {
		const [dark, light, ...accents] = colors;
		const bars = accents.map(
			(color, i) =>
				`<rect x="${8 + i * 14}" y="34" width="10" height="12" fill="#${color}"/>`,
		);
		return (
			'data:image/svg+xml,' +
			encodeURIComponent(
				'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 54">' +
					`<rect width="96" height="54" fill="#${light}"/>` +
					`<rect x="8" y="10" width="52" height="8" fill="#${dark}"/>` +
					bars.join('') +
					'</svg>',
			)
		);
	}

	/**
	 * The place of a theme in the list of the pane, or -1 when it is not there yet.
	 * @param titles - what the engine calls the listed themes, in translations of its own
	 */
	static getRow(theme: PresentationTheme, titles: string[]): number {
		// The engine lists its themes by the length of their encoded names, then by the names.
		const names = PresentationThemes.getThemes().map((listed) =>
			encodeURIComponent(listed.name),
		);
		if (names.length === titles.length) {
			names.sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
			return names.indexOf(encodeURIComponent(theme.name));
		}

		// With templates of the user in the list, or before it is complete, only a title tells.
		return titles.findIndex(
			(title) => title === theme.text || title === theme.name,
		);
	}

	/// Gives the theme to the selected slides, or to all of them when no more than one is selected.
	async apply(theme: PresentationTheme): Promise<boolean> {
		const sidebar = app.map.sidebar;
		const wasOpen = this.isPaneOpen();
		const shownBefore = sidebar.getShownDeck();

		return this.inPane(0, async () => {
			const getRow = () =>
				PresentationThemes.getRow(
					theme,
					this.getEntries(PresentationThemes.LIST_ID).map(
						(entry) => entry.tooltip || entry.text,
					),
				);
			// Without the theme in the list the pane stays, to choose from what is there.
			if (!(await this.until(() => getRow() >= 0))) return false;

			this.withAllSlides(() =>
				this.send(
					PresentationThemes.LIST_ID,
					'activate',
					String(getRow()),
					'iconview',
				),
			);

			if (!wasOpen)
				app.map.sendUnoCommand(
					sidebar.commandForDeck(shownBefore || 'SdMasterPagesDeck'),
				);
			return true;
		});
	}

	/// Changes the colours of the theme of the current slide, for all slides that have it.
	applyVariant(variant: PresentationVariant) {
		app.map.sendUnoCommand('.uno:ApplyTheme', {
			ThemeName: { type: 'string', value: variant.name },
		});
		// The engine reports the change for the slide on the screen only.
		setTimeout(
			() => app.map._docLayer._invalidateAllPreviews(),
			PresentationThemes.COLORING_MS,
		);
	}

	/// The engine gives a theme to the slides that are selected in its list of slides. It takes
	/// the messages in their order, so the selection can be put back at once.
	private withAllSlides(action: () => void) {
		const added: number[] = [];
		if (app.impress.getSelectedSlidesCount() <= 1)
			app.impress.partList.forEach((slide: any, index: number) => {
				if (!slide.selected && index !== app.map._docLayer._selectedPart)
					added.push(index);
			});
		added.forEach((index) => app.map.selectPart(index, 1, false));
		action();
		added.forEach((index) => app.map.selectPart(index, 0, false));
	}
}

JSDialog.PresentationThemes = PresentationThemes;
