import type { Result } from '../core/domain.ts';
import type { Gate } from '../core/gates.ts';
import type { CircuitLayout, LayoutGate } from './layout.ts';
import { GEOMETRY, columnCenterX, qubitY, wireEndX, wireStartX } from './layout.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface DragPreview {
    fromIndex: number;
    /** Dragged pointer is outside any valid drop target; releasing removes the gate. */
    remove?: boolean;
}

/** A preview gate drawn on top of the layout without reflowing it. */
export interface GhostPreview {
    gate: LayoutGate;
    /** Horizontal center; defaults to the gate's scheduled column center. */
    x?: number;
    placement?: boolean;
}

/** Qubit drag preview state: dragged row, target row or removal when dropped outside. */
export interface QubitDragPreview {
    from: number;
    to?: number;
    remove?: boolean;
}

export interface RenderOptions {
    selectedIndex?: number;
    drag?: DragPreview;
    ghost?: GhostPreview;
    /** Real qubit count; rows at or beyond it are drawn as dashed preview wires. */
    baseQubits?: number;
    /** Per-qubit outcome probabilities; when present, drawn at the end of each wire. */
    qubitResults?: readonly QubitOutcome[];
    /** Qubit row being dragged/reordered. */
    qubitDrag?: QubitDragPreview;
}

/** Marginal measurement probabilities for one qubit (zero + one = 1 for normalized outcomes). */
export interface QubitOutcome {
    zero: number;
    one: number;
}

/**
 * Per-qubit marginals derived from the simulation result rows. The synthetic all-constant row
 * (probability 1 with `undefined` for varying qubits) is excluded so probabilities are not double-counted.
 */
export const summarizeQubitResults = (results: readonly Result[], qubits: number): QubitOutcome[] => {
    const outcomeRows = results.filter((row) => !row.values.some((value) => value === undefined));
    const summaries: QubitOutcome[] = [];
    for (let qubit = 0; qubit < qubits; ++qubit) {
        let zero = 0;
        let one = 0;
        for (const row of outcomeRows) {
            const value = row.values[qubit];
            if (value === true) {
                one += row.probability;
            } else if (value === false) {
                zero += row.probability;
            }
        }
        if (zero === 0 && one === 0) {
            // No varied outcome rows (e.g. all outcomes were filtered out): fall back to a fixed value.
            const fixed = results.find((row) => row.values[qubit] !== undefined);
            if (fixed) {
                if (fixed.values[qubit] === true) {
                    one = fixed.probability;
                } else {
                    zero = fixed.probability;
                }
            }
        }
        summaries.push({ zero, one });
    }
    return summaries;
};

const formatPercent = (probability: number): string => {
    const percent = probability * 100;
    const text = percent >= 10 ? percent.toFixed(1) : percent.toFixed(2);
    return `${text.replace(/\.0+$/u, '').replace(/(\.\d*?)0+$/u, '$1')}%`;
};

const formatQubitOutcome = ({ zero, one }: QubitOutcome): string => {
    const epsilon = 1e-6;
    if (zero <= epsilon && one <= epsilon) {
        return '→ 0/1';
    }
    if (one <= epsilon) {
        return `→ 0 (${formatPercent(zero)})`;
    }
    if (zero <= epsilon) {
        return `→ 1 (${formatPercent(one)})`;
    }
    return `→ 0/1 (${formatPercent(zero)} / ${formatPercent(one)})`;
};

export interface GateRenderState {
    selected?: boolean;
    dragging?: boolean;
    removing?: boolean;
    ghost?: boolean;
    placement?: boolean;
    /** Horizontal center override (used to draw a preview gate between columns). */
    x?: number;
}

const svgEl = <K extends keyof SVGElementTagNameMap>(
    tag: K,
    attributes: Record<string, string | number> = {},
): SVGElementTagNameMap[K] => {
    const element = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attributes)) {
        element.setAttribute(key, String(value));
    }
    return element;
};

const addText = (
    parent: Element,
    content: string,
    attributes: Record<string, string | number>,
): void => {
    const text = svgEl('text', attributes);
    text.textContent = content;
    parent.append(text);
};

