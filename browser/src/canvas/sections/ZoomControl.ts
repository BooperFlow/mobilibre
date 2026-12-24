// @ts-strict-ignore
/* -*- tab-width: 4 -*- */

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
 * ZoomControl - owns zooming for the document, replacing the leaflet map's
 * zoomIn/zoomOut/setZoom.
 *
 * It is a window section (covers the whole canvas) modelled on ScrollSection.
 * Zoom gestures are only acted on when they fall inside the document-anchor
 * (tiles) area. The animation runs through the section container's own loop:
 * `zoomTo` starts it, `onAnimate` advances one frame, `onAnimationEnded`
 * commits the final zoom. All the per-frame and final data updates (scale,
 * viewedRectangle, tile requests) are delegated to the active layout so this
 * class stays layout-agnostic.
 *
 * Every zoom is shown frame by frame. Menu, keyboard, status bar and Ctrl+wheel
 * zooms run through the container's animation loop. A pinch draws a frame for each
 * move of the fingers, and when they lift the animation loop takes the scale on
 * screen to the nearest zoom level. Tiles exist at whole levels only, so the zoom
 * itself is committed once, at the end.
 */

class ZoomControl extends CanvasSectionObject {
	processingOrder: number = app.CSections.ZoomControl.processingOrder;
	drawingOrder: number = app.CSections.ZoomControl.drawingOrder;
	zIndex: number = app.CSections.ZoomControl.zIndex;
	windowSection: boolean = true; // Covers the whole canvas, like ScrollSection.

	private static readonly zoomDurationMs: number = 250;
	// The way from the scale the fingers left to a zoom level is short.
	private static readonly settleDurationMs: number = 160;

	// True from the first zoom frame until the zoom is committed.
	private framesRunning: boolean = false;
	// The document point (twips) the frames pivot on, and the canvas point it stays under. With
	// no canvas point the document point goes to the middle of the view.
	private zoomAnchor: cool.SimplePoint | null = null;
	private zoomAnchorOnCanvas: cool.SimplePoint | undefined = undefined;
	private zoomFrameScale: number = 1; // Frame scale (relative to start) last drawn.

	// Animation state. The target is null while no animation runs.
	private zoomTarget: number | null = null;
	private zoomEndScale: number = 1; // Frame scale at the end (relative to start).
	// Frame scale (relative to start) at which the current leg of the animation starts. It is 1,
	// or the scale on screen when the fingers lifted or a later request moved the animation to a
	// new target.
	private zoomStartScale: number = 1;
	private animationDurationMs: number = ZoomControl.zoomDurationMs;

	constructor() {
		super(app.CSections.ZoomControl.name);
	}

	private get layout(): any {
		return app.activeDocument && app.activeDocument.activeLayout;
	}

	// True when a canvas (core-pixel) point falls inside the document-anchor
	// (tiles) section, i.e. the area zoom gestures act on.
	private inDocumentArea(point: cool.SimplePoint): boolean {
		const anchor = app.sectionContainer.getDocumentAnchorSection();
		if (!anchor) return false;
		const x = point.pX;
		const y = point.pY;
		return (
			x >= anchor.myTopLeft[0] &&
			x <= anchor.myTopLeft[0] + anchor.size[0] &&
			y >= anchor.myTopLeft[1] &&
			y <= anchor.myTopLeft[1] + anchor.size[1]
		);
	}

