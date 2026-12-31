import { expect, test, type Page } from '@playwright/test';

const GEOMETRY = {
    left: 92,
    top: 72,
    rowHeight: 64,
    columnWidth: 86,
};

const columnX = (column: number): number =>
    GEOMETRY.left + column * GEOMETRY.columnWidth + GEOMETRY.columnWidth / 2;

const qubitY = (qubit: number): number => GEOMETRY.top + qubit * GEOMETRY.rowHeight;

const worldToScreen = async (page: Page, worldX: number, worldY: number): Promise<{ x: number; y: number }> => {
    return page.evaluate(([x, y]) => {
        const svg = document.getElementById('circuit')!;
        const world = document.getElementById('world')!;
        const rect = svg.getBoundingClientRect();
        const match = /translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/.exec(
            world.getAttribute('transform') ?? '',
        );
        const tx = match ? Number(match[1]) : 0;
        const ty = match ? Number(match[2]) : 0;
        const scale = match ? Number(match[3]) : 1;
        return { x: rect.left + tx + x * scale, y: rect.top + ty + y * scale };
    }, [worldX, worldY] as const);
};

const placeGate = async (page: Page, gate: string, qubit: number, column: number): Promise<void> => {
    await page.selectOption('#gate-select', gate);
    const point = await worldToScreen(page, columnX(column), qubitY(qubit));
    await page.mouse.click(point.x, point.y);
};

const dragGateTo = async (page: Page, gate: string, worldX: number, worldY: number): Promise<void> => {
    const gateLocator = page.locator(`#world .gate[data-gate="${gate}"]`).first();
    const box = await gateLocator.boundingBox();
    expect(box).not.toBeNull();
    const startX = box!.x + box!.width / 2;
    const startY = box!.y + box!.height / 2;
    const target = await worldToScreen(page, worldX, worldY);
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y, { steps: 8 });
    await page.mouse.up();
};

test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#circuit')).toBeVisible();
    // The default Bell example is simulated on startup; wait for it so the editor is unblocked.
    await expect(page.locator('#results table')).toBeVisible({ timeout: 10_000 });
});

const clearCircuit = async (page: Page): Promise<void> => {
    await page.locator('#btn-menu').click();
    await page.locator('#btn-clear').click();
    await expect(page.locator('#world .gate')).toHaveCount(0);
};

test('loads and simulates the Bell example by default', async ({ page }) => {
    await expect(page.locator('#world .gate')).toHaveCount(4);
    await expect(page.locator('#world .gate[data-gate="COMMENT_ALL"]')).toHaveCount(1);
    await expect(page.locator('#world .gate[data-gate="COMMENT"]')).toHaveCount(1);
    await expect(page.locator('#world .gate[data-gate="H"]')).toHaveCount(1);
    await expect(page.locator('#world .gate[data-gate="CX"]')).toHaveCount(1);
    const results = page.locator('#results');
    await expect(results).toContainText('50%');
    await expect(results).toContainText('q0');
    await expect(results).toContainText('q1');
    await expect(page.locator('#btn-simulate')).toBeHidden();
});

test('menu is visible and opens without being clipped', async ({ page }) => {
    const menu = page.locator('#btn-menu');
    await expect(menu).toBeVisible();
    await expect(menu).toBeInViewport();

    await menu.click();
    const dropdown = page.locator('#menu-dropdown');
    await expect(dropdown).toBeVisible();
    await expect(dropdown).toBeInViewport();
    await expect(dropdown).toContainText('Clear circuit');
    await expect(dropdown).toContainText('Save program');
    await expect(dropdown).toContainText('Open program');
    await expect(dropdown.locator('[data-example="bell"]')).toBeVisible();

    const viewport = page.viewportSize()!;
    const box = await dropdown.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
});

test('menu stays visible on narrow screens', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const menu = page.locator('#btn-menu');
    await expect(menu).toBeVisible();
    await expect(menu).toBeInViewport();

    await menu.click();
    const dropdown = page.locator('#menu-dropdown');
    await expect(dropdown).toBeVisible();
    await expect(dropdown).toBeInViewport();
    const box = await dropdown.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);
});