/** Yellow sticky-note styling shared by both comment gate types. */
const COMMENT_FILL = '#fef08a';
const COMMENT_TEXT_FILL = '#713f12';
const COMMENT_WIDTH = 66;

/** Greedy word wrap with hard-splitting of long words and an ellipsis when lines overflow. */
const wrapCommentLines = (text: string, maxChars: number, maxLines: number): string[] => {
    const normalized = text.replace(/\s+/gu, ' ').trim();
    if (!normalized || maxChars < 1 || maxLines < 1) {
        return [];
    }
    const words: string[] = [];
    for (const word of normalized.split(' ')) {
        if (word.length <= maxChars) {
            words.push(word);
            continue;
        }
        for (let start = 0; start < word.length; start += maxChars) {
            words.push(word.slice(start, start + maxChars));
        }
    }
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
        if (!current) {
            current = word;
        } else if (current.length + 1 + word.length <= maxChars) {
            current += ` ${word}`;
        } else {
            lines.push(current);
            current = word;
        }
    }
    if (current) {
        lines.push(current);
    }
    if (lines.length > maxLines) {
        const kept = lines.slice(0, maxLines);
        const last = kept[maxLines - 1];
        kept[maxLines - 1] = last.length >= maxChars ? `${last.slice(0, maxChars - 1)}…` : `${last}…`;
        return kept;
    }
    return lines;
};

/**
 * Draw a comment gate as a yellow sticky note. One-qubit comments look like a gate box on that
 * wire; all-qubit comments are a tall rectangle spanning every wire with text rotated 90 degrees.
 */
const renderCommentShape = (
    group: SVGGElement,
    gate: Gate,
    operation: LayoutGate['operation'],
    cx: number,
    rows: number[],
    qubits: number,
    stroke: string,
    strokeWidth: number,
): void => {
    const text = operation.text ?? '';
    const outline = Math.max(strokeWidth, 1.5);
    if (gate.allQubits) {
        const top = qubitY(0) - GEOMETRY.gateSize / 2;
        const bottom = qubitY(Math.max(qubits - 1, 0)) + GEOMETRY.gateSize / 2;
        const height = bottom - top;
        group.append(svgEl('rect', {
            x: cx - COMMENT_WIDTH / 2, y: top, width: COMMENT_WIDTH, height, rx: 10,
            fill: COMMENT_FILL, stroke, 'stroke-width': outline,
        }));
        const fontSize = 10;
        const lineHeight = 12;
        const maxChars = Math.max(4, Math.floor((height - 20) / 6));
        const lines = wrapCommentLines(text, maxChars, 4);
        const centerY = (top + bottom) / 2;
        lines.forEach((line, index) => {
            const offset = (index - (lines.length - 1) / 2) * lineHeight;
            const x = cx + offset;
            const element = svgEl('text', {
                x, y: centerY,
                transform: `rotate(-90 ${x} ${centerY})`,
                'text-anchor': 'middle', 'dominant-baseline': 'middle',
                'font-size': fontSize, 'font-weight': 600,
                fill: COMMENT_TEXT_FILL, 'pointer-events': 'none',
            });
            element.textContent = line;
            group.append(element);
        });
        return;
    }
    const y = qubitY(rows[0] ?? 0);
    const height = GEOMETRY.gateSize;
    group.append(svgEl('rect', {
        x: cx - COMMENT_WIDTH / 2, y: y - height / 2, width: COMMENT_WIDTH, height, rx: 10,
        fill: COMMENT_FILL, stroke, 'stroke-width': outline,
    }));
    const fontSize = 9;
    const lineHeight = 10.5;
    const lines = wrapCommentLines(text, 10, 3);
    lines.forEach((line, index) => {
        const offset = (index - (lines.length - 1) / 2) * lineHeight;
        addText(group, line, {
            x: cx, y: y + 1 + offset, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
            'font-size': fontSize, 'font-weight': 600, fill: COMMENT_TEXT_FILL, 'pointer-events': 'none',
        });
    });
};