	// Public entry point that replaces map.setZoom/zoomIn/zoomOut for the
	// document. Zooms to `targetZoom` about `anchorTwips` (a document-space point
	// in twips; defaults to the current view anchor), which stays under
	// `anchorOnCanvas` when that is given.
	public zoomTo(
		targetZoom: number,
		anchorTwips?: cool.SimplePoint,
		animate: boolean = true,
		anchorOnCanvas?: cool.SimplePoint,
	): void {
		const layout = this.layout;
		if (!layout) return;

		// The fingers of a pinch have the zoom until they lift.
		if (this.pinching) return;

		// A request past the zoom range switches to or from the Overview slide
		// instead of zooming. It needs the unclamped request, so ask before
		// limiting.
		if (OverviewFade.handleZoomBeyondLimit(targetZoom)) return;

		const target = app.map._limitZoom(targetZoom);
		if (target === this.getTargetZoom()) return;

		this.closePopups();

		// When no explicit anchor is given, pivot on the current view centre,
		// captured here while the viewed rectangle still holds the old scale.
		if (animate && !window.L.Browser.cypressTest) {
			// A request during this section's own animation moves the animation to the new target.
			// The animation goes on from the scale on screen about the same point, and its end
			// commits the last target only.
			if (!this.framesRunning) {
				// Another section's animation holds the loop, so there is none for this zoom.
				if (app.sectionContainer.getAnimatingSectionName()) {
					this.commitDirectly(target, anchorTwips, anchorOnCanvas);
					return;
				}
				// The view's own anchor, such as the cell cursor of a sheet, stays where it is on
				// screen, so the first frame shows the document as it was.
				const anchor = anchorTwips || layout.zoomAnchorPoint();
				this.beginFrames(
					anchor,
					anchorTwips ? anchorOnCanvas : layout.canvasPointOfAnchor(anchor),
				);
			}
			this.animateTo(target, ZoomControl.zoomDurationMs);
			return;
		}

		if (this.framesRunning) this.finishFrames(target);
		else this.commitDirectly(target, anchorTwips, anchorOnCanvas);
	}

	private commitDirectly(
		target: number,
		anchorTwips?: cool.SimplePoint,
		anchorOnCanvas?: cool.SimplePoint,
	): void {
		this.layout.applyZoom(
			target,
			anchorTwips || this.layout.zoomAnchorPoint(),
			anchorTwips ? anchorOnCanvas : undefined,
		);
	}

	// Other views' cell cursor name popups are placed for the current scale.
	private closePopups(): void {
		if (app.map._docLayer._docType === 'spreadsheet')
			OtherViewCellCursorSection.closePopups();
	}

	// Switch the document to zoom frames about the anchor. The layout sets the tiles section up
	// for them, and each frame is a scale handed to it with showFrame.
	private beginFrames(
		anchor: cool.SimplePoint,
		anchorOnCanvas?: cool.SimplePoint,
	): void {
		this.framesRunning = true;
		this.zoomAnchor = anchor;
		this.zoomAnchorOnCanvas = anchorOnCanvas;
		this.zoomFrameScale = 1;
		this.layout.beginZoom(anchor, anchorOnCanvas);
	}

	private showFrame(scale: number): void {
		this.zoomFrameScale = scale;
		this.layout.stepZoom(scale);
	}

	// Leave the zoom frames and commit the zoom. The state is cleared first, so the zoom is
	// committed once even if the commit asks for another one.
	private finishFrames(target: number): void {
		const anchor = this.zoomAnchor;
		const anchorOnCanvas = this.zoomAnchorOnCanvas;
		this.framesRunning = false;
		this.zoomTarget = null;
		this.zoomAnchor = null;
		this.zoomAnchorOnCanvas = undefined;
		if (anchor) this.layout.endZoom(target, anchor, anchorOnCanvas);
	}

	// Take the zoom frames from the scale on screen to the target level, through the section
	// container's own animation loop (startAnimating -> onAnimate -> onDraw -> onAnimationEnded),
	// not the tile painter's requestAnimationFrame. The end of the animation commits the target.
	private animateTo(target: number, durationMs: number): void {
		const alreadyAnimating = this.zoomTarget !== null;
		this.zoomTarget = target;
		this.zoomStartScale = this.zoomFrameScale;
		this.zoomEndScale = app.activeDocument.getZoomScale(
			target,
			app.map.getZoom(),
		);
		this.animationDurationMs = durationMs;

		if (alreadyAnimating) this.resetAnimation();
		else if (
			Math.abs(this.zoomEndScale / this.zoomStartScale - 1) < 0.001 ||
			!this.startAnimating({})
		)
			this.finishFrames(target);
	}

