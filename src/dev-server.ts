/// <reference types="bun-types" />
import index from './index.html';

const distArg = process.argv[2];

if (distArg) {
    const root = new URL(`../${distArg}/`, import.meta.url);
    const server = Bun.serve({
        port: Number(process.env.PORT ?? 3000),
        async fetch(request) {
            const url = new URL(request.url);
            let pathname = decodeURIComponent(url.pathname);
            if (pathname === '' || pathname === '/') {
                pathname = '/index.html';
            } else if (pathname.endsWith('/')) {
                pathname += 'index.html';
            }
            const fileUrl = new URL(`.${pathname}`, root);
            if (!fileUrl.href.startsWith(root.href)) {
                return new Response('Forbidden', { status: 403 });
            }
            const file = Bun.file(fileUrl);
            if (await file.exists()) {
                return new Response(file);
            }
            return new Response('Not found', { status: 404 });
        },
    });
    console.log(`Preview server: http://localhost:${server.port}/`);
} else {
    const workerBuild = await Bun.build({
        entrypoints: [new URL('./worker/simulation.worker.ts', import.meta.url).pathname],
        target: 'browser',
        format: 'esm',
        minify: false,
        sourcemap: 'inline',
    });
    const workerSource = workerBuild.success && workerBuild.outputs[0]
        ? await workerBuild.outputs[0].text()
        : 'throw new Error("Worker failed to build");';
    const serveWorker = (): Response => new Response(workerSource, {
        headers: { 'content-type': 'text/javascript; charset=utf-8' },
    });
    const server = Bun.serve({
        port: Number(process.env.PORT ?? 3000),
        development: true,
        routes: {
            '/': index,
            '/simulation.worker.js': serveWorker,
            '/_bun/client/simulation.worker.js': serveWorker,
        },
    });
    console.log(`Dev server: http://localhost:${server.port}/`);
}