const appendMultiGateShapes = (
    group: SVGGElement,
    gate: Gate,
    rows: number[],
    cx: number,
    stroke: string,
    strokeWidth: number,
): void => {
    const yAt = (argumentIndex: number): number => qubitY(rows[argumentIndex] ?? 0);
    const firstY = yAt(0);
    const lastY = yAt(Math.max(rows.length - 1, 0));

    if (rows.length > 1) {
        group.append(svgEl('line', {
            x1: cx, y1: firstY, x2: cx, y2: lastY,
            stroke, 'stroke-width': strokeWidth,
        }));
    }

    const addControl = (y: number): void => {
        group.append(svgEl('circle', { cx, cy: y, r: 6, fill: '#0f172a', stroke }));
    };
    const addCross = (y: number, half: number = 11): void => {
        group.append(svgEl('line', {
            x1: cx - half, y1: y - half, x2: cx + half, y2: y + half,
            stroke, 'stroke-width': 3,
        }));
        group.append(svgEl('line', {
            x1: cx - half, y1: y + half, x2: cx + half, y2: y - half,
            stroke, 'stroke-width': 3,
        }));
    };
    const addPlusTarget = (y: number): void => {
        const radius = 15;
        group.append(svgEl('circle', {
            cx, cy: y, r: radius, fill: '#ffffff', stroke, 'stroke-width': Math.max(strokeWidth, 1.6),
        }));
        group.append(svgEl('line', {
            x1: cx - radius, y1: y, x2: cx + radius, y2: y, stroke, 'stroke-width': Math.max(strokeWidth, 1.6),
        }));
        group.append(svgEl('line', {
            x1: cx, y1: y - radius, x2: cx, y2: y + radius, stroke, 'stroke-width': Math.max(strokeWidth, 1.6),
        }));
    };
    const addMiniBox = (y: number, label: string): void => {
        const size = 32;
        group.append(svgEl('rect', {
            x: cx - size / 2, y: y - size / 2, width: size, height: size, rx: 8,
            fill: gate.color, stroke, 'stroke-width': Math.max(strokeWidth, 1.6),
        }));
        addText(group, label, {
            x: cx, y: y + 1, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
            'font-size': 15, 'font-weight': 700, fill: '#0f172a', 'pointer-events': 'none',
        });
    };
    const addHalf = (y: number): void => {
        addText(group, '½', {
            x: cx + 13, y: y - 9, 'font-size': 10, 'font-weight': 700,
            fill: stroke, 'pointer-events': 'none',
        });
    };

    switch (gate.name) {
        case 'CX':
            addControl(yAt(0));
            if (rows.length > 1) {
                addPlusTarget(yAt(1));
            }
            break;
        case 'CY':
            addControl(yAt(0));
            if (rows.length > 1) {
                addMiniBox(yAt(1), 'Y');
            }
            break;
        case 'CZ':
            addControl(yAt(0));
            if (rows.length > 1) {
                addMiniBox(yAt(1), 'Z');
            }
            break;
        case 'SWAP':
            addCross(yAt(0));
            if (rows.length > 1) {
                addCross(yAt(1));
            }
            break;
        case '√SWAP':
            addCross(yAt(0));
            addHalf(yAt(0));
            if (rows.length > 1) {
                addCross(yAt(1));
                addHalf(yAt(1));
            }
            break;
        case 'CCX':
            addControl(yAt(0));
            if (rows.length > 1) {
                addControl(yAt(1));
            }
            if (rows.length > 2) {
                addPlusTarget(yAt(2));
            }
            break;
        case 'CSWAP':
            addControl(yAt(0));
            if (rows.length > 1) {
                addCross(yAt(1));
            }
            if (rows.length > 2) {
                addCross(yAt(2));
            }
            break;
        default: {
            const top = Math.min(firstY, lastY) - GEOMETRY.gateSize / 2;
            const height = Math.abs(lastY - firstY) + GEOMETRY.gateSize;
            group.append(svgEl('rect', {
                x: cx - GEOMETRY.gateSize / 2, y: top,
                width: GEOMETRY.gateSize, height, rx: 10,
                fill: gate.color, stroke, 'stroke-width': Math.max(strokeWidth, 1.6),
            }));
            addText(group, gate.name, {
                x: cx, y: (firstY + lastY) / 2 + 1, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
                'font-size': 12, 'font-weight': 700, fill: '#0f172a', 'pointer-events': 'none',
            });
        }
    }
};

