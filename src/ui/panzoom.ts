export interface ViewTransform {
    x: number;
    y: number;
    k: number;
}

export interface PanZoomOptions {
    onViewChange?: (view: ViewTransform) => void;
    /** Fired for a click (no drag) on the diagram background. */
    onBackgroundClick?: (clientX: number, clientY: number) => void;
}

const MIN_SCALE = 0.15;
const MAX_SCALE = 6;
const FIT_MAX_SCALE = 1.25;
const DRAG_THRESHOLD = 4;

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/** Pan/zoom controller for an SVG with a single transformed world group. */
export class PanZoom {
    view: ViewTransform = { x: 0, y: 0, k: 1 };
    private readonly pointers = new Map<number, { x: number; y: number }>();
    private dragStart: { x: number; y: number; viewX: number; viewY: number } | undefined;
    private pinchStart: { distance: number; midX: number; midY: number; view: ViewTransform } | undefined;
    private moved = false;
    private readonly cleanup: Array<() => void> = [];

    constructor(
        private readonly svg: SVGSVGElement,
        private readonly world: SVGGElement,
        private readonly options: PanZoomOptions = {},
    ) {
        this.listen(this.svg, 'pointerdown', this.onPointerDown as EventListener);
        this.listen(this.svg, 'pointermove', this.onPointerMove as EventListener);
        this.listen(this.svg, 'pointerup', this.onPointerUp as EventListener);
        this.listen(this.svg, 'pointercancel', this.onPointerUp as EventListener);
        this.listen(this.svg, 'wheel', this.onWheel as EventListener, { passive: false });
    }

    destroy(): void {
        for (const cleanup of this.cleanup) {
            cleanup();
        }
        this.cleanup.length = 0;
    }

    apply(): void {
        this.world.setAttribute(
            'transform',
            `translate(${this.view.x} ${this.view.y}) scale(${this.view.k})`,
        );
        this.options.onViewChange?.(this.view);
    }

    screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
        const rect = this.svg.getBoundingClientRect();
        return {
            x: (clientX - rect.left - this.view.x) / this.view.k,
            y: (clientY - rect.top - this.view.y) / this.view.k,
        };
    }

    zoomBy(factor: number, clientX?: number, clientY?: number): void {
        const rect = this.svg.getBoundingClientRect();
        const anchorX = clientX ?? rect.left + rect.width / 2;
        const anchorY = clientY ?? rect.top + rect.height / 2;
        const screenX = anchorX - rect.left;
        const screenY = anchorY - rect.top;
        const worldX = (screenX - this.view.x) / this.view.k;
        const worldY = (screenY - this.view.y) / this.view.k;
        const k = clamp(this.view.k * factor, MIN_SCALE, MAX_SCALE);
        this.view = { k, x: screenX - worldX * k, y: screenY - worldY * k };
        this.apply();
    }

    zoomIn(): void {
        this.zoomBy(1.2);
    }

    zoomOut(): void {
        this.zoomBy(1 / 1.2);
    }

    fit(contentWidth: number, contentHeight: number, padding: number = 28): void {
        const rect = this.svg.getBoundingClientRect();
        const width = Math.max(rect.width, 1);
        const height = Math.max(rect.height, 1);
        const k = clamp(
            Math.min((width - padding * 2) / contentWidth, (height - padding * 2) / contentHeight),
            MIN_SCALE,
            FIT_MAX_SCALE,
        );
        this.view = { k, x: (width - contentWidth * k) / 2, y: (height - contentHeight * k) / 2 };
        this.apply();
    }

    private setPanning(panning: boolean): void {
        this.svg.classList.toggle('panning', panning);
    }

    private listen(target: EventTarget, type: string, handler: EventListener, options?: AddEventListenerOptions): void {
        target.addEventListener(type, handler, options);
        this.cleanup.push(() => target.removeEventListener(type, handler, options));
    }

    private readonly onWheel = (event: WheelEvent): void => {
        event.preventDefault();
        const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0018));
        this.zoomBy(factor, event.clientX, event.clientY);
    };

    private readonly onPointerDown = (event: PointerEvent): void => {
        if (event.button !== 0) {
            return;
        }
        const target = event.target as Element | null;
        if (target?.closest('[data-op-index], [data-qubit-index]')) {
            // Let gate clicks select an operation and qubit handles start a qubit drag instead of a pan.
            return;
        }
        try {
            this.svg.setPointerCapture(event.pointerId);
        } catch {
            // Pointer capture is best-effort.
        }
        this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        this.setPanning(true);
        if (this.pointers.size === 1) {
            this.dragStart = {
                x: event.clientX,
                y: event.clientY,
                viewX: this.view.x,
                viewY: this.view.y,
            };
            this.pinchStart = undefined;
            this.moved = false;
        } else if (this.pointers.size === 2) {
            this.startPinch();
            this.moved = true;
        }
    };

    private readonly onPointerMove = (event: PointerEvent): void => {
        if (!this.pointers.has(event.pointerId)) {
            return;
        }
        this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

        if (this.pointers.size === 1 && this.dragStart) {
            const dx = event.clientX - this.dragStart.x;
            const dy = event.clientY - this.dragStart.y;
            if (!this.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
                this.moved = true;
            }
            if (this.moved) {
                this.view = {
                    k: this.view.k,
                    x: this.dragStart.viewX + dx,
                    y: this.dragStart.viewY + dy,
                };
                this.apply();
            }
        } else if (this.pointers.size === 2 && this.pinchStart) {
            const [a, b] = [...this.pointers.values()];
            const distance = Math.hypot(a.x - b.x, a.y - b.y);
            const midX = (a.x + b.x) / 2;
            const midY = (a.y + b.y) / 2;
            const start = this.pinchStart;
            if (start.distance <= 0) {
                return;
            }
            const rect = this.svg.getBoundingClientRect();
            const startWorldX = (start.midX - rect.left - start.view.x) / start.view.k;
            const startWorldY = (start.midY - rect.top - start.view.y) / start.view.k;
            const k = clamp(start.view.k * (distance / start.distance), MIN_SCALE, MAX_SCALE);
            this.view = {
                k,
                x: midX - rect.left - startWorldX * k,
                y: midY - rect.top - startWorldY * k,
            };
            this.apply();
        }
    };

    private readonly onPointerUp = (event: PointerEvent): void => {
        if (!this.pointers.has(event.pointerId)) {
            return;
        }
        const wasSinglePointer = this.pointers.size === 1 && !this.pinchStart;
        const wasMoved = this.moved;
        this.pointers.delete(event.pointerId);
        try {
            this.svg.releasePointerCapture(event.pointerId);
        } catch {
            // Ignore.
        }

        if (this.pointers.size === 0) {
            this.dragStart = undefined;
            this.pinchStart = undefined;
            this.moved = false;
            this.setPanning(false);
            if (wasSinglePointer && !wasMoved) {
                this.options.onBackgroundClick?.(event.clientX, event.clientY);
            }
        } else if (this.pointers.size === 1) {
            // Continue panning with the remaining pointer after a pinch.
            const [remaining] = [...this.pointers.values()];
            this.pinchStart = undefined;
            this.dragStart = {
                x: remaining.x,
                y: remaining.y,
                viewX: this.view.x,
                viewY: this.view.y,
            };
            this.moved = true;
        }
    };

    private startPinch(): void {
        const [a, b] = [...this.pointers.values()];
        if (!a || !b) {
            return;
        }
        this.dragStart = undefined;
        this.pinchStart = {
            distance: Math.hypot(a.x - b.x, a.y - b.y),
            midX: (a.x + b.x) / 2,
            midY: (a.y + b.y) / 2,
            view: { ...this.view },
        };
    }
}
