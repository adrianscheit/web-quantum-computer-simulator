export {};

const outdir = 'dist';

await Bun.$`rm -rf ${outdir}`;

const app = await Bun.build({
    entrypoints: ['src/index.html'],
    outdir,
    minify: true,
    target: 'browser',
    sourcemap: 'linked',
});
if (!app.success) {
    for (const log of app.logs) {
        console.error(log);
    }
    process.exit(1);
}

const worker = await Bun.build({
    entrypoints: ['src/worker/simulation.worker.ts'],
    outdir,
    minify: true,
    target: 'browser',
    format: 'esm',
});
if (!worker.success) {
    for (const log of worker.logs) {
        console.error(log);
    }
    process.exit(1);
}

console.log('Build complete:');
for (const output of [...app.outputs, ...worker.outputs]) {
    console.log(`  ${output.path}`);
}