	// One animation frame: move the zoom-frame scale from zoomStartScale to zoomEndScale
	// (target) and hand it to the layout, which the tiles section paints as this frame is
	// drawn. The scale changes by equal factors rather than equal steps, which the eye sees as
	// an even zoom, and slows down toward the end.
	public onAnimate(frameCount: number, elapsedTime: number): void {
		if (this.zoomTarget === null) return;
		const p = Math.min(1, elapsedTime / this.animationDurationMs);
		const eased = 1 - Math.pow(1 - p, 3);
		this.showFrame(
			this.zoomStartScale *
				Math.pow(this.zoomEndScale / this.zoomStartScale, eased),
		);
		// The frame at the final scale is still drawn, and the end comes after it.
		if (p === 1) this.containerObject.stopAnimating();
	}

	// The zoom that a relative zoom step starts from: the target of the running zoom animation,
	// or the current zoom when no zoom animation runs.
	public getTargetZoom(): number {
		return this.zoomTarget !== null ? this.zoomTarget : app.map.getZoom();
	}

	// Commit the final zoom when the animation finishes. There is no target when a pinch took
	// the frames over from the animation.
	public onAnimationEnded(frameCount: number, elapsedTime: number): void {
		if (this.zoomTarget !== null) this.finishFrames(this.zoomTarget);
	}

	// ---- Ctrl+wheel zoom ------------------------------------------------
	// Vertical wheel distance in pixels needed for one zoom level. A mouse wheel
	// notch in pixel mode is about 100 pixels, so it moves one level. A touchpad
	// pinch arrives as a fast stream of Ctrl+wheel events with deltas of a few
	// pixels each, so it needs a real finger movement for each level.
	private static readonly wheelPixelsPerLevel: number = 50;
	// Shortest time between two zoom level changes from the wheel.
	private static readonly wheelMinStepIntervalMs: number = 100;
	// Wheel distance gathered toward the next level. It starts again from zero
	// when the wheel has been idle for this long.
	private static readonly wheelIdleResetMs: number = 300;

	private wheelAccumulatedDelta: number = 0;
	private wheelLastEventTime: number = 0;
	private wheelLastStepTime: number = 0;

	// Ctrl+wheel zoom. ScrollSection routes the Ctrl+wheel here for Calc
	// (plain wheel stays scrolling). The zoom moves at most one level per step,
	// pivoting on the pointer. Steps that follow each other move the running animation on, so a
	// turn of the wheel is one continuous zoom.
	public onMouseWheel(
		point: cool.SimplePoint,
		delta: Array<number>,
		e: WheelEvent,
	): void {
		if (!e.ctrlKey || !this.layout) return;
		if (!this.inDocumentArea(point)) return;

		const now = performance.now();
		if (now - this.wheelLastEventTime > ZoomControl.wheelIdleResetMs)
			this.wheelAccumulatedDelta = 0;
		this.wheelLastEventTime = now;

		// A wheel that reports lines or pages moves one level per event. Pixel
		// deltas, from a touchpad pinch or a smooth-scrolling wheel, are added up
		// until they reach the distance for one level.
		const threshold = ZoomControl.wheelPixelsPerLevel;
		if (e.deltaMode === WheelEvent.DOM_DELTA_PIXEL)
			this.wheelAccumulatedDelta += e.deltaY;
		else this.wheelAccumulatedDelta = Math.sign(e.deltaY) * threshold;

		if (Math.abs(this.wheelAccumulatedDelta) < threshold) return;

		// The total holds at most one level, so a fast gesture does not queue up
		// several while the steps are spaced apart below.
		this.wheelAccumulatedDelta =
			Math.sign(this.wheelAccumulatedDelta) * threshold;
		if (now - this.wheelLastStepTime < ZoomControl.wheelMinStepIntervalMs)
			return;

		// Wheel up (deltaY < 0) zooms in.
		const step = this.wheelAccumulatedDelta < 0 ? 1 : -1;
		this.wheelAccumulatedDelta = 0;
		this.wheelLastStepTime = now;

		// The point under the mouse is handed on with where it stood, for a layout that keeps it
		// there.
		const anchor = this.layout.canvasToDocumentPoint(point);
		this.zoomTo(this.getTargetZoom() + step, anchor, true, point);
	}