test('gate selector in top bar places gates and simulation runs in the worker', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    await expect(page.locator('#gate-select')).toBeVisible();
    await expect(page.locator('#gate-select option')).toHaveCount(17);

    await page.locator('#btn-menu').click();
    await page.locator('[data-example="bell"]').click();
    await expect(page.locator('#world .gate')).toHaveCount(4);

    await expect(page.locator('#btn-simulate')).toBeVisible();
    await page.locator('#btn-simulate').click();
    const results = page.locator('#results');
    await expect(results.locator('table')).toBeVisible({ timeout: 10_000 });
    await expect(results).toContainText('50%');
    await expect(results).toContainText('q0');
    await expect(results).toContainText('q1');
    // Up-to-date results replace the Simulate button.
    await expect(page.locator('#btn-simulate')).toBeHidden();
    expect(errors).toEqual([]);
});

test('gates can be placed and dragged to another qubit and time slot', async ({ page }) => {
    await clearCircuit(page);
    await placeGate(page, 'H', 0, 0);
    await expect(page.locator('#world .gate[data-gate="H"]')).toHaveCount(1);

    // Drag vertically from q0 to q1.
    await dragGateTo(page, 'H', columnX(0), qubitY(1));
    await expect(page.locator('#inspector')).toBeVisible();
    await expect(page.locator('#inspector select[data-field="qi"]')).toHaveValue('1');
    await expect(page.locator('#world .gate[data-gate="H"]')).toHaveCount(1);

    // Add a second gate on q1 at column 1, then drag it before the first one.
    await placeGate(page, 'X', 1, 1);
    const orderBefore = await page.locator('#world .gate').evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-gate')),
    );
    expect(orderBefore).toEqual(['H', 'X']);

    await dragGateTo(page, 'X', columnX(0), qubitY(1));
    const orderAfter = await page.locator('#world .gate').evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-gate')),
    );
    expect(orderAfter).toEqual(['X', 'H']);

    // Dragging is a single undo step.
    await page.locator('#btn-undo').click();
    const orderUndone = await page.locator('#world .gate').evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-gate')),
    );
    expect(orderUndone).toEqual(['H', 'X']);
});

test('save downloads the program as JSON and open loads it back', async ({ page }) => {
    await page.locator('#btn-menu').click();
    await page.locator('[data-example="bell"]').click();
    await expect(page.locator('#world .gate')).toHaveCount(4);

    const downloadPromise = page.waitForEvent('download');
    await page.locator('#btn-save').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('quantum-circuit.json');
    const path = await download.path();
    expect(path).not.toBeNull();

    await page.locator('#btn-menu').click();
    await page.locator('#btn-clear').click();
    await expect(page.locator('#world .gate')).toHaveCount(0);

    await page.locator('#file-open').setInputFiles(path!);
    await expect(page.locator('#world .gate')).toHaveCount(4);
});

test('hover previews click placement and dropping a dragged gate outside removes it', async ({ page }) => {
    await clearCircuit(page);
    await page.selectOption('#gate-select', 'H');
    const target = await worldToScreen(page, columnX(0), qubitY(0));
    await page.mouse.move(target.x, target.y);
    const ghost = page.locator('#world .gate.ghost.placement');
    await expect(ghost).toHaveCount(1);
    await expect(ghost).toHaveAttribute('data-gate', 'H');

    await page.mouse.click(target.x, target.y);
    await expect(page.locator('#world .gate')).toHaveCount(1);
    await expect(page.locator('#world .gate.ghost.placement')).toHaveCount(0);

    // Drag above the top wire, which is outside any valid drop target.
    const gateLocator = page.locator('#world .gate[data-op-index="0"]');
    const box = await gateLocator.boundingBox();
    expect(box).not.toBeNull();
    const outside = await worldToScreen(page, columnX(0), GEOMETRY.top - GEOMETRY.rowHeight);
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    await page.mouse.move(outside.x, outside.y, { steps: 6 });
    await expect(page.locator('#world .gate.removing')).toHaveCount(1);
    await page.mouse.up();
    await expect(page.locator('#world .gate')).toHaveCount(0);

    await page.locator('#btn-undo').click();
    await expect(page.locator('#world .gate')).toHaveCount(1);
});
