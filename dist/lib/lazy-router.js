export function lazyRouter(loader) {
    let routerPromise = null;
    return (req, res, next) => {
        if (!routerPromise) {
            routerPromise = loader().then((mod) => mod.default);
        }
        routerPromise.then((router) => router(req, res, next)).catch(next);
    };
}
//# sourceMappingURL=lazy-router.js.map