const renderGate = (
    parent: Element,
    layoutGate: LayoutGate,
    qubits: number,
    state: GateRenderState = {},
): void => {
    const { operation, gate, error, column, opIndex } = layoutGate;
    const selected = state.selected === true;
    const ghost = state.ghost === true;
    const cx = state.x ?? columnCenterX(column);
    const rows = operation.qi.map((qi) => (Number.isInteger(qi) && qi >= 0 && qi < qubits ? qi : 0));
    const displayRows = rows.length > 0 ? rows : [0];
    const ys = displayRows.map(qubitY);
    const firstY = Math.min(...ys);
    const lastY = Math.max(...ys);

    const classes = ['gate'];
    if (selected) {
        classes.push('selected');
    }
    if (error) {
        classes.push('invalid');
    }
    if (state.dragging) {
        classes.push('dragging');
    }
    if (state.removing) {
        classes.push('removing');
    }
    if (ghost) {
        classes.push('ghost');
    }
    if (state.placement) {
        classes.push('placement');
    }
    const attributes: Record<string, string | number> = {
        class: classes.join(' '),
        'data-gate': operation.gn,
    };
    if (!ghost) {
        attributes['data-op-index'] = opIndex;
    }
    const group = svgEl('g', attributes);
    const stroke = selected || ghost ? '#2563eb' : state.removing || error ? '#dc2626' : '#334155';
    const strokeWidth = selected || ghost ? 3 : state.removing || error ? 2.5 : 1.5;

    const title = svgEl('title');
    const args = operation.qi.map((qi) => `q${qi}`).join(', ');
    title.textContent = `${operation.gn}${gate ? ` — ${gate.desc}` : ''}`
        + `${args ? ` on ${args}` : ''}${operation.text ? ` — ${operation.text}` : ''}${error ? ` — ${error}` : ''}`;
    group.append(title);

    if (!gate) {
        const size = GEOMETRY.gateSize;
        group.append(svgEl('rect', {
            x: cx - size / 2, y: firstY - size / 2, width: size, height: size, rx: 10,
            fill: '#fee2e2', stroke, 'stroke-width': strokeWidth,
        }));
        addText(group, operation.gn.slice(0, 3), {
            x: cx, y: firstY + 1, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
            'font-size': 11, 'font-weight': 700, fill: '#991b1b', 'pointer-events': 'none',
        });
    } else if (gate.comment) {
        renderCommentShape(group, gate, operation, cx, displayRows, qubits, stroke, strokeWidth);
    } else if (gate.colspan === 1) {
        const size = GEOMETRY.gateSize;
        const y = qubitY(displayRows[0]);
        group.append(svgEl('rect', {
            x: cx - size / 2, y: y - size / 2, width: size, height: size, rx: 10,
            fill: gate.color, stroke, 'stroke-width': strokeWidth,
        }));
        const fontSize = gate.name.length >= 2 ? 14 : 19;
        addText(group, gate.name, {
            x: cx, y: y + 1, 'text-anchor': 'middle', 'dominant-baseline': 'middle',
            'font-size': fontSize, 'font-weight': 700, fill: '#0f172a', 'pointer-events': 'none',
        });
    } else {
        appendMultiGateShapes(group, gate, displayRows, cx, stroke, strokeWidth);
    }

    if (!ghost) {
        const pad = 8;
        const hitWidth = Math.max(GEOMETRY.gateSize, gate?.comment ? COMMENT_WIDTH : GEOMETRY.gateSize);
        const hitTop = gate?.allQubits ? qubitY(0) : firstY;
        const hitBottom = gate?.allQubits ? qubitY(Math.max(qubits - 1, 0)) : lastY;
        group.append(svgEl('rect', {
            x: cx - hitWidth / 2 - pad,
            y: hitTop - GEOMETRY.gateSize / 2 - pad,
            width: hitWidth + pad * 2,
            height: (hitBottom - hitTop) + GEOMETRY.gateSize + pad * 2,
            fill: 'transparent',
            'pointer-events': 'all',
        }));
    }
    parent.append(group);
};