	// ---- Pinch zoom -----------------------------------------------------
	// The document follows the fingers: each move draws a zoom frame at the scale the fingers
	// ask for, about the point between them.
	private pinching: boolean = false;
	// Distance between the two fingers, and the frame scale, that the scale is counted from.
	private pinchStartDistance: number | null = null;
	private pinchStartScale: number = 1;
	// The fingers the distance belongs to.
	private pinchFingers: string = '';
	// The zoom the fingers ask for, which can lie past the zoom range, or null before they move.
	private pinchRequestedZoom: number | null = null;

	public onMultiTouchStart(e: TouchEvent): void {
		this.pinchStartDistance = null;
		this.pinchRequestedZoom = null;
	}

	public onMultiTouchMove(
		point: cool.SimplePoint,
		distance: number,
		e: TouchEvent,
	): void {
		if (!this.layout || !distance) return;
		if (!this.inDocumentArea(point)) return;

		// The first move of two fingers fixes the distance that the scale is counted from. A
		// finger that is lifted and put down elsewhere starts the count again from the scale on
		// screen.
		const fingers = this.fingersOf(e);
		if (this.pinchStartDistance === null || fingers !== this.pinchFingers) {
			this.pinchStartDistance = distance;
			this.pinchFingers = fingers;
			this.pinchStartScale = this.framesRunning ? this.zoomFrameScale : 1;
			return;
		}

		if (!this.pinching) {
			this.pinching = true;
			this.closePopups();
			// Frames of an animation that still runs go on under the fingers.
			if (this.zoomTarget !== null) {
				this.zoomTarget = null;
				this.containerObject.stopAnimating();
				this.pinchStartScale = this.zoomFrameScale;
			}
			if (!this.framesRunning) {
				// An animation that ran when the fingers came down can have ended since. The
				// scale counts from the zoom it committed.
				this.pinchStartScale = 1;
				this.beginFrames(
					this.layout.canvasToDocumentPoint(point),
					point.clone(),
				);
			}
		}

		const activeDocument = app.activeDocument;
		const requested = activeDocument.getScaleZoom(
			(this.pinchStartScale * distance) / this.pinchStartDistance,
		);
		this.pinchRequestedZoom = requested;
		this.showFrame(activeDocument.getZoomScale(app.map._limitZoom(requested)));
		this.containerObject.requestReDraw();
	}

	private fingersOf(e: TouchEvent): string {
		return Array.from(e.touches)
			.map((touch) => touch.identifier)
			.join(' ');
	}

	public onMultiTouchEnd(e: TouchEvent): void {
		this.pinchStartDistance = null;
		if (!this.pinching) return;
		this.pinching = false;

		const requested = Math.round(this.pinchRequestedZoom);
		this.pinchRequestedZoom = null;
		const target = app.map._limitZoom(requested);

		// A pinch past the end of the zoom range can lead to or from the Overview slide.
		if (requested !== target && target === app.map.getZoom()) {
			this.finishFrames(target);
			OverviewFade.handleZoomBeyondLimit(requested);
			return;
		}

		if (window.L.Browser.cypressTest) this.finishFrames(target);
		else this.animateTo(target, ZoomControl.settleDurationMs);
	}
}