/** Render the full circuit into the transformed world group. */
export const renderCircuit = (
    world: SVGGElement,
    layout: CircuitLayout,
    options: RenderOptions = {},
): void => {
    world.replaceChildren();
    const endX = wireEndX(layout);
    const realQubits = Math.min(layout.qubits, options.baseQubits ?? layout.qubits);

    for (let qubit = 0; qubit < layout.qubits; ++qubit) {
        const y = qubitY(qubit);
        const previewWire = qubit >= realQubits;
        const draggingQubit = options.qubitDrag?.from === qubit;
        const dropTarget = !previewWire && options.qubitDrag?.to === qubit && options.qubitDrag.from !== qubit;
        const wireClasses = ['wire'];
        if (previewWire) {
            wireClasses.push('preview-wire');
        }
        if (draggingQubit) {
            wireClasses.push('qubit-dragging');
        }
        if (dropTarget) {
            wireClasses.push('qubit-drop-target');
        }
        world.append(svgEl('line', {
            x1: wireStartX(), y1: y, x2: endX, y2: y,
            stroke: '#94a3b8', 'stroke-width': 2,
            class: wireClasses.join(' '),
        }));
        const labelClasses = ['qubit-label'];
        if (previewWire) {
            labelClasses.push('preview-label');
        }
        if (draggingQubit) {
            labelClasses.push(options.qubitDrag?.remove ? 'removing' : 'dragging');
        }
        addText(world, `q${qubit}`, {
            x: GEOMETRY.left - 60, y: y + 5,
            'text-anchor': 'end', 'font-size': 16, 'font-weight': 700,
            fill: '#475569', class: labelClasses.join(' '),
        });
        addText(world, '0 →', {
            x: wireStartX() - 2, y: y + 4,
            'text-anchor': 'end', 'font-size': 12, 'font-weight': 600,
            class: 'io-label input-label',
            'pointer-events': 'none',
        });
        const outcome = !previewWire ? options.qubitResults?.[qubit] : undefined;
        if (outcome) {
            addText(world, formatQubitOutcome(outcome), {
                x: endX + 2, y: y + 4,
                'text-anchor': 'start', 'font-size': 12, 'font-weight': 700,
                class: 'io-label output-label',
                'pointer-events': 'none',
            });
        }
        if (!previewWire) {
            // Transparent drag handle over the qubit label area (left of the wire start).
            const handle = svgEl('g', { class: 'qubit-handle', 'data-qubit-index': qubit });
            handle.append(svgEl('rect', {
                x: 0, y: y - GEOMETRY.rowHeight / 2,
                width: wireStartX(), height: GEOMETRY.rowHeight,
                fill: 'transparent', 'pointer-events': 'all',
            }));
            const handleTitle = svgEl('title');
            handleTitle.textContent = `q${qubit} — drag to reorder qubits, drag outside the rows to remove`;
            handle.append(handleTitle);
            world.append(handle);
        }
    }

    if (
        options.qubitDrag
        && !options.qubitDrag.remove
        && options.qubitDrag.to !== undefined
        && options.qubitDrag.to !== options.qubitDrag.from
    ) {
        addText(world, `q${options.qubitDrag.from}`, {
            x: GEOMETRY.left - 60, y: qubitY(options.qubitDrag.to) + 5,
            'text-anchor': 'end', 'font-size': 16, 'font-weight': 700,
            fill: '#2563eb', class: 'qubit-label qubit-ghost',
            'pointer-events': 'none',
        });
    }

    for (const gate of layout.gates) {
        renderGate(world, gate, layout.qubits, {
            selected: gate.opIndex === options.selectedIndex,
            dragging: gate.opIndex === options.drag?.fromIndex,
            removing: gate.opIndex === options.drag?.fromIndex && options.drag?.remove === true,
        });
    }

    if (options.ghost) {
        renderGate(world, options.ghost.gate, layout.qubits, {
            ghost: true,
            placement: options.ghost.placement === true,
            x: options.ghost.x,
        });
    }
};
